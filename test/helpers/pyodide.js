// A minimal Pyodide mock. It models only what pyodide-worker.js uses:
// loadPyodide(), loadPackage(), runPython(), runPythonAsync(),
// setStdout/setStderr, and a globals map. No CDN download, no WASM, no
// Python interpreter — every call is recorded so tests can assert behavior.

export function createPyodideMock(options = {}) {
    const globalsStore = new Map();
    if (options.globals) {
        for (const [k, v] of Object.entries(options.globals)) {
            globalsStore.set(k, v);
        }
    }

    const pyodide = {
        _ranPython: [],
        _ranPythonAsync: [],
        _loadedPackages: [],
        _stdout: null,
        _stderr: null,

        loadPackage: vi.fn(async (name) => {
            pyodide._loadedPackages.push(name);
        }),

        runPython: vi.fn((code) => {
            pyodide._ranPython.push(code);
        }),

        runPythonAsync: vi.fn(async (code) => {
            pyodide._ranPythonAsync.push(code);
            if (options.onRunPythonAsync) {
                return options.onRunPythonAsync(code);
            }
        }),

        setStdout: vi.fn((cfg) => {
            pyodide._stdout = cfg;
        }),
        setStderr: vi.fn((cfg) => {
            pyodide._stderr = cfg;
        }),

        globals: {
            get: (key) => globalsStore.get(key),
            set: (key, value) => globalsStore.set(key, value),
            _store: globalsStore,
        },
    };

    return pyodide;
}

// A stand-in for a Python object returned to JS that supports `.toJs()`,
// matching how the worker converts vars/stack before posting them.
export function pyProxy(jsValue) {
    return {
        toJs() {
            return jsValue;
        },
    };
}
