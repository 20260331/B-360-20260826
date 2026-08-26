import { createMockPyodide } from './helpers/mocks.js';

// pyodide-worker.js 是经典 worker 脚本：顶层调用 importScripts(CDN)，
// 并将处理器挂到 self.onmessage。测试中 stub 掉 self/importScripts/loadPyodide，
// 通过动态 import 执行模块，全程不访问网络。

describe('pyodide-worker 消息处理', () => {
    let selfMock;
    let importScriptsMock;
    let loadPyodideMock;
    let pyodide;

    beforeEach(() => {
        vi.resetModules();
        pyodide = createMockPyodide();
        selfMock = { onmessage: null, postMessage: vi.fn() };
        importScriptsMock = vi.fn();
        loadPyodideMock = vi.fn(async () => pyodide);
        vi.stubGlobal('self', selfMock);
        vi.stubGlobal('importScripts', importScriptsMock);
        vi.stubGlobal('loadPyodide', loadPyodideMock);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    async function importWorker() {
        await import('../src/pyodide-worker.js');
    }

    async function initWorker() {
        await importWorker();
        await selfMock.onmessage({
            data: { type: 'init', buffer: new SharedArrayBuffer(8) },
        });
    }

    it('模块加载时通过 importScripts 引入 Pyodide 脚本（已 Mock，无网络访问）', async () => {
        await importWorker();
        expect(importScriptsMock).toHaveBeenCalledWith(
            expect.stringContaining('pyodide')
        );
    });

    it('init 消息加载 Pyodide、注入 Python 调试桥并回发 ready', async () => {
        await initWorker();

        expect(loadPyodideMock).toHaveBeenCalled();
        expect(pyodide.loadPackage).toHaveBeenCalledWith('micropip');
        expect(pyodide.runPython).toHaveBeenCalledWith(
            expect.stringContaining('class WebDebugger')
        );
        expect(selfMock.postMessage).toHaveBeenCalledWith({ type: 'ready' });
    });

    it('run 消息执行代码并回发 done', async () => {
        await initWorker();

        await selfMock.onmessage({ data: { type: 'run', code: 'print(1)' } });

        expect(pyodide.setStdout).toHaveBeenCalled();
        expect(pyodide.setStderr).toHaveBeenCalled();
        expect(pyodide.runPythonAsync).toHaveBeenCalledWith('print(1)');
        expect(selfMock.postMessage).toHaveBeenLastCalledWith({ type: 'done' });
    });

    it('stdout/stderr 批量输出被转发到主线程', async () => {
        await initWorker();
        await selfMock.onmessage({ data: { type: 'run', code: 'print(1)' } });

        pyodide.setStdout.mock.calls[0][0].batched('hello');
        pyodide.setStderr.mock.calls[0][0].batched('oops');

        expect(selfMock.postMessage).toHaveBeenCalledWith({
            type: 'stdout',
            content: 'hello',
        });
        expect(selfMock.postMessage).toHaveBeenCalledWith({
            type: 'stderr',
            content: 'oops',
        });
    });

    it('debug 消息配置断点、启用跟踪并执行用户代码', async () => {
        await initWorker();

        await selfMock.onmessage({
            data: { type: 'debug', code: 'x = 1', breakpoints: [2, 5] },
        });

        // 调试桥配置
        expect(pyodide.globals.get).toHaveBeenCalledWith('debugger');
        expect(pyodide.pyDebugger.set_breakpoints).toHaveBeenCalledWith([2, 5]);
        expect(pyodide.pyDebugger.stepping).toBe('into');
        expect(pyodide.pyDebugger.stop_requested).toBe(false);
        // wait_for_resume/on_pause 桥接函数被注入
        expect(typeof pyodide.pyDebugger.worker.on_pause).toBe('function');
        expect(typeof pyodide.pyDebugger.worker.wait_for_resume).toBe('function');
        // 用户代码通过 __user_code__ 传入并以 settrace 包装执行
        expect(pyodide.globals.set).toHaveBeenCalledWith('__user_code__', 'x = 1');
        expect(pyodide.runPythonAsync).toHaveBeenCalledWith(
            expect.stringContaining('sys.settrace(debugger.trace_callback)')
        );
        expect(selfMock.postMessage).toHaveBeenLastCalledWith({ type: 'done' });
    });

    it('on_pause 将变量与堆栈转换为 JS 对象后回发 paused', async () => {
        await initWorker();
        await selfMock.onmessage({
            data: { type: 'debug', code: 'x = 1', breakpoints: [] },
        });

        const vars = { toJs: () => ({ x: { value: '1', type: 'int' } }) };
        const stack = { toJs: () => [{ name: '<module>', line: 1 }] };
        pyodide.pyDebugger.worker.on_pause(1, vars, stack);

        expect(selfMock.postMessage).toHaveBeenCalledWith({
            type: 'paused',
            line: 1,
            vars: { x: { value: '1', type: 'int' } },
            stack: [{ name: '<module>', line: 1 }],
        });
    });

    it('执行出错时回发 error 消息并重置跟踪', async () => {
        await initWorker();
        pyodide.runPythonAsync.mockRejectedValueOnce(new Error('boom'));

        await selfMock.onmessage({ data: { type: 'run', code: 'raise' } });

        expect(selfMock.postMessage).toHaveBeenCalledWith({
            type: 'error',
            message: 'boom',
        });
        expect(pyodide.runPython).toHaveBeenCalledWith('sys.settrace(None)');
    });

    it('调试器主动停止时回发 done(stopped=true)', async () => {
        await initWorker();
        pyodide.runPythonAsync.mockRejectedValueOnce(
            new Error('KeyboardInterrupt: Debugger stopped')
        );

        await selfMock.onmessage({
            data: { type: 'debug', code: 'x = 1', breakpoints: [] },
        });

        expect(selfMock.postMessage).toHaveBeenCalledWith({
            type: 'done',
            stopped: true,
        });
    });
});
