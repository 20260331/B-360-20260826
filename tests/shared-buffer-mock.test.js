import { describe, it, expect, afterEach } from 'vitest';
import { Debugger } from '../src/debugger.js';
import {
    MockSharedArrayBuffer,
    MockWorker,
    createMockAtomics,
    installSharedArrayBufferMock,
    ensureSharedArrayBuffer,
} from './helpers/mocks.js';

function createMockUI() {
    return {
        appendConsole: () => {},
        appendError: () => {},
        highlightLine: () => {},
        updateVariables: () => {},
        updateCallStack: () => {},
        setStatus: () => {},
        setDebugMode: () => {},
        clearOutput: () => {},
        getBreakpoints: () => [],
    };
}

describe('测试环境显式 SharedArrayBuffer / Atomics mock', () => {
    it('全局 SharedArrayBuffer 是显式 mock 而非运行时原生实现', () => {
        expect(globalThis.SharedArrayBuffer).toBe(MockSharedArrayBuffer);

        const buffer = new SharedArrayBuffer(16);
        expect(buffer).toBeInstanceOf(MockSharedArrayBuffer);
        expect(buffer).toBeInstanceOf(ArrayBuffer);
        expect(buffer.byteLength).toBe(16);

        // Int32Array 视图可正常读写
        const view = new Int32Array(buffer);
        view[0] = 42;
        expect(view[0]).toBe(42);
    });

    it('Atomics 被显式 mock：store/load 往返、exchange 返回旧值', () => {
        const view = new Int32Array(new SharedArrayBuffer(8));

        expect(Atomics.store(view, 0, 7)).toBe(7);
        expect(Atomics.load(view, 0)).toBe(7);
        expect(Atomics.store).toHaveBeenCalledTimes(1);
        expect(Atomics.load).toHaveBeenCalledTimes(1);

        expect(Atomics.exchange(view, 0, 9)).toBe(7);
        expect(Atomics.load(view, 0)).toBe(9);
    });

    it('Atomics.notify 不唤醒任何线程、Atomics.wait 永不阻塞', () => {
        const view = new Int32Array(new SharedArrayBuffer(8));
        Atomics.store(view, 0, 2);

        expect(Atomics.notify(view, 0)).toBe(0);
        expect(Atomics.wait(view, 0, 2)).toBe('ok');
        expect(Atomics.wait(view, 0, 99)).toBe('not-equal');
    });

    it('createMockAtomics 每次生成独立的可观察 mock', () => {
        const atomics = createMockAtomics();
        const view = new Int32Array(new MockSharedArrayBuffer(8));
        atomics.store(view, 0, 3);
        expect(atomics.load(view, 0)).toBe(3);
        expect(atomics.store).toHaveBeenCalledTimes(1);
    });

    it('Debugger 在 mock 环境下分配 mock 缓冲区并通过 mock Atomics 通信', async () => {
        const ui = createMockUI();
        const dbg = new Debugger(ui);

        expect(dbg.sharedBuffer).toBeInstanceOf(MockSharedArrayBuffer);
        expect(dbg.controlArray).toBeInstanceOf(Int32Array);

        // initPyodide 通过 mock Worker 就绪
        const ready = dbg.initPyodide();
        MockWorker.instances[0].emit({ type: 'ready' });
        await ready;

        dbg.debug('x = 1');
        Atomics.store.mockClear?.();
        Atomics.notify.mockClear?.();

        dbg.continue();
        expect(Atomics.store).toHaveBeenCalledWith(dbg.controlArray, 1, 1);
        expect(Atomics.store).toHaveBeenCalledWith(dbg.controlArray, 0, 0);
        expect(Atomics.notify).toHaveBeenCalledWith(dbg.controlArray, 0);
        expect(Atomics.load(dbg.controlArray, 1)).toBe(1);
    });

    it('installSharedArrayBufferMock 返回的 restore() 可还原原始全局', () => {
        const nativeBuffer = globalThis.SharedArrayBuffer;
        const nativeAtomics = globalThis.Atomics;

        const restore = installSharedArrayBufferMock(globalThis);
        expect(globalThis.SharedArrayBuffer).toBe(MockSharedArrayBuffer);

        restore();
        expect(globalThis.SharedArrayBuffer).toBe(nativeBuffer);
        expect(globalThis.Atomics).toBe(nativeAtomics);
    });
});

describe('SharedArrayBuffer fallback（环境缺少原生实现）', () => {
    afterEach(() => {
        // setup 的 beforeEach 会重装 mock，这里兜底保证同文件后续测试不受影响
        installSharedArrayBufferMock(globalThis);
    });

    it('ensureSharedArrayBuffer 在 SAB 缺失时安装 ArrayBuffer 兜底 mock', () => {
        delete globalThis.SharedArrayBuffer;
        expect(typeof globalThis.SharedArrayBuffer).toBe('undefined');

        ensureSharedArrayBuffer(globalThis);

        expect(globalThis.SharedArrayBuffer).toBe(MockSharedArrayBuffer);
        const buffer = new globalThis.SharedArrayBuffer(8);
        const view = new Int32Array(buffer);
        view[0] = 5;
        expect(view[0]).toBe(5);
    });

    it('ensureSharedArrayBuffer 不覆盖已存在的 SharedArrayBuffer', () => {
        const existing = globalThis.SharedArrayBuffer;
        ensureSharedArrayBuffer(globalThis);
        expect(globalThis.SharedArrayBuffer).toBe(existing);
    });

    it('缺少 SAB 的环境装上 fallback + mock Atomics 后 Debugger 仍可工作', () => {
        delete globalThis.SharedArrayBuffer;
        ensureSharedArrayBuffer(globalThis);
        globalThis.Atomics = createMockAtomics();

        const dbg = new Debugger(createMockUI());
        expect(dbg.sharedBuffer).toBeInstanceOf(ArrayBuffer);
        dbg.isDebugMode = true;
        dbg.stepOver();
        expect(Atomics.load(dbg.controlArray, 1)).toBe(2);
    });
});
