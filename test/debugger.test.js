import { describe, it, expect, beforeEach, vi } from 'vitest';
import { Debugger } from '../src/debugger.js';
import { MockWorker } from './setup.js';
import { MockSharedArrayBuffer } from './helpers/shared-array-buffer.js';

// A recording fake of the UI surface the Debugger talks to. Keeps the
// Debugger tests focused on state/messaging logic, not DOM rendering.
function createFakeUI() {
    return {
        appendConsole: vi.fn(),
        appendError: vi.fn(),
        highlightLine: vi.fn(),
        updateVariables: vi.fn(),
        updateCallStack: vi.fn(),
        setStatus: vi.fn(),
        clearOutput: vi.fn(),
        setDebugMode: vi.fn(),
        getBreakpoints: vi.fn(() => [2, 5]),
    };
}

// Wire up a Debugger whose worker is our MockWorker, resolving initPyodide
// by emitting the 'ready' message. Returns { dbg, ui, worker }.
async function createReadyDebugger() {
    const ui = createFakeUI();
    const dbg = new Debugger(ui);
    const initPromise = dbg.initPyodide();
    const worker = MockWorker.instances[MockWorker.instances.length - 1];
    worker._emit({ type: 'ready' });
    await initPromise;
    return { dbg, ui, worker };
}

describe('Debugger construction', () => {
    it('creates a SharedArrayBuffer-backed control array and starts idle', () => {
        const ui = createFakeUI();
        const dbg = new Debugger(ui);

        expect(dbg.sharedBuffer).toBeInstanceOf(SharedArrayBuffer);
        expect(dbg.controlArray).toBeInstanceOf(Int32Array);
        expect(dbg.isReady).toBe(false);
        expect(dbg.isRunning).toBe(false);
        expect(dbg.isDebugMode).toBe(false);
    });

    it('allocates the control buffer through the SharedArrayBuffer mock (not native)', () => {
        const before = MockSharedArrayBuffer.instances.length;
        const dbg = new Debugger(createFakeUI());

        // The buffer came from our controllable mock, proving the tests do not
        // depend on the Node-native SharedArrayBuffer.
        expect(dbg.sharedBuffer).toBeInstanceOf(MockSharedArrayBuffer);
        expect(MockSharedArrayBuffer.instances.length).toBe(before + 1);
        expect(MockSharedArrayBuffer.instances.at(-1)).toBe(dbg.sharedBuffer);
        // 8 bytes = two Int32 slots (status + command).
        expect(dbg.sharedBuffer.byteLength).toBe(8);
        expect(dbg.controlArray.length).toBe(2);
        expect(dbg.controlArray.buffer).toBe(dbg.sharedBuffer);
    });

    it('communicates through the Int32Array view over the shared buffer', () => {
        const dbg = new Debugger(createFakeUI());
        // A second view over the same buffer must observe writes made by the
        // Debugger's controlArray — i.e. the buffer really is shared memory.
        const otherView = new Int32Array(dbg.sharedBuffer);

        dbg.controlArray[0] = 2; // paused
        dbg.controlArray[1] = 3; // step_into command
        expect(otherView[0]).toBe(2);
        expect(otherView[1]).toBe(3);

        // Atomics.load (real behavior) reads the same backing memory.
        expect(Atomics.load(dbg.controlArray, 1)).toBe(3);
    });
});

describe('Debugger.initPyodide', () => {
    it('creates a worker, posts init with the shared buffer, and resolves on ready', async () => {
        const ui = createFakeUI();
        const dbg = new Debugger(ui);
        const promise = dbg.initPyodide();

        const worker = MockWorker.instances.at(-1);
        expect(worker).toBeDefined();
        // The init message carries the SharedArrayBuffer for the worker.
        const initMsg = worker.postedMessages.find((m) => m.type === 'init');
        expect(initMsg).toBeTruthy();
        expect(initMsg.buffer).toBe(dbg.sharedBuffer);

        worker._emit({ type: 'ready' });
        await expect(promise).resolves.toBeUndefined();
        expect(dbg.isReady).toBe(true);
    });

    it('rejects and reports an error when the worker errors', async () => {
        const ui = createFakeUI();
        const dbg = new Debugger(ui);
        const promise = dbg.initPyodide();

        const worker = MockWorker.instances.at(-1);
        worker._emitError({ message: 'boom' });

        await expect(promise).rejects.toBeDefined();
        expect(ui.appendError).toHaveBeenCalledWith(expect.stringContaining('boom'));
    });
});

