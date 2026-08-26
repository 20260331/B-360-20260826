import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { UI } from '../src/ui.js';
import { buildDom, clearDom } from './helpers/dom.js';
import { createMonacoGlobal, createMockEditor } from './helpers/monaco.js';

// Build a UI whose editor is a mock Monaco editor, bypassing initEditor's
// AMD `require` loader (which only exists in the browser page).
function createUIWithEditor() {
    const ui = new UI();
    const editor = createMockEditor({ value: 'line1\nline2\nline3' });
    ui.editor = editor;
    return { ui, editor };
}

beforeEach(() => {
    buildDom();
    globalThis.monaco = createMonacoGlobal();
});

afterEach(() => {
    clearDom();
});

describe('UI construction', () => {
    it('resolves all DOM elements from the document', () => {
        const ui = new UI();
        expect(ui.statusEl).toBe(document.getElementById('status'));
        expect(ui.consoleEl).toBe(document.getElementById('console-output'));
        expect(ui.errorEl).toBe(document.getElementById('error-output'));
        expect(ui.runBtn).toBe(document.getElementById('run-btn'));
        expect(ui.tabs.length).toBe(2);
        expect(ui.decorations).toEqual([]);
    });
});

describe('UI status and output display', () => {
    let ui;
    beforeEach(() => {
        ui = new UI();
    });

    it('setStatus writes text to the status element', () => {
        ui.setStatus('就绪');
        expect(ui.statusEl.textContent).toBe('就绪');
    });

    it('appendConsole appends text with a newline', () => {
        ui.appendConsole('a');
        ui.appendConsole('b');
        expect(ui.consoleEl.textContent).toBe('a\nb\n');
    });

    it('appendError appends and auto-switches to the error tab', () => {
        // Auto-switch fires the error tab's click handler, which is only wired
        // up by setupEventListeners, so install listeners first.
        const { ui: wiredUi } = createUIWithEditor();
        wiredUi.setupEventListeners({
            run: vi.fn(), debug: vi.fn(), stop: vi.fn(), continue: vi.fn(),
            stepOver: vi.fn(), stepInto: vi.fn(), stepOut: vi.fn(),
        });

        wiredUi.appendError('bad');
        expect(wiredUi.errorEl.textContent).toBe('bad\n');
        const errorTab = Array.from(wiredUi.tabs).find((t) => t.getAttribute('data-tab') === 'error');
        expect(errorTab.classList.contains('active')).toBe(true);
    });

    it('clearOutput empties both console and error areas', () => {
        ui.appendConsole('x');
        ui.appendError('y');
        ui.clearOutput();
        expect(ui.consoleEl.textContent).toBe('');
        expect(ui.errorEl.textContent).toBe('');
    });
});

describe('UI debug mode toggling', () => {
    let ui;
    beforeEach(() => {
        const built = createUIWithEditor();
        ui = built.ui;
    });

    it('activating debug mode shows controls and disables run/debug buttons', () => {
        ui.setDebugMode(true);
        expect(ui.debugControls.classList.contains('hidden')).toBe(false);
        expect(ui.runBtn.disabled).toBe(true);
        expect(ui.debugBtn.disabled).toBe(true);
    });

    it('deactivating debug mode hides controls, clears decorations and resets panels', () => {
        // seed a decoration so clearDecorations has something to remove
        ui.decorations = ui.editor.deltaDecorations([], [
            { range: new monaco.Range(1, 1, 1, 1), options: {} },
        ]);

        ui.setDebugMode(false);

        expect(ui.debugControls.classList.contains('hidden')).toBe(true);
        expect(ui.runBtn.disabled).toBe(false);
        expect(ui.debugBtn.disabled).toBe(false);
        expect(ui.decorations).toEqual([]);
        expect(ui.variablesEl.innerHTML).toContain('未在调试状态');
        expect(ui.callStackEl.innerHTML).toContain('未在调试状态');
    });
});

describe('UI breakpoint management', () => {
    let ui, editor;
    beforeEach(() => {
        const built = createUIWithEditor();
        ui = built.ui;
        editor = built.editor;
    });

    it('toggleBreakpoint adds a breakpoint glyph decoration and updates the list', () => {
        ui.toggleBreakpoint(3);

        const decos = editor.getModel().getAllDecorations();
        expect(decos.some((d) => d.options.glyphMarginClassName === 'breakpoint-glyph')).toBe(true);
        expect(ui.breakpointsEl.innerHTML).toContain('行 3');
    });

    it('toggleBreakpoint removes an existing breakpoint on the same line', () => {
        ui.toggleBreakpoint(3);
        ui.toggleBreakpoint(3);

        expect(ui.getBreakpoints()).toEqual([]);
        expect(ui.breakpointsEl.innerHTML).toContain('无断点');
    });

    it('getBreakpoints returns sorted line numbers of breakpoints only', () => {
        ui.toggleBreakpoint(5);
        ui.toggleBreakpoint(2);
        // add a non-breakpoint decoration which must be ignored
        editor.deltaDecorations([], [
            { range: new monaco.Range(9, 1, 9, 1), options: { className: 'debug-line-highlight' } },
        ]);

        expect(ui.getBreakpoints()).toEqual([2, 5]);
    });

    it('updateBreakpointsList shows empty message when there are none', () => {
        ui.updateBreakpointsList();
        expect(ui.breakpointsEl.innerHTML).toContain('无断点');
    });

    it('a gutter glyph mouse-down toggles a breakpoint', () => {
        // The UI's initEditor wires onMouseDown; here we register the same
        // handler manually to exercise the branch without the AMD loader.
        editor.onMouseDown((e) => {
            if (e.target.type === monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN) {
                ui.toggleBreakpoint(e.target.position.lineNumber);
            }
        });

        editor._fireMouseDown({
            target: {
                type: monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN,
                position: { lineNumber: 4 },
            },
        });

        expect(ui.getBreakpoints()).toEqual([4]);
    });
});

