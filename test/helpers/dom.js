// Builds the minimal DOM structure the UI class queries in its constructor
// and methods. Mirrors the relevant ids/classes from index.html so the UI
// layer can run against jsdom without loading the real page.

export function buildDom() {
    document.body.innerHTML = `
        <div id="app">
            <header>
                <div class="controls">
                    <button id="run-btn"></button>
                    <button id="debug-btn"></button>
                    <div class="debug-controls hidden">
                        <button id="continue-btn"></button>
                        <button id="step-over-btn"></button>
                        <button id="step-into-btn"></button>
                        <button id="step-out-btn"></button>
                        <button id="stop-btn"></button>
                    </div>
                </div>
                <div id="status">初始状态</div>
            </header>
            <main>
                <div id="editor-container"><div id="editor"></div></div>
                <div id="sidebar">
                    <div id="variables-list" class="list-container">
                        <div class="empty-msg">未在调试状态</div>
                    </div>
                    <div id="call-stack" class="list-container">
                        <div class="empty-msg">未在调试状态</div>
                    </div>
                    <div id="breakpoints-list" class="list-container">
                        <div class="empty-msg">无断点</div>
                    </div>
                </div>
            </main>
            <footer>
                <div class="tabs">
                    <button class="tab-btn active" data-tab="console"></button>
                    <button class="tab-btn" data-tab="error"></button>
                </div>
                <div class="tab-content">
                    <div id="console-output" class="output-area"></div>
                    <div id="error-output" class="output-area hidden"></div>
                </div>
            </footer>
        </div>
    `;
}

export function clearDom() {
    document.body.innerHTML = '';
}
