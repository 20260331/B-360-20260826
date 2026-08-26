import { vi } from 'vitest';
import { createPyodideMock } from './pyodide.js';

// Loads src/pyodide-worker.js as a *classic* worker script, but through the
// real module pipeline so coverage is attributed to the source file.
//
// The worker is not an ES module in the browser: it calls importScripts() at
// the top level and relies on ambient globals `self`, `loadPyodide`, etc.
// Those names resolve to `globalThis.*` at runtime, so we install mocks on
// globalThis, then dynamically import the file (with the module cache reset so
// its top-level code re-runs each time). Nothing spawns a real Worker, opens a
// browser, or fetches Pyodide from the CDN — importScripts is a no-op mock.

export async function loadWorker(options = {}) {
    const self = {
        onmessage: null,
        postMessage: vi.fn(),
    };
    const importScripts = vi.fn();
    const pyodide = options.pyodide || createPyodideMock(options.pyodideOptions);
    const loadPyodide = vi.fn(async () => pyodide);

    globalThis.self = self;
    globalThis.importScripts = importScripts;
    globalThis.loadPyodide = loadPyodide;

    // Re-run the worker's top-level code on every load.
    vi.resetModules();
    await import('../../src/pyodide-worker.js');

    return {
        self,
        importScripts,
        loadPyodide,
        pyodide,
        // Dispatch a message into the worker's onmessage handler.
        send: (data) => self.onmessage({ data }),
    };
}
