import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { buildDom, clearDom } from './helpers/dom.js';

// Mock the UI and Debugger modules so we can assert how App orchestrates them
// without pulling in Monaco/Worker internals (those are covered elsewhere).
const initEditor = vi.fn(async () => {});
const setupEventListeners = vi.fn();
const setStatus = vi.fn();
const appendError = vi.fn();
const initPyodide = vi.fn(async () => {});

vi.mock('../src/ui.js', () => ({
    UI: vi.fn(function () {
        this.initEditor = initEditor;
        this.setupEventListeners = setupEventListeners;
        this.setStatus = setStatus;
        this.appendError = appendError;
    }),
}));

vi.mock('../src/debugger.js', () => ({
    Debugger: vi.fn(function () {
        this.initPyodide = initPyodide;
    }),
}));

async function loadMain() {
    vi.resetModules();
    // Re-import so the module-level DOMContentLoaded listener is registered.
    return import('../src/main.js');
}

beforeEach(() => {
    buildDom();
    vi.clearAllMocks();
    initEditor.mockResolvedValue(undefined);
    initPyodide.mockResolvedValue(undefined);
});

afterEach(() => {
    clearDom();
    delete window.app;
});

describe('App bootstrap', () => {
    it('registers a DOMContentLoaded handler that builds the App', async () => {
        await loadMain();
        window.dispatchEvent(new Event('DOMContentLoaded'));
        await vi.waitFor(() => expect(window.app).toBeDefined());
    });

    it('initializes editor, listeners and Pyodide on a supported environment', async () => {
        await loadMain();
        window.dispatchEvent(new Event('DOMContentLoaded'));

        await vi.waitFor(() => {
            expect(initEditor).toHaveBeenCalled();
            expect(setupEventListeners).toHaveBeenCalled();
            expect(initPyodide).toHaveBeenCalled();
            expect(setStatus).toHaveBeenCalledWith('Pyodide 已就绪');
        });
    });

    it('reports an error when SharedArrayBuffer is unsupported', async () => {
        const saved = globalThis.SharedArrayBuffer;
        // eslint-disable-next-line no-global-assign
        delete globalThis.SharedArrayBuffer;
        try {
            await loadMain();
            window.dispatchEvent(new Event('DOMContentLoaded'));
            await vi.waitFor(() => {
                expect(setStatus).toHaveBeenCalledWith('环境不支持');
                expect(appendError).toHaveBeenCalledWith(expect.stringContaining('SharedArrayBuffer'));
            });
            expect(initEditor).not.toHaveBeenCalled();
        } finally {
            globalThis.SharedArrayBuffer = saved;
        }
    });

    it('reports a Pyodide load failure', async () => {
        initPyodide.mockRejectedValueOnce(new Error('load fail'));
        await loadMain();
        window.dispatchEvent(new Event('DOMContentLoaded'));

        await vi.waitFor(() => {
            expect(setStatus).toHaveBeenCalledWith('Pyodide 加载失败');
            expect(appendError).toHaveBeenCalledWith(expect.stringContaining('load fail'));
        });
    });
});
