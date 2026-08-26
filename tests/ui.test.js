import { describe, it, expect, beforeEach, vi } from 'vitest';
import { UI } from '../src/ui.js';

describe('UI', () => {
  let ui;
  let mocks;

  beforeEach(() => {
    mocks = globalThis.__testMocks;
    ui = new UI();
    ui.editor = mocks.editor;
  });

  describe('constructor', () => {
    it('should initialize all DOM element references', () => {
      expect(ui.statusEl).toBe(mocks.dom.status);
      expect(ui.consoleEl).toBe(mocks.dom.consoleOutput);
      expect(ui.errorEl).toBe(mocks.dom.errorOutput);
      expect(ui.variablesEl).toBe(mocks.dom.variablesList);
      expect(ui.callStackEl).toBe(mocks.dom.callStack);
      expect(ui.breakpointsEl).toBe(mocks.dom.breakpointsList);
      expect(ui.runBtn).toBe(mocks.dom.runBtn);
      expect(ui.debugBtn).toBe(mocks.dom.debugBtn);
      expect(ui.stopBtn).toBe(mocks.dom.stopBtn);
    });

    it('should initialize decorations as empty array', () => {
      expect(ui.decorations).toEqual([]);
    });
  });

  describe('initEditor', () => {
    it('should configure require paths and create monaco editor', async () => {
      await ui.initEditor();

      expect(globalThis.__amdRequire__.config).toHaveBeenCalledWith({
        paths: { vs: 'node_modules/monaco-editor/min/vs' }
      });
      expect(mocks.monacoMock.editor.create).toHaveBeenCalled();
      expect(ui.editor).toBe(mocks.editor);
    });

    it('should resolve the promise after editor creation', async () => {
      await expect(ui.initEditor()).resolves.toBeUndefined();
    });

    it('should register mouse down handler for breakpoint toggling', async () => {
      await ui.initEditor();
      expect(ui.editor.onMouseDown).toHaveBeenCalled();
    });
  });

  describe('setStatus', () => {
    it('should set status element text content', () => {
      ui.setStatus('测试状态');
      expect(ui.statusEl.textContent).toBe('测试状态');
    });

    it('should update status when called multiple times', () => {
      ui.setStatus('状态1');
      ui.setStatus('状态2');
      expect(ui.statusEl.textContent).toBe('状态2');
    });
  });

  describe('appendConsole', () => {
    it('should append text with newline to console', () => {
      ui.appendConsole('Hello');
      expect(ui.consoleEl.textContent).toBe('Hello\n');
    });

    it('should append multiple texts cumulatively', () => {
      ui.appendConsole('Line 1');
      ui.appendConsole('Line 2');
      expect(ui.consoleEl.textContent).toBe('Line 1\nLine 2\n');
    });

    it('should scroll to bottom', () => {
      ui.appendConsole('Test');
      expect(ui.consoleEl.scrollTop).toBe(ui.consoleEl.scrollHeight);
    });
  });

  describe('appendError', () => {
    it('should append text with newline to error output', () => {
      ui.appendError('Error message');
      expect(ui.errorEl.textContent).toBe('Error message\n');
    });

    it('should append multiple errors cumulatively', () => {
      ui.appendError('Error 1');
      ui.appendError('Error 2');
      expect(ui.errorEl.textContent).toBe('Error 1\nError 2\n');
    });

    it('should auto-switch to error tab', () => {
      const errorTab = Array.from(ui.tabs).find(t => t.getAttribute('data-tab') === 'error');
      const clickSpy = vi.spyOn(errorTab, 'click');
      ui.appendError('Test error');
      expect(clickSpy).toHaveBeenCalled();
    });

    it('should scroll error output to bottom', () => {
      ui.appendError('Test');
      expect(ui.errorEl.scrollTop).toBe(ui.errorEl.scrollHeight);
    });
  });

  describe('clearOutput', () => {
    it('should clear both console and error text content', () => {
      ui.consoleEl.textContent = 'some output';
      ui.errorEl.textContent = 'some error';

      ui.clearOutput();

      expect(ui.consoleEl.textContent).toBe('');
      expect(ui.errorEl.textContent).toBe('');
    });
  });

  describe('setDebugMode', () => {
    it('should show debug controls and disable run/debug buttons when active', () => {
      ui.setDebugMode(true);

      expect(ui.debugControls.classList.contains('hidden')).toBe(false);
      expect(ui.runBtn.disabled).toBe(true);
      expect(ui.debugBtn.disabled).toBe(true);
    });

    it('should hide debug controls and enable run/debug buttons when inactive', () => {
      ui.setDebugMode(true);
      ui.setDebugMode(false);

      expect(ui.debugControls.classList.contains('hidden')).toBe(true);
      expect(ui.runBtn.disabled).toBe(false);
      expect(ui.debugBtn.disabled).toBe(false);
    });

    it('should clear decorations and reset panels when exiting debug mode', () => {
      ui.decorations = ['deco-1', 'deco-2'];
      const clearDecoSpy = vi.spyOn(ui, 'clearDecorations');

      ui.setDebugMode(false);

      expect(clearDecoSpy).toHaveBeenCalled();
      expect(ui.variablesEl.innerHTML).toContain('未在调试状态');
      expect(ui.callStackEl.innerHTML).toContain('未在调试状态');
    });
  });

  describe('toggleBreakpoint', () => {
    it('should add a breakpoint when none exists on the line', () => {
      ui.toggleBreakpoint(5);

      const bps = ui.getBreakpoints();
      expect(bps).toContain(5);
      expect(ui.editor.deltaDecorations).toHaveBeenCalled();
    });

    it('should remove breakpoint when one already exists on the line', () => {
      ui.toggleBreakpoint(3);
      ui.toggleBreakpoint(3);

      const bps = ui.getBreakpoints();
      expect(bps).not.toContain(3);
    });

    it('should support multiple breakpoints on different lines', () => {
      ui.toggleBreakpoint(1);
      ui.toggleBreakpoint(5);
      ui.toggleBreakpoint(10);

      const bps = ui.getBreakpoints();
      expect(bps).toEqual([1, 5, 10]);
    });

    it('should update breakpoints list UI after toggling', () => {
      const updateSpy = vi.spyOn(ui, 'updateBreakpointsList');
      ui.toggleBreakpoint(2);
      expect(updateSpy).toHaveBeenCalled();
    });
  });

  describe('getBreakpoints', () => {
    it('should return empty array when no breakpoints set', () => {
      expect(ui.getBreakpoints()).toEqual([]);
    });

    it('should return sorted breakpoint line numbers', () => {
      ui.toggleBreakpoint(10);
      ui.toggleBreakpoint(2);
      ui.toggleBreakpoint(8);

      const bps = ui.getBreakpoints();
      expect(bps).toEqual([2, 8, 10]);
    });
  });

  describe('updateBreakpointsList', () => {
    it('should show empty message when no breakpoints', () => {
      ui.updateBreakpointsList();
      expect(ui.breakpointsEl.innerHTML).toContain('无断点');
    });

    it('should list all breakpoints when set', () => {
      ui.toggleBreakpoint(3);
      ui.toggleBreakpoint(7);

      expect(ui.breakpointsEl.innerHTML).toContain('行 3');
      expect(ui.breakpointsEl.innerHTML).toContain('行 7');
    });
  });

  describe('highlightLine', () => {
    it('should clear existing decorations first', () => {
      ui.decorations = ['old-deco'];
      const clearSpy = vi.spyOn(ui, 'clearDecorations');

      ui.highlightLine(5);

      expect(clearSpy).toHaveBeenCalled();
    });

    it('should add debug line highlight decoration', () => {
      ui.highlightLine(10);

      expect(ui.editor.deltaDecorations).toHaveBeenCalledWith(
        [],
        [expect.objectContaining({
          options: expect.objectContaining({
            className: 'debug-line-highlight',
            glyphMarginClassName: 'debug-arrow-glyph'
          })
        })]
      );
    });

    it('should store new decoration IDs', () => {
      mocks.editor.deltaDecorations.mockReturnValue(['deco-new-1']);
      ui.highlightLine(10);
      expect(ui.decorations).toEqual(['deco-new-1']);
    });

    it('should reveal the line in editor viewport', () => {
      ui.highlightLine(15);
      expect(ui.editor.revealLineInCenterIfOutsideViewport).toHaveBeenCalledWith(15);
    });
  });

  describe('clearDecorations', () => {
    it('should remove all stored decorations from editor', () => {
      ui.decorations = ['deco-1', 'deco-2'];
      ui.clearDecorations();

      expect(ui.editor.deltaDecorations).toHaveBeenCalledWith(['deco-1', 'deco-2'], []);
      expect(ui.decorations).toEqual([]);
    });

    it('should do nothing when no decorations exist', () => {
      ui.clearDecorations();
      expect(ui.editor.deltaDecorations).not.toHaveBeenCalled();
    });
  });

  describe('updateVariables', () => {
    it('should show empty message when variables is null', () => {
      ui.updateVariables(null);
      expect(ui.variablesEl.innerHTML).toContain('无本地变量');
    });

    it('should show empty message when variables is empty object', () => {
      ui.updateVariables({});
      expect(ui.variablesEl.innerHTML).toContain('无本地变量');
    });

    it('should render variable name, type, and value', () => {
      ui.updateVariables({
        x: { type: 'int', value: '42' },
        name: { type: 'str', value: "'hello'" }
      });

      expect(ui.variablesEl.innerHTML).toContain('x');
      expect(ui.variablesEl.innerHTML).toContain('(int)');
      expect(ui.variablesEl.innerHTML).toContain('42');
      expect(ui.variablesEl.innerHTML).toContain('name');
      expect(ui.variablesEl.innerHTML).toContain("(str)");
      expect(ui.variablesEl.innerHTML).toContain("'hello'");
    });

    it('should filter out variables starting with double underscore', () => {
      ui.updateVariables({
        __hidden: { type: 'module', value: '<module>' },
        visible: { type: 'int', value: '1' }
      });

      expect(ui.variablesEl.innerHTML).not.toContain('__hidden');
      expect(ui.variablesEl.innerHTML).toContain('visible');
    });
  });

  describe('updateCallStack', () => {
    it('should show empty message when stack is null', () => {
      ui.updateCallStack(null);
      expect(ui.callStackEl.innerHTML).toContain('无调用堆栈');
    });

    it('should show empty message when stack is empty array', () => {
      ui.updateCallStack([]);
      expect(ui.callStackEl.innerHTML).toContain('无调用堆栈');
    });

    it('should render each stack frame with name and line', () => {
      ui.updateCallStack([
        { name: 'main', line: 10 },
        { name: 'fib', line: 3 }
      ]);

      expect(ui.callStackEl.innerHTML).toContain('main [行 10]');
      expect(ui.callStackEl.innerHTML).toContain('fib [行 3]');
    });
  });

  describe('setupEventListeners', () => {
    let debuggerInstance;

    beforeEach(() => {
      debuggerInstance = {
        run: vi.fn(),
        debug: vi.fn(),
        stop: vi.fn(),
        continue: vi.fn(),
        stepOver: vi.fn(),
        stepInto: vi.fn(),
        stepOut: vi.fn()
      };
      ui.setupEventListeners(debuggerInstance);
    });

    it('should wire run button to debugger.run with editor value', () => {
      mocks.editor.getValue.mockReturnValue('print("hi")');
      ui.runBtn.onclick();
      expect(debuggerInstance.run).toHaveBeenCalledWith('print("hi")');
    });

    it('should wire debug button to debugger.debug with editor value', () => {
      mocks.editor.getValue.mockReturnValue('x = 1');
      ui.debugBtn.onclick();
      expect(debuggerInstance.debug).toHaveBeenCalledWith('x = 1');
    });

    it('should wire stop button to debugger.stop', () => {
      ui.stopBtn.onclick();
      expect(debuggerInstance.stop).toHaveBeenCalled();
    });

    it('should wire continue button to debugger.continue', () => {
      mocks.dom.continueBtn.onclick();
      expect(debuggerInstance.continue).toHaveBeenCalled();
    });

    it('should wire step-over button to debugger.stepOver', () => {
      mocks.dom.stepOverBtn.onclick();
      expect(debuggerInstance.stepOver).toHaveBeenCalled();
    });

    it('should wire step-into button to debugger.stepInto', () => {
      mocks.dom.stepIntoBtn.onclick();
      expect(debuggerInstance.stepInto).toHaveBeenCalled();
    });

    it('should wire step-out button to debugger.stepOut', () => {
      mocks.dom.stepOutBtn.onclick();
      expect(debuggerInstance.stepOut).toHaveBeenCalled();
    });
  });

  describe('tab switching', () => {
    let debuggerInstance;

    beforeEach(() => {
      debuggerInstance = { run: vi.fn(), debug: vi.fn(), stop: vi.fn() };
      ui.setupEventListeners(debuggerInstance);
    });

    it('should activate clicked tab and deactivate others', () => {
      const errorTab = Array.from(ui.tabs).find(t => t.getAttribute('data-tab') === 'error');
      errorTab.onclick();

      expect(errorTab.classList.contains('active')).toBe(true);
      expect(ui.tabs[0].classList.contains('active')).toBe(false);
    });

    it('should show corresponding tab content and hide others', () => {
      const errorTab = Array.from(ui.tabs).find(t => t.getAttribute('data-tab') === 'error');
      errorTab.onclick();

      expect(ui.errorEl.classList.contains('hidden')).toBe(false);
      expect(ui.consoleEl.classList.contains('hidden')).toBe(true);
    });
  });

  describe('editor mouse down breakpoint toggle', () => {
    it('should toggle breakpoint when clicking gutter glyph margin', async () => {
      await ui.initEditor();
      const toggleSpy = vi.spyOn(ui, 'toggleBreakpoint');

      mocks.editor.simulateMouseDown(7, mocks.monacoMock.editor.MouseTargetType.GUTTER_GLYPH_MARGIN);

      expect(toggleSpy).toHaveBeenCalledWith(7);
    });

    it('should not toggle breakpoint when clicking other editor areas', async () => {
      await ui.initEditor();
      const toggleSpy = vi.spyOn(ui, 'toggleBreakpoint');

      mocks.editor.simulateMouseDown(7, 5);

      expect(toggleSpy).not.toHaveBeenCalled();
    });
  });
});
