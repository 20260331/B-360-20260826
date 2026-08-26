import { beforeEach } from 'vitest';
import {
    buildDom,
    installMonacoMock,
    MockWorker,
    installSharedArrayBufferMock,
} from './helpers/mocks.js';

beforeEach(() => {
    // Fresh DOM for every test (jsdom provides the document/window)
    buildDom(document);

    // Mock Monaco AMD loader + editor (no real monaco, no CDN)
    installMonacoMock(globalThis);

    // Mock Worker so no real Web Worker / pyodide-worker is spawned
    MockWorker.instances.length = 0;
    globalThis.Worker = MockWorker;

    // Always explicitly mock SharedArrayBuffer + Atomics: tests must not
    // depend on the runtime's native SharedArrayBuffer (Node/jsdom), and
    // Atomics.wait must never block the test thread.
    installSharedArrayBufferMock(globalThis);

    // main.js leaks window.app between runs
    delete window.app;
});
