import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { Debugger } from '../src/debugger.js';
import { MockWorker, MockSharedArrayBuffer } from './helpers/mocks.js';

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
        getBreakpoints: vi.fn(() => [2, 5]),
    };
}

describe('Debugger', () => {
    let ui;
    let dbg;

    beforeEach(() => {
        ui = createMockUI();
        dbg = new Debugger(ui);
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    // ---------- 初始化状态 ----------
    describe('初始状态', () => {
        it('构造时处于未就绪/未运行/非调试状态并分配共享缓冲区', () => {
            expect(dbg.ui).toBe(ui);
            expect(dbg.worker).toBeNull();
            expect(dbg.isReady).toBe(false);
            expect(dbg.isRunning).toBe(false);
            expect(dbg.isDebugMode).toBe(false);
            expect(dbg.sharedBuffer).toBeInstanceOf(MockSharedArrayBuffer);
            expect(dbg.sharedBuffer).toBeInstanceOf(SharedArrayBuffer);
            expect(dbg.controlArray).toBeInstanceOf(Int32Array);
            expect(dbg.controlArray.length).toBe(2);
        });
    });

    // ---------- Worker 初始化 ----------
    describe('initPyodide', () => {
        it('创建 Worker 并发送 init 消息（携带 SharedArrayBuffer）', async () => {
            const initPromise = dbg.initPyodide();
            expect(MockWorker.instances).toHaveLength(1);
            const worker = MockWorker.instances[0];
            expect(worker.url).toContain('pyodide-worker.js');
            expect(worker.posted[0]).toMatchObject({ type: 'init' });
            expect(worker.posted[0].buffer).toBe(dbg.sharedBuffer);

            worker.emit({ type: 'ready' });
            await initPromise;

            expect(dbg.isReady).toBe(true);
        });

        it('Worker 报错时 reject 并通过 UI 显示错误', async () => {
            const promise = dbg.initPyodide();
            const worker = MockWorker.instances[0];
            worker.emitError('worker crashed');
            await expect(promise).rejects.toBeDefined();
            expect(ui.appendError).toHaveBeenCalledWith(
                expect.stringContaining('worker crashed')
            );
        });
    });

    // ---------- 运行 / 调试启动 ----------
    describe('run / debug 启动', () => {
        beforeEach(async () => {
            const promise = dbg.initPyodide();
            MockWorker.instances[0].emit({ type: 'ready' });
            await promise;
        });

        it('未就绪时 run/debug 不发送任何消息', () => {
            const fresh = new Debugger(createMockUI());
            fresh.run('code');
            fresh.debug('code');
            expect(MockWorker.instances).toHaveLength(1); // 只有上面 beforeEach 的 worker
        });

        it('run：进入运行状态、清空输出、发送 run 消息与断点列表', () => {
            dbg.run('print(1)');

            expect(dbg.isRunning).toBe(true);
            expect(dbg.isDebugMode).toBe(false);
            expect(ui.clearOutput).toHaveBeenCalledTimes(1);
            expect(ui.setStatus).toHaveBeenCalledWith('正在运行...');
            expect(ui.setDebugMode).toHaveBeenCalledWith(false);

            const worker = MockWorker.instances[0];
            const msg = worker.posted[worker.posted.length - 1];
            expect(msg).toEqual({
                type: 'run',
                code: 'print(1)',
                breakpoints: [2, 5],
            });
            // 共享缓冲区状态/命令被复位
            expect(Atomics.load(dbg.controlArray, 0)).toBe(0);
            expect(Atomics.load(dbg.controlArray, 1)).toBe(0);
        });

        it('debug：进入调试状态并发送 debug 消息', () => {
            dbg.debug('x = 1');

            expect(dbg.isRunning).toBe(true);
            expect(dbg.isDebugMode).toBe(true);
            expect(ui.setStatus).toHaveBeenCalledWith('正在调试...');
            expect(ui.setDebugMode).toHaveBeenCalledWith(true);

            const worker = MockWorker.instances[0];
            const msg = worker.posted[worker.posted.length - 1];
            expect(msg.type).toBe('debug');
            expect(msg.code).toBe('x = 1');
            expect(msg.breakpoints).toEqual([2, 5]);
        });

        it('运行中再次 run/debug 被忽略', () => {
            dbg.run('a = 1');
            const countAfterFirstRun = MockWorker.instances[0].posted.length;

            dbg.run('a = 2');
            dbg.debug('a = 3');

            expect(MockWorker.instances[0].posted).toHaveLength(countAfterFirstRun);
        });
    });

    // ---------- Worker 消息处理 ----------
    describe('Worker 消息处理', () => {
        let worker;
        beforeEach(async () => {
            const promise = dbg.initPyodide();
            worker = MockWorker.instances[0];
            worker.emit({ type: 'ready' });
            await promise;
        });

        it('stdout 消息转发到 UI 控制台', () => {
            worker.emit({ type: 'stdout', content: 'hello' });
            expect(ui.appendConsole).toHaveBeenCalledWith('hello');
        });

        it('stderr 消息转发到 UI 错误区', () => {
            worker.emit({ type: 'stderr', content: 'warning' });
            expect(ui.appendError).toHaveBeenCalledWith('warning');
        });

        it('paused 消息更新高亮行、变量、调用堆栈和状态', () => {
            const vars = { n: { type: 'int', value: '3' } };
            const stack = [{ name: 'fib', line: 2 }];
            worker.emit({ type: 'paused', line: 7, vars, stack });

            expect(ui.highlightLine).toHaveBeenCalledWith(7);
            expect(ui.updateVariables).toHaveBeenCalledWith(vars);
            expect(ui.updateCallStack).toHaveBeenCalledWith(stack);
            expect(ui.setStatus).toHaveBeenCalledWith('已暂停在第 7 行');
        });

        it('done 消息结束执行（正常完成）', () => {
            dbg.run('code');
            worker.emit({ type: 'done' });

            expect(dbg.isRunning).toBe(false);
            expect(dbg.isDebugMode).toBe(false);
            expect(ui.setStatus).toHaveBeenCalledWith('运行结束');
            expect(ui.setDebugMode).toHaveBeenCalledWith(false);
        });

        it('done(stopped) 消息显示调试已停止', () => {
            dbg.debug('code');
            worker.emit({ type: 'done', stopped: true });

            expect(dbg.isRunning).toBe(false);
            expect(ui.setStatus).toHaveBeenCalledWith('调试已停止');
        });

        it('error 消息展示错误并结束执行', () => {
            dbg.run('code');
            worker.emit({ type: 'error', message: 'NameError: x' });

            expect(ui.appendError).toHaveBeenCalledWith('NameError: x');
            expect(dbg.isRunning).toBe(false);
            expect(dbg.isDebugMode).toBe(false);
            expect(ui.setStatus).toHaveBeenCalledWith('运行结束');
            expect(ui.setDebugMode).toHaveBeenCalledWith(false);
        });
    });

    // ---------- 调试命令 ----------
    describe('调试命令 (Atomics 通信)', () => {
        let storeSpy;
        let notifySpy;
        beforeEach(async () => {
            const promise = dbg.initPyodide();
            MockWorker.instances[0].emit({ type: 'ready' });
            await promise;
            storeSpy = vi.spyOn(Atomics, 'store');
            notifySpy = vi.spyOn(Atomics, 'notify');
            dbg.debug('code');
            storeSpy.mockClear();
            notifySpy.mockClear();
        });

        it('非调试模式下 sendCommand 直接忽略', () => {
            dbg.isDebugMode = false;
            dbg.sendCommand(1);
            expect(storeSpy).not.toHaveBeenCalled();
            expect(notifySpy).not.toHaveBeenCalled();
        });

        it('continue 写入命令 1 并 notify 唤醒 Worker', () => {
            dbg.continue();
            expect(Atomics.load(dbg.controlArray, 1)).toBe(1);
            expect(Atomics.load(dbg.controlArray, 0)).toBe(0);
            expect(notifySpy).toHaveBeenCalledWith(dbg.controlArray, 0);
        });

        it('stepOver 写入命令 2', () => {
            dbg.stepOver();
            expect(Atomics.load(dbg.controlArray, 1)).toBe(2);
        });

        it('stepInto 写入命令 3', () => {
            dbg.stepInto();
            expect(Atomics.load(dbg.controlArray, 1)).toBe(3);
        });

        it('stepOut 写入命令 4', () => {
            dbg.stepOut();
            expect(Atomics.load(dbg.controlArray, 1)).toBe(4);
        });

        it('调试中 stop 写入命令 5', () => {
            dbg.stop();
            expect(Atomics.load(dbg.controlArray, 1)).toBe(5);
            expect(notifySpy).toHaveBeenCalled();
        });
    });

    // ---------- 停止（运行模式） ----------
    describe('stop（非调试模式）', () => {
        it('终止当前 Worker 并重新初始化，就绪后结束执行', async () => {
            const initPromise = dbg.initPyodide();
            const oldWorker = MockWorker.instances[0];
            oldWorker.emit({ type: 'ready' });
            await initPromise;

            dbg.run('while True: pass');
            expect(dbg.isRunning).toBe(true);

            dbg.stop();

            expect(oldWorker.terminated).toBe(true);
            expect(MockWorker.instances).toHaveLength(2);
            const newWorker = MockWorker.instances[1];
            expect(newWorker.posted[0]).toMatchObject({ type: 'init' });

            newWorker.emit({ type: 'ready' });

            await vi.waitFor(() => {
                expect(dbg.isRunning).toBe(false);
            });
            expect(ui.setStatus).toHaveBeenCalledWith('调试已停止');
            expect(ui.setDebugMode).toHaveBeenCalledWith(false);
        });
    });
});
