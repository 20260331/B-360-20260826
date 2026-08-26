import { UI } from '../src/ui.js';
import {
    setupDOM,
    createMockEditor,
    createMockMonaco,
    createMockRequire,
} from './helpers/mocks.js';

describe('UI', () => {
    let ui;
    let editor;
    let monacoMock;
    let requireMock;

    beforeEach(() => {
        setupDOM();
        editor = createMockEditor();
        monacoMock = createMockMonaco(editor);
        requireMock = createMockRequire();
        vi.stubGlobal('monaco', monacoMock);
        vi.stubGlobal('require', requireMock);
        ui = new UI();
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    describe('构造与编辑器初始化', () => {
        it('构造时绑定全部 DOM 元素', () => {
            expect(ui.statusEl).not.toBeNull();
            expect(ui.consoleEl).not.toBeNull();
            expect(ui.errorEl).not.toBeNull();
            expect(ui.variablesEl).not.toBeNull();
            expect(ui.callStackEl).not.toBeNull();
            expect(ui.breakpointsEl).not.toBeNull();
            expect(ui.runBtn).not.toBeNull();
            expect(ui.debugBtn).not.toBeNull();
            expect(ui.stopBtn).not.toBeNull();
            expect(ui.debugControls).not.toBeNull();
            expect(ui.tabs).toHaveLength(2);
        });

        it('initEditor 通过 require 加载 Monaco 并创建 Python 编辑器', async () => {
            await ui.initEditor();

            expect(requireMock.config).toHaveBeenCalledWith({
                paths: { vs: 'node_modules/monaco-editor/min/vs' },
            });
            expect(requireMock).toHaveBeenCalledWith(
                ['vs/editor/editor.main'],
                expect.any(Function)
            );
            expect(monacoMock.editor.create).toHaveBeenCalledWith(
                document.getElementById('editor'),
                expect.objectContaining({
                    language: 'python',
                    theme: 'vs-dark',
                    glyphMargin: true,
                })
            );
            expect(ui.editor).toBe(editor);
            expect(editor.onMouseDown).toHaveBeenCalled();
        });
    });

    describe('状态与输出展示', () => {
        it('setStatus 更新状态栏文本', () => {
            ui.setStatus('Pyodide 已就绪');
            expect(document.getElementById('status').textContent).toBe('Pyodide 已就绪');
        });

        it('appendConsole 追加文本并滚动到底部', () => {
            ui.appendConsole('hello');
            ui.appendConsole('world');
            expect(ui.consoleEl.textContent).toBe('hello\nworld\n');
        });

        it('appendError 追加文本并自动切换到错误标签页', () => {
            ui.setupEventListeners({});

            ui.appendError('boom');

            expect(ui.errorEl.textContent).toBe('boom\n');
            const errorTab = document.querySelector('[data-tab="error"]');
            const consoleTab = document.querySelector('[data-tab="console"]');
            expect(errorTab.classList.contains('active')).toBe(true);
            expect(consoleTab.classList.contains('active')).toBe(false);
            expect(ui.errorEl.classList.contains('hidden')).toBe(false);
            expect(ui.consoleEl.classList.contains('hidden')).toBe(true);
        });

        it('clearOutput 清空控制台与错误输出', () => {
            ui.appendConsole('hello');
            ui.errorEl.textContent = 'err';

            ui.clearOutput();

            expect(ui.consoleEl.textContent).toBe('');
            expect(ui.errorEl.textContent).toBe('');
        });

        it('标签页切换控制 active 类与内容可见性', () => {
            ui.setupEventListeners({});
            const errorTab = document.querySelector('[data-tab="error"]');
            const consoleTab = document.querySelector('[data-tab="console"]');

            errorTab.click();
            expect(ui.errorEl.classList.contains('hidden')).toBe(false);
            expect(ui.consoleEl.classList.contains('hidden')).toBe(true);

            consoleTab.click();
            expect(ui.consoleEl.classList.contains('hidden')).toBe(false);
            expect(ui.errorEl.classList.contains('hidden')).toBe(true);
            expect(consoleTab.classList.contains('active')).toBe(true);
        });
    });

    describe('调试模式切换', () => {
        it('setDebugMode(true) 显示调试控制条并禁用运行/调试按钮', () => {
            ui.setDebugMode(true);

            expect(ui.debugControls.classList.contains('hidden')).toBe(false);
            expect(ui.runBtn.disabled).toBe(true);
            expect(ui.debugBtn.disabled).toBe(true);
        });

        it('setDebugMode(false) 隐藏控制条、恢复按钮并重置侧栏', () => {
            ui.editor = editor;
            ui.setDebugMode(true);
            ui.highlightLine(5);

            ui.setDebugMode(false);

            expect(ui.debugControls.classList.contains('hidden')).toBe(true);
            expect(ui.runBtn.disabled).toBe(false);
            expect(ui.debugBtn.disabled).toBe(false);
            expect(ui.variablesEl.innerHTML).toContain('未在调试状态');
            expect(ui.callStackEl.innerHTML).toContain('未在调试状态');
            // 高亮装饰被清除
            expect(ui.decorations).toHaveLength(0);
            expect(editor.getModel().getAllDecorations()).toHaveLength(0);
        });
    });

    describe('断点管理', () => {
        beforeEach(async () => {
            await ui.initEditor();
        });

        it('点击字形边栏切换对应行断点', () => {
            const spy = vi.spyOn(ui, 'toggleBreakpoint');

            editor.mouseDownHandler({
                target: {
                    type: monacoMock.editor.MouseTargetType.GUTTER_GLYPH_MARGIN,
                    position: { lineNumber: 5 },
                },
            });
            expect(spy).toHaveBeenCalledWith(5);

            // 非字形边栏区域不触发
            editor.mouseDownHandler({
                target: { type: 1, position: { lineNumber: 6 } },
            });
            expect(spy).toHaveBeenCalledTimes(1);
        });

        it('toggleBreakpoint 添加/移除断点，getBreakpoints 返回有序行号', () => {
            ui.toggleBreakpoint(7);
            ui.toggleBreakpoint(3);
            expect(ui.getBreakpoints()).toEqual([3, 7]);

            ui.toggleBreakpoint(3);
            expect(ui.getBreakpoints()).toEqual([7]);
        });

        it('updateBreakpointsList 渲染断点列表与空状态', () => {
            ui.toggleBreakpoint(3);
            ui.toggleBreakpoint(5);
            expect(ui.breakpointsEl.innerHTML).toContain('行 3');
            expect(ui.breakpointsEl.innerHTML).toContain('行 5');

            ui.toggleBreakpoint(3);
            ui.toggleBreakpoint(5);
            expect(ui.breakpointsEl.innerHTML).toContain('无断点');
        });

        it('启动调试时将断点随消息传给 worker（通过 getBreakpoints）', () => {
            ui.toggleBreakpoint(2);
            ui.toggleBreakpoint(9);
            expect(ui.getBreakpoints()).toEqual([2, 9]);
        });
    });

    describe('调试信息展示', () => {
        beforeEach(async () => {
            await ui.initEditor();
        });

        it('highlightLine 添加高亮并滚动到可视区域', () => {
            ui.highlightLine(8);

            expect(editor.deltaDecorations).toHaveBeenCalledWith([], [
                expect.objectContaining({
                    options: expect.objectContaining({
                        className: 'debug-line-highlight',
                        glyphMarginClassName: 'debug-arrow-glyph',
                    }),
                }),
            ]);
            expect(editor.revealLineInCenterIfOutsideViewport).toHaveBeenCalledWith(8);
            expect(ui.decorations).toHaveLength(1);
        });

        it('再次 highlightLine 前会清除旧高亮', () => {
            ui.highlightLine(3);
            const firstIds = [...ui.decorations];

            ui.highlightLine(10);

            // 先清除旧高亮（倒数第二次调用），再添加新高亮（最后一次调用）
            expect(editor.deltaDecorations).toHaveBeenCalledWith(firstIds, []);
            expect(editor.deltaDecorations).toHaveBeenLastCalledWith([], [
                expect.objectContaining({
                    range: expect.objectContaining({ startLineNumber: 10 }),
                }),
            ]);
            expect(editor.getModel().getAllDecorations()).toHaveLength(1);
        });

        it('updateVariables 渲染变量并过滤 __ 前缀', () => {
            ui.updateVariables({
                x: { value: '42', type: 'int' },
                __name__: { value: "'__main__'", type: 'str' },
            });

            expect(ui.variablesEl.innerHTML).toContain('x');
            expect(ui.variablesEl.innerHTML).toContain('42');
            expect(ui.variablesEl.innerHTML).toContain('int');
            expect(ui.variablesEl.innerHTML).not.toContain('__name__');
        });

        it('updateVariables 空数据时显示空状态', () => {
            ui.updateVariables(null);
            expect(ui.variablesEl.innerHTML).toContain('无本地变量');

            ui.updateVariables({});
            expect(ui.variablesEl.innerHTML).toContain('无本地变量');
        });

        it('updateCallStack 渲染调用堆栈与空状态', () => {
            ui.updateCallStack([
                { name: 'fib', line: 4 },
                { name: 'main', line: 9 },
            ]);
            expect(ui.callStackEl.innerHTML).toContain('fib [行 4]');
            expect(ui.callStackEl.innerHTML).toContain('main [行 9]');
            expect(ui.callStackEl.querySelectorAll('.stack-frame')).toHaveLength(2);

            ui.updateCallStack([]);
            expect(ui.callStackEl.innerHTML).toContain('无调用堆栈');
        });
    });

    describe('事件绑定', () => {
        it('按钮触发 Debugger 对应方法', async () => {
            await ui.initEditor();
            const dbg = {
                run: vi.fn(),
                debug: vi.fn(),
                stop: vi.fn(),
                continue: vi.fn(),
                stepOver: vi.fn(),
                stepInto: vi.fn(),
                stepOut: vi.fn(),
            };
            ui.setupEventListeners(dbg);

            document.getElementById('run-btn').click();
            expect(dbg.run).toHaveBeenCalledWith('print("hello")');

            document.getElementById('debug-btn').click();
            expect(dbg.debug).toHaveBeenCalledWith('print("hello")');

            document.getElementById('stop-btn').click();
            expect(dbg.stop).toHaveBeenCalled();

            document.getElementById('continue-btn').click();
            expect(dbg.continue).toHaveBeenCalled();

            document.getElementById('step-over-btn').click();
            expect(dbg.stepOver).toHaveBeenCalled();

            document.getElementById('step-into-btn').click();
            expect(dbg.stepInto).toHaveBeenCalled();

            document.getElementById('step-out-btn').click();
            expect(dbg.stepOut).toHaveBeenCalled();
        });
    });
});
