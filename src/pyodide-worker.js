importScripts("https://cdn.jsdelivr.net/pyodide/v0.24.1/full/pyodide.js");

let pyodide;
let controlBuffer; // Int32Array(SharedArrayBuffer)
// controlBuffer[0]: 0 = running, 1 = pause requested, 2 = paused, 3 = stop
// controlBuffer[1]: command (1=continue, 2=step_over, 3=step_into, 4=step_out)

async function init() {
    pyodide = await loadPyodide();
    await pyodide.loadPackage("micropip");
    
    // Define the Python debugger bridge
    pyodide.runPython(`
import sys
import types
import traceback

class WebDebugger:
    def __init__(self, worker_instance):
        self.worker = worker_instance
        self.breakpoints = set()
        self.stepping = None # 'over', 'into', 'out'
        self.target_depth = 0
        self.current_depth = 0
        self.stop_requested = False
        
    def set_breakpoints(self, lines):
        self.breakpoints = set(lines)
        
    def trace_callback(self, frame, event, arg):
        if self.stop_requested:
            raise KeyboardInterrupt("Debugger stopped")

        if event == 'call':
            self.current_depth += 1
            return self.trace_callback
        
        if event == 'return':
            self.current_depth -= 1
            return self.trace_callback
            
        if event == 'line':
            line = frame.f_lineno
            should_pause = False
            
            # Only pause for user code
            filename = frame.f_code.co_filename
            if filename not in ('<string>', '<exec>'):
                return self.trace_callback

            if line in self.breakpoints:
                should_pause = True
            elif self.stepping == 'into':
                should_pause = True
            elif self.stepping == 'over' and self.current_depth <= self.target_depth:
                should_pause = True
            elif self.stepping == 'out' and self.current_depth < self.target_depth:
                should_pause = True
                
            if should_pause:
                return self.pause(frame)
                
        return self.trace_callback

    def pause(self, frame):
        self.stepping = None
        # Collect variables
        locals_dict = {}
        for name, value in frame.f_locals.items():
            if not name.startswith('__'):
                try:
                    locals_dict[name] = {
                        "value": repr(value),
                        "type": type(value).__name__
                    }
                except:
                    locals_dict[name] = {"value": "<error>", "type": "unknown"}
        
        # Collect stack
        stack = []
        curr = frame
        while curr:
            stack.append({
                "name": curr.f_code.co_name,
                "line": curr.f_lineno
            })
            curr = curr.f_back
            
        # Notify JS
        self.worker.on_pause(frame.f_lineno, locals_dict, stack)
        
        # Wait for JS to resume
        cmd = self.worker.wait_for_resume()
        
        if cmd == 1: # continue
            self.stepping = None
        elif cmd == 2: # step_over
            self.stepping = 'over'
            self.target_depth = self.current_depth
        elif cmd == 3: # step_into
            self.stepping = 'into'
        elif cmd == 4: # step_out
            self.stepping = 'out'
            self.target_depth = self.current_depth - 1
        elif cmd == 5: # stop
            raise KeyboardInterrupt("Debugger stopped")
            
        return self.trace_callback

debugger = WebDebugger(None) # To be updated from JS
`);

    self.postMessage({ type: 'ready' });
}

self.onmessage = async (e) => {
    const { type, code, breakpoints, buffer } = e.data;

    if (type === 'init') {
        controlBuffer = new Int32Array(buffer);
        await init();
    } else if (type === 'run' || type === 'debug') {
        const isDebug = type === 'debug';
        
        try {
            // Setup stdout/stderr
            pyodide.setStdout({
                batched: (str) => self.postMessage({ type: 'stdout', content: str })
            });
            pyodide.setStderr({
                batched: (str) => self.postMessage({ type: 'stderr', content: str })
            });

            if (isDebug) {
                // Configure debugger
                const pyDebugger = pyodide.globals.get('debugger');
                pyDebugger.worker = {
                    on_pause: (line, vars, stack) => {
                        self.postMessage({ type: 'paused', line, vars: vars.toJs(), stack: stack.toJs() });
                    },
                    wait_for_resume: () => {
                        Atomics.store(controlBuffer, 0, 2); // Status: paused
                        Atomics.notify(controlBuffer, 0);
                        
                        // Wait for command (controlBuffer[1] will be updated by main thread)
                        // Status will be set to 0 by main thread to signal resume
                        while (Atomics.load(controlBuffer, 0) === 2) {
                            Atomics.wait(controlBuffer, 0, 2);
                        }
                        
                        return Atomics.load(controlBuffer, 1);
                    }
                };
                pyDebugger.set_breakpoints(breakpoints);
                pyDebugger.stepping = 'into'; // Force pause on first line
                pyDebugger.step_depth = 0;
                pyDebugger.stop_requested = false;
                
                // Use exec to run user code with tracing active
                pyodide.globals.set("__user_code__", code);
                await pyodide.runPythonAsync(`
import sys
sys.settrace(debugger.trace_callback)
try:
    exec(__user_code__, globals())
finally:
    sys.settrace(None)
`);
            } else {
                await pyodide.runPythonAsync(code);
            }
            
            self.postMessage({ type: 'done' });
        } catch (error) {
            if (error.message.includes("Debugger stopped")) {
                self.postMessage({ type: 'done', stopped: true });
            } else {
                self.postMessage({ type: 'error', message: error.message });
            }
            pyodide.runPython("sys.settrace(None)");
        }
    }
};
