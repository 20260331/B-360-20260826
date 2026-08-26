export class UI {
    constructor() {
        this.editor = null;
        this.statusEl = document.getElementById('status');
        this.consoleEl = document.getElementById('console-output');
        this.errorEl = document.getElementById('error-output');
        this.variablesEl = document.getElementById('variables-list');
        this.callStackEl = document.getElementById('call-stack');
        this.breakpointsEl = document.getElementById('breakpoints-list');
        
        this.runBtn = document.getElementById('run-btn');
        this.debugBtn = document.getElementById('debug-btn');
        this.stopBtn = document.getElementById('stop-btn');
        this.debugControls = document.querySelector('.debug-controls');
        
        this.tabs = document.querySelectorAll('.tab-btn');
        this.tabContents = {
            'console': this.consoleEl,
            'error': this.errorEl
        };

        this.decorations = []; // For highlighting current line in debug
    }

    async initEditor() {
        return new Promise((resolve) => {
            // 通过 globalThis 访问 Monaco loader 注入的 AMD require，便于测试替换
            const amdRequire = globalThis.require;
            amdRequire.config({
                paths: { vs: 'node_modules/monaco-editor/min/vs' }
            });

            amdRequire(['vs/editor/editor.main'], () => {
                this.editor = monaco.editor.create(document.getElementById('editor'), {
                    value: [
                        'def fib(n):',
                        '    if n <= 1:',
                        '        return n',
                        '    return fib(n-1) + fib(n-2)',
                        '',
                        'for i in range(10):',
                        '    print(f"fib({i}) = {fib(i)}")',
                    ].join('\n'),
                    language: 'python',
                    theme: 'vs-dark',
                    automaticLayout: true,
                    fontSize: 14,
                    glyphMargin: true, // For breakpoints
                });

                // Handle breakpoints
                this.editor.onMouseDown((e) => {
                    if (e.target.type === monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN) {
                        const lineNumber = e.target.position.lineNumber;
                        this.toggleBreakpoint(lineNumber);
                    }
                });

                resolve();
            });
        });
    }

    setupEventListeners(debuggerInstance) {
        this.runBtn.onclick = () => debuggerInstance.run(this.editor.getValue());
        this.debugBtn.onclick = () => debuggerInstance.debug(this.editor.getValue());
        this.stopBtn.onclick = () => debuggerInstance.stop();

        document.getElementById('continue-btn').onclick = () => debuggerInstance.continue();
        document.getElementById('step-over-btn').onclick = () => debuggerInstance.stepOver();
        document.getElementById('step-into-btn').onclick = () => debuggerInstance.stepInto();
        document.getElementById('step-out-btn').onclick = () => debuggerInstance.stepOut();

        // Tab switching
        this.tabs.forEach(tab => {
            tab.onclick = () => {
                this.tabs.forEach(t => t.classList.remove('active'));
                tab.classList.add('active');
                const target = tab.getAttribute('data-tab');
                Object.entries(this.tabContents).forEach(([id, el]) => {
                    el.classList.toggle('hidden', id !== target);
                });
            };
        });
    }

    setStatus(text) {
        this.statusEl.textContent = text;
    }

    appendConsole(text) {
        this.consoleEl.textContent += text + '\n';
        this.consoleEl.scrollTop = this.consoleEl.scrollHeight;
    }

    appendError(text) {
        this.errorEl.textContent += text + '\n';
        this.errorEl.scrollTop = this.errorEl.scrollHeight;
        // Auto switch to error tab if there's an error
        const errorTab = Array.from(this.tabs).find(t => t.getAttribute('data-tab') === 'error');
        if (errorTab) errorTab.click();
    }

    clearOutput() {
        this.consoleEl.textContent = '';
        this.errorEl.textContent = '';
    }

    setDebugMode(active) {
        this.debugControls.classList.toggle('hidden', !active);
        this.runBtn.disabled = active;
        this.debugBtn.disabled = active;
        if (!active) {
            this.clearDecorations();
            this.variablesEl.innerHTML = '<div class="empty-msg">未在调试状态</div>';
            this.callStackEl.innerHTML = '<div class="empty-msg">未在调试状态</div>';
        }
    }

    toggleBreakpoint(lineNumber) {
        const model = this.editor.getModel();
        const decorations = model.getLineDecorations(lineNumber);
        const existing = decorations.find(d => d.options.glyphMarginClassName === 'breakpoint-glyph');

        if (existing) {
            this.editor.deltaDecorations([existing.id], []);
        } else {
            this.editor.deltaDecorations([], [
                {
                    range: new monaco.Range(lineNumber, 1, lineNumber, 1),
                    options: {
                        isWholeLine: true,
                        glyphMarginClassName: 'breakpoint-glyph'
                    }
                }
            ]);
        }
        this.updateBreakpointsList();
    }

    getBreakpoints() {
        const model = this.editor.getModel();
        const decorations = model.getAllDecorations();
        return decorations
            .filter(d => d.options.glyphMarginClassName === 'breakpoint-glyph')
            .map(d => d.range.startLineNumber)
            .sort((a, b) => a - b);
    }

    updateBreakpointsList() {
        const bps = this.getBreakpoints();
        if (bps.length === 0) {
            this.breakpointsEl.innerHTML = '<div class="empty-msg">无断点</div>';
        } else {
            this.breakpointsEl.innerHTML = bps.map(ln => `
                <div class="breakpoint-item">行 ${ln}</div>
            `).join('');
        }
    }

    highlightLine(lineNumber) {
        this.clearDecorations();
        this.decorations = this.editor.deltaDecorations([], [
            {
                range: new monaco.Range(lineNumber, 1, lineNumber, 1),
                options: {
                    isWholeLine: true,
                    className: 'debug-line-highlight',
                    glyphMarginClassName: 'debug-arrow-glyph'
                }
            }
        ]);
        this.editor.revealLineInCenterIfOutsideViewport(lineNumber);
    }

    clearDecorations() {
        if (this.decorations.length > 0) {
            this.editor.deltaDecorations(this.decorations, []);
            this.decorations = [];
        }
    }

    updateVariables(variables) {
        if (!variables || Object.keys(variables).length === 0) {
            this.variablesEl.innerHTML = '<div class="empty-msg">无本地变量</div>';
            return;
        }

        this.variablesEl.innerHTML = Object.entries(variables)
            .filter(([name]) => !name.startsWith('__'))
            .map(([name, info]) => `
                <div class="var-item">
                    <span class="var-name">${name}</span>
                    <span class="var-type">(${info.type})</span>
                    <span class="var-value">${info.value}</span>
                </div>
            `).join('');
    }

    updateCallStack(stack) {
        if (!stack || stack.length === 0) {
            this.callStackEl.innerHTML = '<div class="empty-msg">无调用堆栈</div>';
            return;
        }

        this.callStackEl.innerHTML = stack.map(frame => `
            <div class="stack-frame">${frame.name} [行 ${frame.line}]</div>
        `).join('');
    }
}
