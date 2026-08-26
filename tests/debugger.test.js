import { Debugger } from '../src/debugger.js';
import {
    MockWorker,
    MockSharedArrayBuffer,
    createMockAtomics,
} from './helpers/mocks.js';

function createMockUI() {
    return {
        appendConsole: vi.fn(),
        appendError: vi.fn(),
        highlightLine: vi.fn(),
        updateVariables: vi.fn(),
        updateCallStack: vi.fn(),
        setStatus: vi.fn(),
        setDebugMode: vi.fn(),
        clearOutput: vi.fn(),
        getBreakpoints: vi.fn(() => [3, 7]),
    };
}

describe('Debugger', () => {
    let ui;
    let dbg;
    let atomics;

    beforeEach(() => {
        MockWorker.reset();
        atomics = createMockAtomics();
        vi.stubGlobal('Worker', MockWorker);
        vi.stubGlobal('SharedArrayBuffer', MockSharedArrayBuffer);
        vi.stubGlobal('Atomics', atomics);
        ui = createMockUI();
        dbg = new Debugger(ui);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    /** 初始化 worker 并模拟 Pyodide 就绪 */
    async function initAndReady() {
        const promise = dbg.initPyodide();
        const worker = MockWorker.instances[0];
        worker.simulateMessage({ type: 'ready' });
        await promise;
        return worker;
    }

    describe('构造与初始化', () => {
        it('初始状态正确', () => {
            expect(dbg.isReady).toBe(false);
            expect(dbg.isRunning).toBe(false);
            expect(dbg.isDebugMode).toBe(false);
            expect(dbg.worker).toBeNull();
            // 8 字节共享 buffer => Int32Array 长度 2（[0] 状态 / [1] 命令）
            expect(dbg.controlArray).toHaveLength(2);
        });

        it('initPyodide 创建 Worker 并发送 init 消息（携带共享 buffer）', async () => {
            const worker = await initAndReady();

            expect(String(worker.url)).toContain('pyodide-worker.js');
            expect(worker.postMessage).toHaveBeenCalledWith({
                type: 'init',
                buffer: dbg.sharedBuffer,
            });
            expect(dbg.isReady).toBe(true);
        });

        it('Worker 发生错误时 reject 并展示错误', async () => {
            const promise = dbg.initPyodide();
            const assertion = expect(promise).rejects.toThrow('load failed');

            MockWorker.instances[0].simulateError(new Error('load failed'));

            await assertion;
            expect(ui.appendError).toHaveBeenCalledWith('Worker 错误: load failed');
            expect(dbg.isReady).toBe(false);
        });
    });

    describe('运行/调试状态切换', () => {
        it('未就绪时 run/debug 直接忽略', () => {
            dbg.run('code');
            dbg.debug('code');
            expect(ui.setStatus).not.toHaveBeenCalled();
            expect(dbg.isRunning).toBe(false);
        });

        it('run 发送 run 消息并进入运行状态', async () => {
            const worker = await initAndReady();

            dbg.run('print(1)');

            expect(dbg.isRunning).toBe(true);
            expect(dbg.isDebugMode).toBe(false);
            expect(ui.clearOutput).toHaveBeenCalled();
            expect(ui.setStatus).toHaveBeenCalledWith('正在运行...');
            expect(ui.setDebugMode).toHaveBeenCalledWith(false);
            expect(worker.postMessage).toHaveBeenCalledWith({
                type: 'run',
                code: 'print(1)',
                breakpoints: [3, 7],
            });
            // 启动前重置共享控制位
            expect(atomics.store).toHaveBeenCalledWith(dbg.controlArray, 0, 0);
            expect(atomics.store).toHaveBeenCalledWith(dbg.controlArray, 1, 0);
        });

        it('debug 发送 debug 消息并进入调试模式', async () => {
            const worker = await initAndReady();

            dbg.debug('print(1)');

            expect(dbg.isRunning).toBe(true);
            expect(dbg.isDebugMode).toBe(true);
            expect(ui.setStatus).toHaveBeenCalledWith('正在调试...');
            expect(ui.setDebugMode).toHaveBeenCalledWith(true);
            expect(worker.postMessage).toHaveBeenCalledWith({
                type: 'debug',
                code: 'print(1)',
                breakpoints: [3, 7],
            });
        });

        it('运行中再次 run/debug 被忽略', async () => {
            const worker = await initAndReady();

            dbg.run('print(1)');
            dbg.run('print(2)');
            dbg.debug('print(3)');

            const runMessages = worker.postMessage.mock.calls.filter(
                ([msg]) => msg.type === 'run' || msg.type === 'debug'
            );
            expect(runMessages).toHaveLength(1);
        });

        it('done 消息结束运行状态', async () => {
            const worker = await initAndReady();
            dbg.run('print(1)');

            worker.simulateMessage({ type: 'done' });

            expect(dbg.isRunning).toBe(false);
            expect(dbg.isDebugMode).toBe(false);
            expect(ui.setStatus).toHaveBeenCalledWith('运行结束');
            expect(ui.setDebugMode).toHaveBeenCalledWith(false);
        });

        it('done(stopped=true) 时提示调试已停止', async () => {
            const worker = await initAndReady();
            dbg.debug('print(1)');

            worker.simulateMessage({ type: 'done', stopped: true });

            expect(ui.setStatus).toHaveBeenCalledWith('调试已停止');
            expect(dbg.isRunning).toBe(false);
        });
    });

    describe('Worker 消息处理', () => {
        it('stdout 消息写入控制台', async () => {
            const worker = await initAndReady();
            worker.simulateMessage({ type: 'stdout', content: 'hello' });
            expect(ui.appendConsole).toHaveBeenCalledWith('hello');
        });

        it('stderr 消息写入错误输出', async () => {
            const worker = await initAndReady();
            worker.simulateMessage({ type: 'stderr', content: 'oops' });
            expect(ui.appendError).toHaveBeenCalledWith('oops');
        });

        it('paused 消息更新高亮行、变量与调用堆栈', async () => {
            const worker = await initAndReady();
            const vars = { x: { value: '1', type: 'int' } };
            const stack = [{ name: '<module>', line: 12 }];

            worker.simulateMessage({ type: 'paused', line: 12, vars, stack });

            expect(ui.highlightLine).toHaveBeenCalledWith(12);
            expect(ui.updateVariables).toHaveBeenCalledWith(vars);
            expect(ui.updateCallStack).toHaveBeenCalledWith(stack);
            expect(ui.setStatus).toHaveBeenCalledWith('已暂停在第 12 行');
        });

        it('error 消息展示错误并结束执行', async () => {
            const worker = await initAndReady();
            dbg.run('print(1)');

            worker.simulateMessage({ type: 'error', message: 'Traceback...' });

            expect(ui.appendError).toHaveBeenCalledWith('Traceback...');
            expect(dbg.isRunning).toBe(false);
            expect(ui.setStatus).toHaveBeenCalledWith('运行结束');
        });
    });

    describe('调试命令', () => {
        it.each([
            ['continue', 1],
            ['stepOver', 2],
            ['stepInto', 3],
            ['stepOut', 4],
        ])('调试模式下 %s 写入命令 %i 并通知 worker', async (method, cmd) => {
            await initAndReady();
            dbg.debug('print(1)');
            atomics.store.mockClear();

            dbg[method]();

            expect(atomics.store).toHaveBeenCalledWith(dbg.controlArray, 1, cmd);
            expect(atomics.store).toHaveBeenCalledWith(dbg.controlArray, 0, 0);
            expect(atomics.notify).toHaveBeenCalledWith(dbg.controlArray, 0);
        });

        it('非调试模式下命令被忽略', async () => {
            await initAndReady();
            dbg.run('print(1)');
            atomics.store.mockClear();

            dbg.continue();
            dbg.stepOver();
            dbg.stepInto();
            dbg.stepOut();

            expect(atomics.store).not.toHaveBeenCalled();
            expect(atomics.notify).not.toHaveBeenCalled();
        });

        it('调试模式下 stop 发送停止命令 5', async () => {
            await initAndReady();
            dbg.debug('print(1)');
            atomics.store.mockClear();

            dbg.stop();

            expect(atomics.store).toHaveBeenCalledWith(dbg.controlArray, 1, 5);
        });

        it('运行模式（非调试）下 stop 终止并重建 worker', async () => {
            await initAndReady();
            dbg.run('print(1)');
            const oldWorker = MockWorker.instances[0];

            dbg.stop();

            expect(oldWorker.terminate).toHaveBeenCalled();
            // initPyodide 被再次调用，创建了新 worker
            expect(MockWorker.instances).toHaveLength(2);

            // 新 worker 就绪后结束执行并提示已停止
            MockWorker.instances[1].simulateMessage({ type: 'ready' });
            await new Promise((resolve) => setTimeout(resolve, 0));

            expect(ui.setStatus).toHaveBeenCalledWith('调试已停止');
            expect(dbg.isRunning).toBe(false);
        });
    });
});
