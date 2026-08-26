import { vi, beforeEach, afterEach } from 'vitest';
import {
    MockSharedArrayBuffer,
    resetSharedArrayBufferMock,
} from './helpers/shared-array-buffer.js';

// ---------------------------------------------------------------------------
// Worker mock
// ---------------------------------------------------------------------------
// jsdom does not implement Web Workers. This mock records posted messages and
// lets tests drive the worker->main direction via _emit()/_emitError(). No
// real worker thread, script, or CDN fetch is ever involved.
class MockWorker {
    constructor(url) {
        this.url = url;
        this.onmessage = null;
        this.onerror = null;
        this.postedMessages = [];
        this.terminated = false;
        MockWorker.instances.push(this);
    }

    postMessage(msg) {
        this.postedMessages.push(msg);
    }

    terminate() {
        this.terminated = true;
    }

    // Test helpers -----------------------------------------------------------
    _emit(data) {
        if (this.onmessage) this.onmessage({ data });
    }

    _emitError(errData) {
        if (this.onerror) this.onerror(errData);
    }
}
MockWorker.instances = [];

// ---------------------------------------------------------------------------
// Global install / teardown
// ---------------------------------------------------------------------------
const nativeSharedArrayBuffer = globalThis.SharedArrayBuffer;

beforeEach(() => {
    MockWorker.instances = [];
    globalThis.Worker = MockWorker;

    // Install a controllable SharedArrayBuffer mock so tests never rely on the
    // Node-native implementation. It extends ArrayBuffer, so Int32Array views
    // and the non-blocking Atomics ops still operate on real backing memory.
    resetSharedArrayBufferMock();
    globalThis.SharedArrayBuffer = MockSharedArrayBuffer;

    // Spy on Atomics so tests can assert store/notify calls. store keeps its
    // real behavior (writes to the buffer); notify is stubbed since there is no
    // real waiter to wake.
    vi.spyOn(Atomics, 'store');
    vi.spyOn(Atomics, 'notify').mockImplementation(() => 0);
});

afterEach(() => {
    vi.restoreAllMocks();
    // Restore the native SharedArrayBuffer (or remove it if Node lacked one).
    if (nativeSharedArrayBuffer === undefined) {
        delete globalThis.SharedArrayBuffer;
    } else {
        globalThis.SharedArrayBuffer = nativeSharedArrayBuffer;
    }
    delete globalThis.monaco;
    delete globalThis.require;
});

export { MockWorker };
