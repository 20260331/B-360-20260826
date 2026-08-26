import { describe, it, expect, beforeEach, vi } from 'vitest';
import { MockWorker } from './helpers/mocks.js';

// Boots the app the same way index.html does: import main.js then fire
// DOMContentLoaded. Returns the mock worker so tests can drive messages.
async function bootApp() {
    vi.resetModules();
    delete window.app;
    await import('../src/main.js');

    window.dispatchEvent(new window.Event('DOMContentLoaded'));

    await vi.waitFor(() => {
        expect(MockWorker.instances.length).toBeGreaterThan(0);
    });
    return MockWorker.instances[MockWorker.instances.length - 1];
}

describe('App 启动流程 (main.js)', () => {
    beforeEach(() => {
        MockWorker.instances.length = 0;
    });

    it('DOMContentLoaded 后创建 app，编辑器初始化且 Worker ready 后显示就绪状态', async () => {
        const worker = await bootApp();
        worker.emit({ type: 'ready' });

        await vi.waitFor(() => {
            expect(document.getElementById('status').textContent).toBe(
                'Pyodide 已就绪'
            );
        });

        expect(window.app).toBeTruthy();
        expect(window.app.ui.editor).toBeTruthy();
        expect(window.app.debugger.isReady).toBe(true);
    });

    it('Worker 初始化失败时显示加载失败状态和错误信息', async () => {
        const worker = await bootApp();
        worker.emitError('network down');

        await vi.waitFor(() => {
            expect(document.getElementById('status').textContent).toBe(
                'Pyodide 加载失败'
            );
        });

        expect(document.getElementById('error-output').textContent).toContain(
            'network down'
        );
    });
});
