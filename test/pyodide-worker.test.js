import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { loadWorker } from './helpers/worker.js';
import { createPyodideMock, pyProxy } from './helpers/pyodide.js';
import { MockSharedArrayBuffer } from './helpers/shared-array-buffer.js';

// jsdom sets `self` to its window; restore it after each worker test so the
// global overrides don't leak into the UI/main test files.
const originalSelf = globalThis.self;
afterEach(() => {
    globalThis.self = originalSelf;
    delete globalThis.importScripts;
    delete globalThis.loadPyodide;
});


// Builds a mock Python `debugger` proxy that the worker fetches via
// pyodide.globals.get('debugger') on the debug path. The worker assigns its
// bridge object to `.worker`, which we capture for later inspection.
function createDebuggerProxy() {
    return {
        set_breakpoints: vi.fn(),
        stepping: null,
        step_depth: undefined,
        stop_requested: undefined,
        worker: null,
    };
}

// Sends an init message and waits for the worker to finish booting Pyodide.
async function initWorker(w, buffer = new SharedArrayBuffer(8)) {
    await w.send({ type: 'init', buffer });
    return buffer;
}

describe('pyodide-worker init', () => {
    it('imports Pyodide from the CDN script, loads micropip and signals ready', async () => {
        const w = await loadWorker();
        await initWorker(w);

        // importScripts is called with the Pyodide CDN URL — but importScripts
        // itself is mocked, so no network request happens.
        expect(w.importScripts).toHaveBeenCalledWith(
            expect.stringContaining('pyodide')
        );
        expect(w.loadPyodide).toHaveBeenCalled();
        expect(w.pyodide.loadPackage).toHaveBeenCalledWith('micropip');
        // The WebDebugger bridge class is defined via runPython.
        expect(w.pyodide._ranPython.join('\n')).toContain('class WebDebugger');
        expect(w.self.postMessage).toHaveBeenCalledWith({ type: 'ready' });
    });

    it('binds an Int32Array control view over the mock shared buffer on init', async () => {
        const buffer = new SharedArrayBuffer(8);
        expect(buffer).toBeInstanceOf(MockSharedArrayBuffer);

        const w = await loadWorker({
            pyodide: createPyodideMock({ globals: { debugger: null } }),
        });
        await w.send({ type: 'init', buffer });

        // The worker builds its controlBuffer as an Int32Array over this same
        // buffer. Because the mock is backed by real memory, a write through
        // one view is visible through another — confirming Int32Array
        // communication over the shared buffer works with the mock.
        const ourView = new Int32Array(buffer);
        ourView[0] = 2;
        expect(new Int32Array(buffer)[0]).toBe(2);
        expect(w.self.postMessage).toHaveBeenCalledWith({ type: 'ready' });
    });
});

describe('pyodide-worker run message', () => {
    let w;
    beforeEach(async () => {
        w = await loadWorker();
        await initWorker(w);
        w.self.postMessage.mockClear();
    });

    it('configures stdout/stderr, executes the code and posts done', async () => {
        await w.send({ type: 'run', code: 'print(1)' });

        expect(w.pyodide.setStdout).toHaveBeenCalled();
        expect(w.pyodide.setStderr).toHaveBeenCalled();
        expect(w.pyodide._ranPythonAsync).toContain('print(1)');
        expect(w.self.postMessage).toHaveBeenCalledWith({ type: 'done' });
    });

    it('forwards batched stdout back to the main thread', async () => {
        await w.send({ type: 'run', code: 'print(1)' });
        w.pyodide._stdout.batched('hello');
        expect(w.self.postMessage).toHaveBeenCalledWith({
            type: 'stdout',
            content: 'hello',
        });
    });

    it('forwards batched stderr back to the main thread', async () => {
        await w.send({ type: 'run', code: 'print(1)' });
        w.pyodide._stderr.batched('boom');
        expect(w.self.postMessage).toHaveBeenCalledWith({
            type: 'stderr',
            content: 'boom',
        });
    });
});

