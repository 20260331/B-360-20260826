import { vi } from 'vitest';

// Minimal DOM scaffold mirroring the element ids/classes used by src/ui.js
export const DOM_HTML = `
    <div id="app">
        <header>
            <div class="controls">
                <button id="run-btn">运行</button>
                <button id="debug-btn">调试</button>
                <div class="debug-controls hidden">
                    <button id="continue-btn">继续</button>
                    <button id="step-over-btn">跳过</button>
                    <button id="step-into-btn">进入</button>
                    <button id="step-out-btn">跳出</button>
                    <button id="stop-btn">停止</button>
                </div>
            </div>
            <div id="status"></div>
        </header>
        <main>
            <div id="editor-container">
                <div id="editor"></div>
            </div>
            <div id="sidebar">
                <div id="variables-list" class="list-container"></div>
                <div id="call-stack" class="list-container"></div>
                <div id="breakpoints-list" class="list-container"></div>
            </div>
        </main>
        <footer>
            <div class="tabs">
                <button class="tab-btn active" data-tab="console">控制台输出</button>
                <button class="tab-btn" data-tab="error">错误信息</button>
            </div>
            <div class="tab-content">
                <div id="console-output" class="output-area"></div>
                <div id="error-output" class="output-area hidden"></div>
            </div>
        </footer>
    </div>
`;

export function buildDom(document) {
    document.body.innerHTML = DOM_HTML;
}

export class MockRange {
    constructor(startLineNumber, startColumn, endLineNumber, endColumn) {
        this.startLineNumber = startLineNumber;
        this.startColumn = startColumn;
        this.endLineNumber = endLineNumber;
        this.endColumn = endColumn;
    }
}

// Creates a fake Monaco editor instance with just enough surface for ui.js
export function createMockEditor() {
    let seq = 0;
    const decorations = [];
    const mouseDownHandlers = [];

    const editor = {
        _decorations: decorations,
        _el: null,
        _options: null,
        getValue: vi.fn(() => 'print("hello")'),
        onMouseDown: vi.fn((cb) => mouseDownHandlers.push(cb)),
        revealLineInCenterIfOutsideViewport: vi.fn(),
        deltaDecorations: vi.fn((oldDecorations, newDecorations) => {
            const oldIds = new Set(oldDecorations);
            for (let i = decorations.length - 1; i >= 0; i--) {
                if (oldIds.has(decorations[i].id)) decorations.splice(i, 1);
            }
            const added = newDecorations.map((d) => ({
                id: `deco-${++seq}`,
                range: d.range,
                options: d.options,
            }));
            decorations.push(...added);
            return added.map((d) => d.id);
        }),
        getModel: vi.fn(() => ({
            getLineDecorations: (lineNumber) =>
                decorations.filter((d) => d.range.startLineNumber === lineNumber),
            getAllDecorations: () => decorations.slice(),
        })),
        _triggerMouseDown(target) {
            mouseDownHandlers.forEach((cb) => cb({ target }));
        },
    };

    return editor;
}

export function createMonacoMock() {
    const editor = createMockEditor();
    const monaco = {
        Range: MockRange,
        editor: {
            MouseTargetType: { GUTTER_GLYPH_MARGIN: 'gutter-glyph-margin' },
            create: vi.fn((el, options) => {
                editor._el = el;
                editor._options = options;
                return editor;
            }),
        },
    };
    // Mimic the AMD loader: require.config(...) then require([deps], cb)
    const requireMock = (deps, cb) => {
        queueMicrotask(cb);
    };
    requireMock.config = vi.fn();
    return { monaco, require: requireMock, editor };
}

export function installMonacoMock(globalObj) {
    const mocks = createMonacoMock();
    globalObj.monaco = mocks.monaco;
    globalObj.require = mocks.require;
    return mocks;
}

// Fake Worker: records posted messages and lets tests drive incoming messages
export class MockWorker {
    static instances = [];

    constructor(url) {
        this.url = String(url);
        this.onmessage = null;
        this.onerror = null;
        this.posted = [];
        this.terminated = false;
        MockWorker.instances.push(this);
    }

    postMessage(message) {
        this.posted.push(message);
    }

    terminate() {
        this.terminated = true;
    }

    emit(data) {
        if (this.onmessage) this.onmessage({ data });
    }

    emitError(message) {
        if (this.onerror) this.onerror({ message });
    }
}

// Explicit SharedArrayBuffer mock: backed by a plain ArrayBuffer so tests
// never depend on the runtime's native SharedArrayBuffer (Node/jsdom).
export class MockSharedArrayBuffer extends ArrayBuffer {}

// Explicit Atomics mock. Real Atomics requires a SharedArrayBuffer-backed
// typed array and Atomics.wait blocks the thread; neither is desirable in
// tests, so operations are plain in-memory reads/writes that never block.
export function createMockAtomics() {
    return {
        store: vi.fn((view, index, value) => {
            view[index] = value;
            return value;
        }),
        load: vi.fn((view, index) => view[index]),
        exchange: vi.fn((view, index, value) => {
            const previous = view[index];
            view[index] = value;
            return previous;
        }),
        // notify never wakes anyone in tests
        notify: vi.fn(() => 0),
        // wait never blocks: mirrors real return values ('not-equal' when the
        // observed value differs, 'ok' otherwise)
        wait: vi.fn((view, index, value) =>
            view[index] === value ? 'ok' : 'not-equal'
        ),
    };
}

// Always install the explicit SAB + Atomics mocks into the given global.
// Returns a restore() function that puts back the originals.
export function installSharedArrayBufferMock(globalObj) {
    const originalBuffer = globalObj.SharedArrayBuffer;
    const originalAtomics = globalObj.Atomics;

    globalObj.SharedArrayBuffer = MockSharedArrayBuffer;
    globalObj.Atomics = createMockAtomics();

    return function restore() {
        if (originalBuffer === undefined) {
            delete globalObj.SharedArrayBuffer;
        } else {
            globalObj.SharedArrayBuffer = originalBuffer;
        }
        if (originalAtomics === undefined) {
            delete globalObj.Atomics;
        } else {
            globalObj.Atomics = originalAtomics;
        }
    };
}

// Fallback used when an environment has no SharedArrayBuffer at all: install
// the ArrayBuffer-based mock so `new Int32Array(new SharedArrayBuffer(n))`
// keeps working. Never overwrites an existing implementation.
export function ensureSharedArrayBuffer(globalObj) {
    if (typeof globalObj.SharedArrayBuffer === 'undefined') {
        globalObj.SharedArrayBuffer = MockSharedArrayBuffer;
    }
}
