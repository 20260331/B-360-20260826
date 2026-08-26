import { describe, it, expect, beforeEach, vi } from 'vitest';

// pyodide-worker.js is a classic worker script: top-level importScripts(CDN url)
// and self.onmessage. We stub importScripts/loadPyodide/postMessage so the
// module can be imported in jsdom without CDN access or a real Worker/Pyodide.
describe('pyodide-worker 消息处理', () => {
    let postMessageMock;
    let importScriptsMock;
    let loadPyodideMock;
    let pyodideMock;
    let fakeDebugger;
    let handleMessage;

    beforeEach(async () => {
        vi.resetModules();

        postMessageMock = vi.fn();
        vi.stubGlobal('postMessage', postMessageMock);

        importScriptsMock = vi.fn();
        vi.stubGlobal('importScripts', importScriptsMock);

        fakeDebugger = {
            worker: null,
            stepping: null,
            step_depth: null,
            stop_requested: null,
            set_breakpoints: vi.fn(),
        };

        pyodideMock = {
            loadPackage: vi.fn(async () => {}),
            runPython: vi.fn(() => {}),
            runPythonAsync: vi.fn(async () => {}),
            setStdout: vi.fn(),
            setStderr: vi.fn(),
            globals: {
                get: vi.fn((name) => (name === 'debugger' ? fakeDebugger : undefined)),
                set: vi.fn(),
            },
        };
        loadPyodideMock = vi.fn(async () => pyodideMock);
        vi.stubGlobal('loadPyodide', loadPyodideMock);

        await import('../src/pyodide-worker.js');
        handleMessage = globalThis.onmessage;
        expect(handleMessage).toBeTypeOf('function');
    });

    const send = (data) => handleMessage({ data });
    const initWorker = async () => {
        await send({ type: 'init', buffer: new SharedArrayBuffer(8) });
    };

    it('模块加载时通过 importScripts 引入 pyodide（不访问真实 CDN）', () => {
        expect(importScriptsMock).toHaveBeenCalledTimes(1);
        expect(importScriptsMock.mock.calls[0][0]).toContain('pyodide');
    });

    it('init 消息：加载 Pyodide、micropip、注入调试桥并回发 ready', async () => {
        await initWorker();

        expect(loadPyodideMock).toHaveBeenCalledTimes(1);
        expect(pyodideMock.loadPackage).toHaveBeenCalledWith('micropip');
        expect(pyodideMock.runPython).toHaveBeenCalledWith(
            expect.stringContaining('class WebDebugger')
        );
        expect(postMessageMock).toHaveBeenCalledWith({ type: 'ready' });
    });

    it('run 消息：配置 stdout/stderr，执行代码后回发 done', async () => {
        await initWorker();
        postMessageMock.mockClear();

        await send({ type: 'run', code: 'print(1)' });

        expect(pyodideMock.setStdout).toHaveBeenCalledTimes(1);
        expect(pyodideMock.setStderr).toHaveBeenCalledTimes(1);
        expect(pyodideMock.runPythonAsync).toHaveBeenCalledWith('print(1)');

        // 模拟 Python stdout/stderr 输出
        pyodideMock.setStdout.mock.calls[0][0].batched('hello out');
        pyodideMock.setStderr.mock.calls[0][0].batched('hello err');
        expect(postMessageMock).toHaveBeenCalledWith({
            type: 'stdout',
            content: 'hello out',
        });
        expect(postMessageMock).toHaveBeenCalledWith({
            type: 'stderr',
            content: 'hello err',
        });

        expect(postMessageMock).toHaveBeenCalledWith({ type: 'done' });
    });

    it('run 出错：回发 error 消息并重置 trace', async () => {
        await initWorker();
        postMessageMock.mockClear();
        pyodideMock.runPythonAsync.mockRejectedValueOnce(
            new Error('NameError: name "x" is not defined')
        );

        await send({ type: 'run', code: 'x' });

        expect(postMessageMock).toHaveBeenCalledWith({
            type: 'error',
            message: expect.stringContaining('NameError'),
        });
        expect(pyodideMock.runPython).toHaveBeenCalledWith('sys.settrace(None)');
    });

    it('debug 消息：配置断点、强制首行暂停并注入 worker 桥', async () => {
        await initWorker();
        postMessageMock.mockClear();

        await send({ type: 'debug', code: 'x = 1', breakpoints: [3, 7] });

        expect(pyodideMock.globals.get).toHaveBeenCalledWith('debugger');
        expect(fakeDebugger.set_breakpoints).toHaveBeenCalledWith([3, 7]);
        expect(fakeDebugger.stepping).toBe('into');
        expect(fakeDebugger.stop_requested).toBe(false);
        expect(fakeDebugger.worker).not.toBeNull();
        expect(fakeDebugger.worker.on_pause).toBeTypeOf('function');
        expect(fakeDebugger.worker.wait_for_resume).toBeTypeOf('function');
        expect(pyodideMock.globals.set).toHaveBeenCalledWith('__user_code__', 'x = 1');
        expect(pyodideMock.runPythonAsync).toHaveBeenCalledWith(
            expect.stringContaining('sys.settrace(debugger.trace_callback)')
        );
        expect(postMessageMock).toHaveBeenCalledWith({ type: 'done' });
    });

    it('调试暂停：on_pause 回调把行号/变量/堆栈发回主线程', async () => {
        await initWorker();
        await send({ type: 'debug', code: 'x = 1', breakpoints: [3] });
        postMessageMock.mockClear();

        const vars = { n: { value: '3', type: 'int' } };
        const stack = [{ name: 'fib', line: 3 }];
        fakeDebugger.worker.on_pause(
            3,
            { toJs: () => vars },
            { toJs: () => stack }
        );

        expect(postMessageMock).toHaveBeenCalledWith({
            type: 'paused',
            line: 3,
            vars,
            stack,
        });
    });

    it('wait_for_resume：置 paused 状态并阻塞等待，主线程写入命令后返回命令码', async () => {
        const buffer = new SharedArrayBuffer(8);
        const view = new Int32Array(buffer);
        await send({ type: 'init', buffer });
        await send({ type: 'debug', code: 'x = 1', breakpoints: [] });

        // Atomics.wait 会阻塞主线程，这里 mock 它来模拟主线程被唤醒后
        // 写入命令码(2=step_over)并把状态置 0（恢复运行）
        const waitSpy = vi.spyOn(Atomics, 'wait').mockImplementation((buf, idx) => {
            Atomics.store(buf, 1, 2);
            Atomics.store(buf, 0, 0);
            return 'ok';
        });
        const notifySpy = vi.spyOn(Atomics, 'notify');
        try {
            const cmd = fakeDebugger.worker.wait_for_resume();
            expect(cmd).toBe(2);
            // 进入等待前已把状态置为 paused(2)，并通知了等待方
            expect(Atomics.load(view, 0)).toBe(0); // mock 已模拟主线程恢复
            expect(notifySpy).toHaveBeenCalled();
            expect(waitSpy).toHaveBeenCalled();
        } finally {
            waitSpy.mockRestore();
            notifySpy.mockRestore();
        }
    });

    it('调试被停止：KeyboardInterrupt 转为 done(stopped=true)', async () => {
        await initWorker();
        postMessageMock.mockClear();
        pyodideMock.runPythonAsync.mockRejectedValueOnce(
            new Error('Debugger stopped')
        );

        await send({ type: 'debug', code: 'while True: pass', breakpoints: [] });

        expect(postMessageMock).toHaveBeenCalledWith({
            type: 'done',
            stopped: true,
        });
        expect(postMessageMock).not.toHaveBeenCalledWith(
            expect.objectContaining({ type: 'error' })
        );
    });
});