describe('Debugger worker message handling', () => {
    let ctx;
    beforeEach(async () => {
        ctx = await createReadyDebugger();
    });

    it('routes stdout to the console', () => {
        ctx.worker._emit({ type: 'stdout', content: 'hello' });
        expect(ctx.ui.appendConsole).toHaveBeenCalledWith('hello');
    });

    it('routes stderr to the error output', () => {
        ctx.worker._emit({ type: 'stderr', content: 'oops' });
        expect(ctx.ui.appendError).toHaveBeenCalledWith('oops');
    });

    it('handles a paused message by updating line, vars, stack and status', () => {
        ctx.worker._emit({
            type: 'paused',
            line: 7,
            vars: { x: { value: '1', type: 'int' } },
            stack: [{ name: 'fib', line: 7 }],
        });

        expect(ctx.ui.highlightLine).toHaveBeenCalledWith(7);
        expect(ctx.ui.updateVariables).toHaveBeenCalledWith({ x: { value: '1', type: 'int' } });
        expect(ctx.ui.updateCallStack).toHaveBeenCalledWith([{ name: 'fib', line: 7 }]);
        expect(ctx.ui.setStatus).toHaveBeenCalledWith('已暂停在第 7 行');
    });

    it('handles a done message by finishing execution normally', () => {
        ctx.dbg.isRunning = true;
        ctx.dbg.isDebugMode = true;
        ctx.worker._emit({ type: 'done' });

        expect(ctx.dbg.isRunning).toBe(false);
        expect(ctx.dbg.isDebugMode).toBe(false);
        expect(ctx.ui.setStatus).toHaveBeenCalledWith('运行结束');
        expect(ctx.ui.setDebugMode).toHaveBeenCalledWith(false);
    });

    it('handles a done message with stopped=true', () => {
        ctx.worker._emit({ type: 'done', stopped: true });
        expect(ctx.ui.setStatus).toHaveBeenCalledWith('调试已停止');
    });

    it('handles an error message by reporting it and finishing', () => {
        ctx.dbg.isRunning = true;
        ctx.worker._emit({ type: 'error', message: 'NameError' });

        expect(ctx.ui.appendError).toHaveBeenCalledWith('NameError');
        expect(ctx.dbg.isRunning).toBe(false);
        expect(ctx.ui.setStatus).toHaveBeenCalledWith('运行结束');
    });
});