describe('UI line highlighting', () => {
    let ui, editor;
    beforeEach(() => {
        const built = createUIWithEditor();
        ui = built.ui;
        editor = built.editor;
    });

    it('highlightLine adds a highlight decoration and reveals the line', () => {
        ui.highlightLine(2);
        expect(ui.decorations.length).toBeGreaterThan(0);
        expect(editor._revealedLines).toContain(2);
        const decos = editor.getModel().getAllDecorations();
        expect(decos.some((d) => d.options.className === 'debug-line-highlight')).toBe(true);
    });

    it('highlightLine clears a previous highlight before adding the new one', () => {
        ui.highlightLine(2);
        const firstIds = [...ui.decorations];
        ui.highlightLine(5);
        // Old decorations were removed; new ids differ.
        expect(ui.decorations).not.toEqual(firstIds);
        const highlights = editor
            .getModel()
            .getAllDecorations()
            .filter((d) => d.options.className === 'debug-line-highlight');
        expect(highlights.length).toBe(1);
    });

    it('clearDecorations is a no-op when there are none', () => {
        const spy = vi.spyOn(editor, 'deltaDecorations');
        ui.clearDecorations();
        expect(spy).not.toHaveBeenCalled();
    });
});

describe('UI variables rendering', () => {
    let ui;
    beforeEach(() => {
        ui = new UI();
    });

    it('renders empty message when there are no variables', () => {
        ui.updateVariables({});
        expect(ui.variablesEl.innerHTML).toContain('无本地变量');
        ui.updateVariables(null);
        expect(ui.variablesEl.innerHTML).toContain('无本地变量');
    });

    it('renders variable name, type and value, skipping dunder names', () => {
        ui.updateVariables({
            x: { type: 'int', value: '10' },
            __hidden__: { type: 'int', value: '99' },
        });
        expect(ui.variablesEl.innerHTML).toContain('x');
        expect(ui.variablesEl.innerHTML).toContain('int');
        expect(ui.variablesEl.innerHTML).toContain('10');
        expect(ui.variablesEl.innerHTML).not.toContain('__hidden__');
    });
});

describe('UI call stack rendering', () => {
    let ui;
    beforeEach(() => {
        ui = new UI();
    });

    it('renders empty message when the stack is empty', () => {
        ui.updateCallStack([]);
        expect(ui.callStackEl.innerHTML).toContain('无调用堆栈');
        ui.updateCallStack(null);
        expect(ui.callStackEl.innerHTML).toContain('无调用堆栈');
    });

    it('renders each frame with its name and line', () => {
        ui.updateCallStack([
            { name: 'fib', line: 4 },
            { name: 'main', line: 7 },
        ]);
        expect(ui.callStackEl.innerHTML).toContain('fib [行 4]');
        expect(ui.callStackEl.innerHTML).toContain('main [行 7]');
        expect(ui.callStackEl.querySelectorAll('.stack-frame').length).toBe(2);
    });
});

describe('UI event listeners', () => {
    let ui;
    beforeEach(() => {
        const built = createUIWithEditor();
        ui = built.ui;
    });

    it('wires buttons to debugger methods and passes editor value', () => {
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

        ui.runBtn.onclick();
        expect(dbg.run).toHaveBeenCalledWith('line1\nline2\nline3');

        ui.debugBtn.onclick();
        expect(dbg.debug).toHaveBeenCalledWith('line1\nline2\nline3');

        document.getElementById('continue-btn').onclick();
        document.getElementById('step-over-btn').onclick();
        document.getElementById('step-into-btn').onclick();
        document.getElementById('step-out-btn').onclick();
        ui.stopBtn.onclick();

        expect(dbg.continue).toHaveBeenCalled();
        expect(dbg.stepOver).toHaveBeenCalled();
        expect(dbg.stepInto).toHaveBeenCalled();
        expect(dbg.stepOut).toHaveBeenCalled();
        expect(dbg.stop).toHaveBeenCalled();
    });

    it('tab clicks toggle active state and content visibility', () => {
        ui.setupEventListeners({
            run: vi.fn(), debug: vi.fn(), stop: vi.fn(), continue: vi.fn(),
            stepOver: vi.fn(), stepInto: vi.fn(), stepOut: vi.fn(),
        });

        const errorTab = Array.from(ui.tabs).find((t) => t.getAttribute('data-tab') === 'error');
        errorTab.onclick();

        expect(errorTab.classList.contains('active')).toBe(true);
        expect(ui.errorEl.classList.contains('hidden')).toBe(false);
        expect(ui.consoleEl.classList.contains('hidden')).toBe(true);
    });
});
