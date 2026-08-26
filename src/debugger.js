export class Debugger {
    constructor(ui) {
        this.ui = ui;
        this.worker = null;
        this.isReady = false;
        this.isRunning = false;
        this.isDebugMode = false;
        
        // Shared buffer for communication with worker
        // [0]: status (0=running, 1=pause_requested, 2=paused)
        // [1]: command (1=continue, 2=step_over, 3=step_into, 4=step_out, 5=stop)
        this.sharedBuffer = new SharedArrayBuffer(8);
        this.controlArray = new Int32Array(this.sharedBuffer);
    }

    async initPyodide() {
        return new Promise((resolve, reject) => {
            this.worker = new Worker(new URL('./pyodide-worker.js', import.meta.url));
            
            this.worker.onmessage = (e) => {
                const { type, content, line, vars, stack, message, stopped } = e.data;
                
                switch (type) {
                    case 'ready':
                        this.isReady = true;
                        resolve();
                        break;
                    case 'stdout':
                        this.ui.appendConsole(content);
                        break;
                    case 'stderr':
                        this.ui.appendError(content);
                        break;
                    case 'paused':
                        this.ui.highlightLine(line);
                        this.ui.updateVariables(vars);
                        this.ui.updateCallStack(stack);
                        this.ui.setStatus(`已暂停在第 ${line} 行`);
                        break;
                    case 'done':
                        this.finishExecution(stopped);
                        break;
                    case 'error':
                        this.ui.appendError(message);
                        this.finishExecution();
                        break;
                }
            };

            this.worker.onerror = (e) => {
                console.error('Worker error:', e);
                this.ui.appendError('Worker 错误: ' + e.message);
                reject(e);
            };

            this.worker.postMessage({ 
                type: 'init', 
                buffer: this.sharedBuffer 
            });
        });
    }

    run(code) {
        if (!this.isReady || this.isRunning) return;
        this.startExecution(code, false);
    }

    debug(code) {
        if (!this.isReady || this.isRunning) return;
        this.startExecution(code, true);
    }

    startExecution(code, isDebug) {
        this.isRunning = true;
        this.isDebugMode = isDebug;
        this.ui.clearOutput();
        this.ui.setStatus(isDebug ? '正在调试...' : '正在运行...');
        this.ui.setDebugMode(isDebug);
        
        Atomics.store(this.controlArray, 0, 0);
        Atomics.store(this.controlArray, 1, 0);

        this.worker.postMessage({
            type: isDebug ? 'debug' : 'run',
            code: code,
            breakpoints: this.ui.getBreakpoints()
        });
    }

    finishExecution(stopped = false) {
        this.isRunning = false;
        this.isDebugMode = false;
        this.ui.setStatus(stopped ? '调试已停止' : '运行结束');
        this.ui.setDebugMode(false);
    }

    sendCommand(cmd) {
        if (!this.isDebugMode) return;
        
        Atomics.store(this.controlArray, 1, cmd);
        Atomics.store(this.controlArray, 0, 0); // Set status to 0 to signal resume
        Atomics.notify(this.controlArray, 0);
    }

    continue() {
        this.sendCommand(1);
    }

    stepOver() {
        this.sendCommand(2);
    }

    stepInto() {
        this.sendCommand(3);
    }

    stepOut() {
        this.sendCommand(4);
    }

    stop() {
        if (this.isDebugMode) {
            this.sendCommand(5);
        } else {
            // If just running, we might need to terminate and restart worker
            // but for simplicity, let's just wait for keyboard interrupt check
            this.worker.terminate();
            this.initPyodide().then(() => {
                this.finishExecution(true);
            });
        }
    }
}