describe('Debugger.run / debug state transitions', () => {
    let ctx;
    beforeEach(async () => {
        ctx = await createReadyDebugger();
    });

    it('run() starts non-debug execution and posts a run message', () => {
        ctx.dbg.run('print(1)');

        expect(ctx.dbg.isRunning).toBe(true);
        expect(ctx.dbg.isDebugMode).toBe(false);
        expect(ctx.ui.clearOutput).toHaveBeenCalled();
        expect(ctx.ui.setStatus).toHaveBeenCalledWith('正在运行...');
        expect(ctx.ui.setDebugMode).toHaveBeenCalledWith(false);

        const msg = ctx.worker.postedMessages.at(-1);
        expect(msg).toMatchObject({ type: 'run', code: 'print(1)', breakpoints: [2, 5] });
    });

    it('debug() starts debug execution and posts a debug message', () => {
        ctx.dbg.debug('print(2)');

        expect(ctx.dbg.isRunning).toBe(true);
        expect(ctx.dbg.isDebugMode).toBe(true);
        expect(ctx.ui.setStatus).toHaveBeenCalledWith('正在调试...');
        expect(ctx.ui.setDebugMode).toHaveBeenCalledWith(true);

        const msg = ctx.worker.postedMessages.at(-1);
        expect(msg).toMatchObject({ type: 'debug', code: 'print(2)' });
    });

    it('resets the control array before execution', () => {
        ctx.dbg.run('x=1');
        expect(Atomics.store).toHaveBeenCalledWith(ctx.dbg.controlArray, 0, 0);
        expect(Atomics.store).toHaveBeenCalledWith(ctx.dbg.controlArray, 1, 0);
    });

    it('ignores run() when not ready', () => {
        const ui = createFakeUI();
        const dbg = new Debugger(ui);
        dbg.worker = new MockWorker('x');
        dbg.run('code');
        expect(dbg.isRunning).toBe(false);
        expect(ui.clearOutput).not.toHaveBeenCalled();
    });

    it('ignores run() when already running', () => {
        ctx.dbg.isRunning = true;
        ctx.ui.clearOutput.mockClear();
        ctx.dbg.run('code');
        expect(ctx.ui.clearOutput).not.toHaveBeenCalled();
    });

    it('ignores debug() when not ready', () => {
        const ui = createFakeUI();
        const dbg = new Debugger(ui);
        dbg.debug('code');
        expect(dbg.isRunning).toBe(false);
    });
});

describe('Debugger command sending', () => {
    let ctx;
    beforeEach(async () => {
        ctx = await createReadyDebugger();
        ctx.dbg.isDebugMode = true;
        Atomics.store.mockClear();
        Atomics.notify.mockClear();
    });

    it.each([
        ['continue', 1],
        ['stepOver', 2],
        ['stepInto', 3],
        ['stepOut', 4],
    ])('%s() stores command %i, resumes, and notifies', (method, cmd) => {
        ctx.dbg[method]();

        expect(Atomics.store).toHaveBeenCalledWith(ctx.dbg.controlArray, 1, cmd);
        expect(Atomics.store).toHaveBeenCalledWith(ctx.dbg.controlArray, 0, 0);
        expect(Atomics.notify).toHaveBeenCalledWith(ctx.dbg.controlArray, 0);
    });

    it('does nothing when not in debug mode', () => {
        ctx.dbg.isDebugMode = false;
        ctx.dbg.continue();
        expect(Atomics.store).not.toHaveBeenCalled();
        expect(Atomics.notify).not.toHaveBeenCalled();
    });

    it('writes the command through Atomics into the shared buffer', () => {
        ctx.dbg.stepOver();
        // Atomics.store retains real behavior over the mock buffer, so the
        // command (2) and resume signal (0) are observable in the buffer.
        expect(ctx.dbg.controlArray[1]).toBe(2);
        expect(ctx.dbg.controlArray[0]).toBe(0);
        expect(Atomics.load(ctx.dbg.controlArray, 1)).toBe(2);
    });
});

describe('Debugger.stop', () => {
    let ctx;
    beforeEach(async () => {
        ctx = await createReadyDebugger();
    });

    it('sends the stop command (5) when in debug mode', () => {
        ctx.dbg.isDebugMode = true;
        Atomics.store.mockClear();
        ctx.dbg.stop();
        expect(Atomics.store).toHaveBeenCalledWith(ctx.dbg.controlArray, 1, 5);
    });

    it('terminates and reinitializes the worker when merely running', async () => {
        ctx.dbg.isDebugMode = false;
        const oldWorker = ctx.dbg.worker;

        ctx.dbg.stop();
        expect(oldWorker.terminated).toBe(true);

        // A fresh worker is created by initPyodide; resolve it via ready.
        const newWorker = MockWorker.instances.at(-1);
        expect(newWorker).not.toBe(oldWorker);
        newWorker._emit({ type: 'ready' });
        await vi.waitFor(() => {
            expect(ctx.ui.setStatus).toHaveBeenCalledWith('调试已停止');
        });
    });
});
