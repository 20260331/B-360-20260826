# Pyodide Python 调试器

这是一个基于 Pyodide 的浏览器内 Python 调试环境。

## 功能特性

- **代码编辑**: 使用 Monaco Editor 提供语法高亮。
- **Python 执行**: 在 Web Worker 中异步运行 Python 代码。
- **断点设置**: 点击代码行号左侧边缘可设置/取消断点。
- **单步调试**: 支持 继续 (F8)、单步跳过 (F10)、单步进入 (F11)、单步跳出 (Shift+F11)。
- **变量查看**: 调试时实时查看本地变量及其值。
- **调用堆栈**: 查看当前的函数调用链路。
- **错误捕获**: 捕获并显示 Python 运行时错误和语法错误。

## 项目架构

- `index.html`: 主页面结构。
- `style.css`: 界面样式。
- `src/main.js`: 应用程序入口，初始化 UI 和调试器。
- `src/ui.js`: UI 逻辑，处理 Monaco Editor 和 DOM 更新。
- `src/debugger.js`: 调试器控制逻辑，与 Web Worker 通信。
- `src/pyodide-worker.js`: 运行 Pyodide 的 Web Worker，包含 Python 调试钩子。

## 运行要求

项目使用了 `SharedArrayBuffer` 来实现调试时的阻塞式暂停。通过引入 `coi-serviceworker.js`，项目现在可以作为**纯前端应用**运行，无需后端配置特定的响应头。

### 本地运行方法

由于 Service Worker 的安全限制，你仍然需要通过一个简单的静态文件服务器来运行（不能直接通过 `file://` 协议打开 HTML 文件）。

**使用 Node.js:**

```bash
npx serve .
```

**或者使用 Python:**

```bash
python -m http.server
```

然后访问 `http://localhost:3000` (serve) 或 `http://localhost:8000` (python)。首次加载时，`coi-serviceworker` 会注册并自动刷新页面以启用 `SharedArrayBuffer` 支持。

## 技术栈

- [Pyodide](https://pyodide.org/): Python 运行时。
- [Monaco Editor](https://microsoft.github.io/monaco-editor/): 代码编辑器。
- Web Workers & SharedArrayBuffer: 实现非阻塞 UI 的调试。
