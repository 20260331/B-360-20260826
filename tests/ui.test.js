import { describe, it, expect, beforeEach, vi } from 'vitest';
import { UI } from '../src/ui.js';
import { DOM_HTML } from './helpers/mocks.js';

describe('UI', () => {
    let ui;

    beforeEach(async () => {
        ui = new UI();
        await ui.initEditor();
    });

    // ---------- 编辑器初始化 (Monaco mock) ----------
    describe('initEditor', () => {
        it('通过 AMD require.config 配置 monaco 路径并创建编辑器', () => {
            expect(globalThis.require.config).toHaveBeenCalledWith({
                paths: { vs: 'node_modules/monaco-editor/min/vs' },
            });
            expect(globalThis.monaco.editor.create).toHaveBeenCalledTimes(1);
            const options = ui.editor._options;
            expect(options.language).toBe('python');
            expect(options.theme).toBe('vs-dark');
            expect(options.glyphMargin).toBe(true);
            expect(options.value).toContain('def fib(n):');
        });

        it('注册了鼠标按下处理器用于断点切换', () => {
            expect(ui.editor.onMouseDown).toHaveBeenCalledTimes(1);
        });
    });

    // ---------- 输出展示 ----------
    describe('输出展示', () => {
        it('setStatus 更新状态栏文本', () => {
            ui.setStatus('就绪');
            expect(document.getElementById('status').textContent).toBe('就绪');
        });

        it('appendConsole 追加内容并换行', () => {
            ui.appendConsole('line1');
            ui.appendConsole('line2');
            expect(ui.consoleEl.textContent).toBe('line1\nline2\n');
        });

        it('appendConsole 滚动到底部', () => {
            Object.defineProperty(ui.consoleEl, 'scrollHeight', {
                value: 500,
                configurable: true,
            });
            ui.appendConsole('x');
            expect(ui.consoleEl.scrollTop).toBe(500);
        });

        it('appendError 追加错误内容并自动切换到错误 tab', () => {
            const dbg = { run: vi.fn(), debug: vi.fn(), stop: vi.fn() };
            ui.setupEventListeners(dbg);

            ui.appendError('boom');

            expect(ui.errorEl.textContent).toBe('boom\n');
            const errorTab = Array.from(ui.tabs).find(
                (t) => t.getAttribute('data-tab') === 'error'
            );
            expect(errorTab.classList.contains('active')).toBe(true);
            expect(ui.errorEl.classList.contains('hidden')).toBe(false);
            expect(ui.consoleEl.classList.contains('hidden')).toBe(true);
        });

        it('clearOutput 清空控制台和错误区', () => {
            ui.appendConsole('out');
            ui.appendError('err');
            ui.clearOutput();
            expect(ui.consoleEl.textContent).toBe('');
            expect(ui.errorEl.textContent).toBe('');
        });

        it('appendError 在缺少错误 tab 的 DOM 中也不抛错', () => {
            document.body.innerHTML = DOM_HTML.replace(
                /<div class="tabs">[\s\S]*?<\/div>/,
                '<div class="tabs"></div>'
            );
            const uiNoTabs = new UI();
            expect(() => uiNoTabs.appendError('oops')).not.toThrow();
            expect(document.getElementById('error-output').textContent).toBe(
                'oops\n'
            );
        });
    });

    // ---------- 调试模式切换 ----------
    describe('调试模式 setDebugMode', () => {
        it('进入调试模式：显示调试控件并禁用运行/调试按钮', () => {
            ui.setDebugMode(true);
            expect(ui.debugControls.classList.contains('hidden')).toBe(false);
            expect(ui.runBtn.disabled).toBe(true);
            expect(ui.debugBtn.disabled).toBe(true);
        });

        it('退出调试模式：隐藏调试控件、启用按钮并重置变量/堆栈/高亮', () => {
            ui.setDebugMode(true);
            ui.highlightLine(4);
            ui.updateVariables({ x: { type: 'int', value: '1' } });

            ui.setDebugMode(false);

            expect(ui.debugControls.classList.contains('hidden')).toBe(true);
            expect(ui.runBtn.disabled).toBe(false);
            expect(ui.debugBtn.disabled).toBe(false);
            expect(ui.decorations).toHaveLength(0);
            expect(ui.variablesEl.innerHTML).toContain('未在调试状态');
            expect(ui.callStackEl.innerHTML).toContain('未在调试状态');
        });
    });

    // ---------- 断点管理 ----------
    describe('断点管理', () => {
        it('toggleBreakpoint 在行上添加断点装饰', () => {
            ui.toggleBreakpoint(3);
            const bps = ui.getBreakpoints();
            expect(bps).toEqual([3]);
            expect(ui.breakpointsEl.innerHTML).toContain('行 3');
        });

        it('再次切换同一行移除断点', () => {
            ui.toggleBreakpoint(3);
            ui.toggleBreakpoint(3);
            expect(ui.getBreakpoints()).toEqual([]);
            expect(ui.breakpointsEl.innerHTML).toContain('无断点');
        });

        it('多个断点按行号排序返回', () => {
            ui.toggleBreakpoint(8);
            ui.toggleBreakpoint(2);
            ui.toggleBreakpoint(5);
            expect(ui.getBreakpoints()).toEqual([2, 5, 8]);
            expect(ui.breakpointsEl.innerHTML).toContain('行 2');
            expect(ui.breakpointsEl.innerHTML).toContain('行 5');
            expect(ui.breakpointsEl.innerHTML).toContain('行 8');
        });

        it('高亮行装饰不算作断点', () => {
            ui.highlightLine(4);
            expect(ui.getBreakpoints()).toEqual([]);
        });

        it('点击编辑器行号槽位 (GUTTER_GLYPH_MARGIN) 切换断点', () => {
            ui.editor._triggerMouseDown({
                type: globalThis.monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN,
                position: { lineNumber: 6 },
            });
            expect(ui.getBreakpoints()).toEqual([6]);

            ui.editor._triggerMouseDown({
                type: globalThis.monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN,
                position: { lineNumber: 6 },
            });
            expect(ui.getBreakpoints()).toEqual([]);
        });

        it('点击编辑器其它区域不切换断点', () => {
            ui.editor._triggerMouseDown({
                type: globalThis.monaco.editor.MouseTargetType.CONTENT_TEXT,
                position: { lineNumber: 6 },
            });
            expect(ui.getBreakpoints()).toEqual([]);
        });
    });

    // ---------- 调试高亮 ----------
    describe('行高亮', () => {
        it('highlightLine 添加调试高亮装饰并滚动到该行', () => {
            ui.highlightLine(7);
            const decos = ui.editor._decorations;
            expect(decos).toHaveLength(1);
            expect(decos[0].options.className).toBe('debug-line-highlight');
            expect(decos[0].options.glyphMarginClassName).toBe('debug-arrow-glyph');
            expect(decos[0].range.startLineNumber).toBe(7);
            expect(ui.editor.revealLineInCenterIfOutsideViewport).toHaveBeenCalledWith(7);
        });

        it('多次 highlightLine 只保留一行高亮 (clearDecorations 生效)', () => {
            ui.highlightLine(1);
            ui.highlightLine(2);
            expect(ui.editor._decorations).toHaveLength(1);
            expect(ui.editor._decorations[0].range.startLineNumber).toBe(2);

            ui.clearDecorations();
            expect(ui.editor._decorations).toHaveLength(0);
            expect(ui.decorations).toHaveLength(0);
        });
    });

    // ---------- 变量与调用堆栈 ----------
    describe('变量与调用堆栈展示', () => {
        it('updateVariables 无变量时显示空提示', () => {
            ui.updateVariables(null);
            expect(ui.variablesEl.innerHTML).toContain('无本地变量');
            ui.updateVariables({});
            expect(ui.variablesEl.innerHTML).toContain('无本地变量');
        });

        it('updateVariables 渲染变量名/类型/值并过滤 __ 开头的内部变量', () => {
            ui.updateVariables({
                x: { type: 'int', value: '42' },
                __hidden: { type: 'str', value: 'secret' },
            });
            expect(ui.variablesEl.innerHTML).toContain('x');
            expect(ui.variablesEl.innerHTML).toContain('(int)');
            expect(ui.variablesEl.innerHTML).toContain('42');
            expect(ui.variablesEl.innerHTML).not.toContain('__hidden');
        });

        it('updateCallStack 空堆栈显示空提示', () => {
            ui.updateCallStack(null);
            expect(ui.callStackEl.innerHTML).toContain('无调用堆栈');
        });

        it('updateCallStack 渲染堆栈帧', () => {
            ui.updateCallStack([
                { name: 'fib', line: 3 },
                { name: '<module>', line: 9 },
            ]);
            expect(ui.callStackEl.innerHTML).toContain('fib [行 3]');
            expect(ui.callStackEl.innerHTML).toContain('<module> [行 9]');
        });
    });

    // ---------- 事件绑定 ----------
    describe('setupEventListeners', () => {
        let dbg;
        beforeEach(() => {
            dbg = {
                run: vi.fn(),
                debug: vi.fn(),
                stop: vi.fn(),
                continue: vi.fn(),
                stepOver: vi.fn(),
                stepInto: vi.fn(),
                stepOut: vi.fn(),
            };
            ui.setupEventListeners(dbg);
        });

        it('运行按钮调用 debugger.run 并传入编辑器内容', () => {
            document.getElementById('run-btn').click();
            expect(dbg.run).toHaveBeenCalledWith('print("hello")');
        });

        it('调试按钮调用 debugger.debug', () => {
            document.getElementById('debug-btn').click();
            expect(dbg.debug).toHaveBeenCalledWith('print("hello")');
        });

        it('停止按钮调用 debugger.stop', () => {
            document.getElementById('stop-btn').click();
            expect(dbg.stop).toHaveBeenCalledTimes(1);
        });

        it('调试控制按钮分别绑定 continue/stepOver/stepInto/stepOut', () => {
            document.getElementById('continue-btn').click();
            document.getElementById('step-over-btn').click();
            document.getElementById('step-into-btn').click();
            document.getElementById('step-out-btn').click();
            expect(dbg.continue).toHaveBeenCalledTimes(1);
            expect(dbg.stepOver).toHaveBeenCalledTimes(1);
            expect(dbg.stepInto).toHaveBeenCalledTimes(1);
            expect(dbg.stepOut).toHaveBeenCalledTimes(1);
        });

        it('点击 tab 切换激活状态和内容区可见性', () => {
            const consoleTab = Array.from(ui.tabs).find(
                (t) => t.getAttribute('data-tab') === 'console'
            );
            const errorTab = Array.from(ui.tabs).find(
                (t) => t.getAttribute('data-tab') === 'error'
            );

            errorTab.click();
            expect(errorTab.classList.contains('active')).toBe(true);
            expect(consoleTab.classList.contains('active')).toBe(false);
            expect(ui.errorEl.classList.contains('hidden')).toBe(false);
            expect(ui.consoleEl.classList.contains('hidden')).toBe(true);

            consoleTab.click();
            expect(consoleTab.classList.contains('active')).toBe(true);
            expect(ui.consoleEl.classList.contains('hidden')).toBe(false);
            expect(ui.errorEl.classList.contains('hidden')).toBe(true);
        });
    });
});
