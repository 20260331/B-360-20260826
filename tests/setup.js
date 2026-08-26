import { vi } from 'vitest';

function createElement(tag, id = '') {
  const el = document.createElement(tag);
  if (id) el.id = id;
  return el;
}

export function setupDom() {
  document.body.innerHTML = '';

  const app = createElement('div', 'app');

  const status = createElement('div', 'status');
  const runBtn = createElement('button', 'run-btn');
  const debugBtn = createElement('button', 'debug-btn');
  const stopBtn = createElement('button', 'stop-btn');
  const continueBtn = createElement('button', 'continue-btn');
  const stepOverBtn = createElement('button', 'step-over-btn');
  const stepIntoBtn = createElement('button', 'step-into-btn');
  const stepOutBtn = createElement('button', 'step-out-btn');

  const debugControls = createElement('div');
  debugControls.className = 'debug-controls hidden';
  debugControls.appendChild(continueBtn);
  debugControls.appendChild(stepOverBtn);
  debugControls.appendChild(stepIntoBtn);
  debugControls.appendChild(stepOutBtn);
  debugControls.appendChild(stopBtn);

  const editor = createElement('div', 'editor');

  const variablesList = createElement('div', 'variables-list');
  const callStack = createElement('div', 'call-stack');
  const breakpointsList = createElement('div', 'breakpoints-list');

  const consoleTab = createElement('button');
  consoleTab.className = 'tab-btn active';
  consoleTab.setAttribute('data-tab', 'console');

  const errorTab = createElement('button');
  errorTab.className = 'tab-btn';
  errorTab.setAttribute('data-tab', 'error');

  const consoleOutput = createElement('div', 'console-output');
  const errorOutput = createElement('div', 'error-output');
  errorOutput.classList.add('hidden');

  const tabsContainer = createElement('div');
  tabsContainer.appendChild(consoleTab);
  tabsContainer.appendChild(errorTab);

  app.appendChild(status);
  app.appendChild(runBtn);
  app.appendChild(debugBtn);
  app.appendChild(debugControls);
  app.appendChild(editor);
  app.appendChild(variablesList);
  app.appendChild(callStack);
  app.appendChild(breakpointsList);
  app.appendChild(tabsContainer);
  app.appendChild(consoleOutput);
  app.appendChild(errorOutput);
  document.body.appendChild(app);

  const tabs = [consoleTab, errorTab];

  const origGetElementById = document.getElementById.bind(document);
  document.getElementById = vi.fn((id) => {
    const map = {
      'status': status,
      'console-output': consoleOutput,
      'error-output': errorOutput,
      'variables-list': variablesList,
      'call-stack': callStack,
      'breakpoints-list': breakpointsList,
      'run-btn': runBtn,
      'debug-btn': debugBtn,
      'stop-btn': stopBtn,
      'continue-btn': continueBtn,
      'step-over-btn': stepOverBtn,
      'step-into-btn': stepIntoBtn,
      'step-out-btn': stepOutBtn,
      'editor': editor
    };
    return map[id] || origGetElementById(id);
  });

  document.querySelector = vi.fn((selector) => {
    if (selector === '.debug-controls') {
      return debugControls;
    }
    return null;
  });

  document.querySelectorAll = vi.fn((selector) => {
    if (selector === '.tab-btn') {
      return tabs;
    }
    return [];
  });

  return {
    status,
    consoleOutput,
    errorOutput,
    variablesList,
    callStack,
    breakpointsList,
    runBtn,
    debugBtn,
    stopBtn,
    continueBtn,
    stepOverBtn,
    stepIntoBtn,
    stepOutBtn,
    debugControls,
    consoleTab,
    errorTab,
    editor,
    tabs
  };
}

export class MockMonacoEditor {
  constructor(initialCode = '') {
    this._value = initialCode;
    this._decorations = new Map();
    this._nextDecoId = 1;
    this._mouseDownCallbacks = [];
    this.getValue = vi.fn(() => this._value);
    this.setValue = vi.fn((v) => { this._value = v; });
    this.onMouseDown = vi.fn((cb) => {
      this._mouseDownCallbacks.push(cb);
      return { dispose: vi.fn() };
    });
    this.deltaDecorations = vi.fn((oldDecorations, newDecorations) => {
      if (oldDecorations) {
        oldDecorations.forEach(id => this._decorations.delete(id));
      }
      const newIds = [];
      if (newDecorations) {
        newDecorations.forEach(dec => {
          const id = `deco-${this._nextDecoId++}`;
          const line = dec.range.startLineNumber;
          this._decorations.set(id, {
            id,
            options: dec.options,
            range: { startLineNumber: line }
          });
          newIds.push(id);
        });
      }
      return newIds;
    });
    this.getModel = vi.fn(() => ({
      getLineDecorations: (lineNumber) => {
        return Array.from(this._decorations.values())
          .filter(d => d.range.startLineNumber === lineNumber);
      },
      getAllDecorations: () => Array.from(this._decorations.values())
    }));
    this.revealLineInCenterIfOutsideViewport = vi.fn();
  }

  simulateMouseDown(lineNumber, targetType) {
    this._mouseDownCallbacks.forEach(cb => {
      cb({
        target: {
          type: targetType,
          position: { lineNumber }
        }
      });
    });
  }
}

export function setupMonaco(editorInstance) {
  const mockRange = vi.fn(function(startLine, startCol, endLine, endCol) {
    this.startLineNumber = startLine;
    this.startColumn = startCol;
    this.endLineNumber = endLine;
    this.endColumn = endCol;
  });

  const monacoMock = {
    editor: {
      create: vi.fn(() => editorInstance),
      MouseTargetType: {
        GUTTER_GLYPH_MARGIN: 2
      }
    },
    Range: mockRange
  };

  vi.stubGlobal('monaco', monacoMock);

  const requireMock = vi.fn((deps, callback) => {
    if (callback) callback();
  });
  requireMock.config = vi.fn();
  vi.stubGlobal('__amdRequire__', requireMock);
  globalThis.__amdRequire__ = requireMock;

  return monacoMock;
}

export class MockWorker {
  constructor(url) {
    this.url = url;
    this.onmessage = null;
    this.onerror = null;
    this.postMessage = vi.fn();
    this.terminate = vi.fn();
    MockWorker.instances.push(this);
  }

  simulateMessage(data) {
    if (this.onmessage) {
      this.onmessage({ data });
    }
  }

  simulateError(message) {
    if (this.onerror) {
      this.onerror({ message });
    }
  }

  static reset() {
    MockWorker.instances = [];
  }
}
MockWorker.instances = [];

export function setupWorker() {
  MockWorker.reset();
  vi.stubGlobal('Worker', MockWorker);
  return MockWorker;
}

class MockSharedArrayBuffer extends ArrayBuffer {}

export function setupSharedArrayBuffer() {
  vi.stubGlobal('SharedArrayBuffer', MockSharedArrayBuffer);
}

beforeEach(() => {
  setupSharedArrayBuffer();
  const editor = new MockMonacoEditor([
    'def fib(n):',
    '    if n <= 1:',
    '        return n',
    '    return fib(n-1) + fib(n-2)',
    '',
    'for i in range(10):',
    '    print(f"fib({i}) = {fib(i)}")',
  ].join('\n'));
  const dom = setupDom();
  const monacoMock = setupMonaco(editor);
  const workerMock = setupWorker();

  globalThis.__testMocks = {
    dom,
    editor,
    monacoMock,
    workerMock
  };
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete globalThis.__amdRequire__;
  delete globalThis.__testMocks;
});
