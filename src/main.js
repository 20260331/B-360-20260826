import { UI } from './ui.js';
import { Debugger } from './debugger.js';

class App {
    constructor() {
        this.ui = new UI();
        this.debugger = new Debugger(this.ui);
        this.init();
    }

    async init() {
        // Check for SharedArrayBuffer support
        if (typeof SharedArrayBuffer === 'undefined') {
            this.ui.setStatus('环境不支持');
            this.ui.appendError('当前浏览器环境不支持 SharedArrayBuffer。请确保在安全上下文（HTTPS/localhost）中运行，并配置了正确的 COOP/COEP 响应头。');
            return;
        }

        // Initialize UI components
        await this.ui.initEditor();
        this.ui.setupEventListeners(this.debugger);

        // Load Pyodide
        try {
            await this.debugger.initPyodide();
            this.ui.setStatus('Pyodide 已就绪');
        } catch (error) {
            this.ui.setStatus('Pyodide 加载失败');
            this.ui.appendError(`加载 Pyodide 时出错: ${error.message}`);
        }
    }
}

// Start the application when DOM is loaded
window.addEventListener('DOMContentLoaded', () => {
    window.app = new App();
});
