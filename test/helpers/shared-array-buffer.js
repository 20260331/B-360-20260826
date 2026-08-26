import { vi } from 'vitest';

// A controllable stand-in for SharedArrayBuffer so tests never depend on the
// Node-native implementation (which some sandboxes disable). It extends
// ArrayBuffer so that `new Int32Array(buffer)` and the non-blocking Atomics
// operations (store/load/notify) work against real backing memory, while
// giving tests hooks to observe construction.
//
// Note: Atomics.wait requires a genuinely shared buffer and is mocked
// separately in the one test that exercises the blocking resume loop.
export class MockSharedArrayBuffer extends ArrayBuffer {
    constructor(length) {
        super(length);
        // Record every allocation so tests can assert buffer creation.
        MockSharedArrayBuffer.instances.push(this);
        MockSharedArrayBuffer.lastByteLength = length;
    }
}
MockSharedArrayBuffer.instances = [];
MockSharedArrayBuffer.lastByteLength = undefined;

export function resetSharedArrayBufferMock() {
    MockSharedArrayBuffer.instances = [];
    MockSharedArrayBuffer.lastByteLength = undefined;
}