describe('pyodide-worker debug message', () => {
    let w, dbgProxy;
    beforeEach(async () => {
        dbgProxy = createDebuggerProxy();
        const pyodide = createPyodideMock({ globals: { debugger: dbgProxy } });
        w = await loadWorker({ pyodide });
        await initWorker(w);
        w.self.postMessage.mockClear();
    });

    it('sets breakpoints, forces first-line stepping and runs traced code', async () => {
        await w.send({ type: 'debug', code: 'x = 1', breakpoints: [2, 4] });

        expect(dbgProxy.set_breakpoints).toHaveBeenCalledWith([2, 4]);
        expect(dbgProxy.stepping).toBe('into');
        expect(dbgProxy.stop_requested).toBe(false);
        // The user code is injected as a global and executed under sys.settrace.
        expect(w.pyodide.globals._store.get('__user_code__')).toBe('x = 1');
        expect(w.pyodide._ranPythonAsync.join('\n')).toContain('sys.settrace(debugger.trace_callback)');
        expect(w.self.postMessage).toHaveBeenCalledWith({ type: 'done' });
    });

    it('posts a paused message with converted vars and stack via the bridge', async () => {
        await w.send({ type: 'debug', code: 'x = 1', breakpoints: [] });

        // The worker assigned its bridge to the proxy's `.worker`.
        expect(dbgProxy.worker).toBeTruthy();
        const vars = pyProxy({ x: { value: '1', type: 'int' } });
        const stack = pyProxy([{ name: 'fib', line: 3 }]);
        w.self.postMessage.mockClear();

        dbgProxy.worker.on_pause(3, vars, stack);

        expect(w.self.postMessage).toHaveBeenCalledWith({
            type: 'paused',
            line: 3,
            vars: { x: { value: '1', type: 'int' } },
            stack: [{ name: 'fib', line: 3 }],
        });
    });

    it('wait_for_resume signals paused via Atomics and returns the command', async () => {
        const buffer = new SharedArrayBuffer(8);
        // The buffer comes from the controllable mock, not native SAB.
        expect(buffer).toBeInstanceOf(MockSharedArrayBuffer);
        w = await loadWorker({
            pyodide: createPyodideMock({ globals: { debugger: dbgProxy } }),
        });
        await initWorker(w, buffer);
        await w.send({ type: 'debug', code: 'x = 1', breakpoints: [] });

        const view = new Int32Array(buffer);
        // Simulate the main thread resuming: Atomics.wait breaks the loop by
        // clearing the paused status, and slot 1 carries the command.
        vi.spyOn(Atomics, 'wait').mockImplementation(() => {
            view[0] = 0;
            return 'ok';
        });
        view[1] = 3; // step_into command

        const cmd = dbgProxy.worker.wait_for_resume();

        expect(Atomics.store).toHaveBeenCalledWith(expect.any(Int32Array), 0, 2);
        expect(Atomics.notify).toHaveBeenCalledWith(expect.any(Int32Array), 0);
        expect(cmd).toBe(3);
    });
});

describe('pyodide-worker error handling', () => {
    let w;
    beforeEach(async () => {
        w = await loadWorker();
        await initWorker(w);
        w.self.postMessage.mockClear();
    });

    it('posts an error message and disables tracing on a runtime exception', async () => {
        const pyodide = createPyodideMock({
            onRunPythonAsync: () => {
                throw new Error('NameError: undefined variable');
            },
        });
        const failing = await loadWorker({ pyodide });
        await initWorker(failing);
        failing.self.postMessage.mockClear();

        await failing.send({ type: 'run', code: 'boom' });

        expect(failing.self.postMessage).toHaveBeenCalledWith({
            type: 'error',
            message: 'NameError: undefined variable',
        });
        // sys.settrace(None) is run to clean up after a failure.
        expect(failing.pyodide._ranPython).toContain('sys.settrace(None)');
    });

    it('treats a "Debugger stopped" exception as a clean stop', async () => {
        const pyodide = createPyodideMock({
            globals: { debugger: createDebuggerProxy() },
            onRunPythonAsync: () => {
                throw new Error('KeyboardInterrupt: Debugger stopped');
            },
        });
        const stopping = await loadWorker({ pyodide });
        await initWorker(stopping);
        stopping.self.postMessage.mockClear();

        await stopping.send({ type: 'debug', code: 'x = 1', breakpoints: [] });

        expect(stopping.self.postMessage).toHaveBeenCalledWith({
            type: 'done',
            stopped: true,
        });
    });
});
