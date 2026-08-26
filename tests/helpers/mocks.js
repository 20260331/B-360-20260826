// 测试辅助：集中提供 Monaco / Worker / Pyodide / SharedArrayBuffer / DOM 的 Mock，
// 避免访问 CDN 或启动真实浏览器。

/** Mock SharedArrayBuffer：直接继承 ArrayBuffer，Int32Array 可正常操作 */
export class MockSharedArrayBuffer extends ArrayBuffer {}

/** Mock Atomics：在普通 TypedArray 上同步执行，避免 wait/notify 对非共享 buffer 的限制 */
export function createMockAtomics() {
    return {
        store: vi.fn((typedArray, index, value) => {
            typedArray[index] = value;
            return value;
        }),
        load: vi.fn((typedArray, index) => typedArray[index]),
        notify: vi.fn(() => 0),
        wait: vi.fn(() => 'ok'),
    };
}

/** Mock Worker：记录实例与 postMessage，可模拟 worker 回发消息/错误 */
export class MockWorker {
    static instances = [];

    constructor(url) {
        this.url = url;
        this.onmessage = null;
        this.onerror = null;
        this.postMessage = vi.fn();
        this.terminate = vi.fn();
        MockWorker.instances.push(this);
    }

    simulateMessage(data) {
        this.onmessage?.({ data });
    }

    simulateError(error) {
        this.onerror?.(error);
    }

    static reset() {
        MockWorker.instances = [];
    }
}

/** Mock Monaco 编辑器：内部维护装饰（decorations）状态，支持断点逻辑端到端断言 */
export function createMockEditor(initialValue = 'print("hello")') {
    let decorations = [];
    let nextId = 1;

    const editor = {
        value: initialValue,
        mouseDownHandler: null,
        getValue: vi.fn(() => editor.value),
        onMouseDown: vi.fn((handler) => {
            editor.mouseDownHandler = handler;
        }),
        deltaDecorations: vi.fn((oldIds, newDecorations) => {
            decorations = decorations.filter((d) => !oldIds.includes(d.id));
            const added = newDecorations.map((d) => ({
                id: `decoration-${nextId++}`,
                range: d.range,
                options: d.options,
            }));
            decorations = decorations.concat(added);
            return added.map((d) => d.id);
        }),
        getModel: vi.fn(() => ({
            getLineDecorations: (lineNumber) =>
                decorations.filter((d) => d.range.startLineNumber === lineNumber),
            getAllDecorations: () => [...decorations],
        })),
        revealLineInCenterIfOutsideViewport: vi.fn(),
    };
    return editor;
}

/** Mock Monaco 全局对象 */
export function createMockMonaco(editor) {
    return {
        editor: {
            create: vi.fn(() => editor),
            MouseTargetType: { GUTTER_GLYPH_MARGIN: 2 },
        },
        Range: class {
            constructor(startLineNumber, startColumn, endLineNumber, endColumn) {
                this.startLineNumber = startLineNumber;
                this.startColumn = startColumn;
                this.endLineNumber = endLineNumber;
                this.endColumn = endColumn;
            }
        },
    };
}

/** Mock AMD require：不加载真实 monaco，直接同步执行回调 */
export function createMockRequire() {
    const mockRequire = vi.fn((deps, callback) => {
        if (typeof callback === 'function') callback();
    });
    mockRequire.config = vi.fn();
    return mockRequire;
}

/** Mock Pyodide：模拟 loadPackage/runPython/runPythonAsync/setStdout/setStderr/globals */
export function createMockPyodide() {
    const pyDebugger = {
        set_breakpoints: vi.fn(),
    };
    return {
        pyDebugger,
        loadPackage: vi.fn(async () => {}),
        runPython: vi.fn(() => ({})),
        runPythonAsync: vi.fn(async () => ({})),
        setStdout: vi.fn(),
        setStderr: vi.fn(),
        globals: {
            get: vi.fn(() => pyDebugger),
            set: vi.fn(),
        },
    };
}

/** 搭建与 index.html 结构一致的 jsdom DOM */
export function setupDOM() {
    document.body.innerHTML = `
        <button id="run-btn">运行</button>
        <button id="debug-btn">调试</button>
        <div class="debug-controls hidden">
            <button id="continue-btn">继续</button>
            <button id="step-over-btn">跳过</button>
            <button id="step-into-btn">进入</button>
            <button id="step-out-btn">跳出</button>
            <button id="stop-btn">停止</button>
        </div>
        <div id="status"></div>
        <div id="editor"></div>
        <div id="variables-list"><div class="empty-msg">未在调试状态</div></div>
        <div id="call-stack"><div class="empty-msg">未在调试状态</div></div>
        <div id="breakpoints-list"><div class="empty-msg">无断点</div></div>
        <button class="tab-btn active" data-tab="console">控制台输出</button>
        <button class="tab-btn" data-tab="error">错误信息</button>
        <div id="console-output" class="output-area"></div>
        <div id="error-output" class="output-area hidden"></div>
    `;
}
