import { describe, it, expect, beforeEach, vi } from 'vitest';
import { Debugger } from '../src/debugger.js';

function createMockUI() {
  return {
    appendConsole: vi.fn(),
    appendError: vi.fn(),
    highlightLine: vi.fn(),
    updateVariables: vi.fn(),
    updateCallStack: vi.fn(),
    setStatus: vi.fn(),
    clearOutput: vi.fn(),
    setDebugMode: vi.fn(),
    getBreakpoints: vi.fn(() => [])
  };
}

describe('Debugger', () => {
  let debuggerInstance;
  let mockUI;
  let mocks;

  beforeEach(() => {
    mocks = globalThis.__testMocks;
    mockUI = createMockUI();
    debuggerInstance = new Debugger(mockUI);
  });

  describe('constructor', () => {
    it('should store UI reference', () => {
      expect(debuggerInstance.ui).toBe(mockUI);
    });

    it('should initialize with worker as null', () => {
      expect(debuggerInstance.worker).toBeNull();
    });

    it('should initialize isReady to false', () => {
      expect(debuggerInstance.isReady).toBe(false);
    });

    it('should initialize isRunning to false', () => {
      expect(debuggerInstance.isRunning).toBe(false);
    });

    it('should initialize isDebugMode to false', () => {
      expect(debuggerInstance.isDebugMode).toBe(false);
    });

    it('should create a SharedArrayBuffer of 8 bytes', () => {
      expect(debuggerInstance.sharedBuffer).toBeInstanceOf(SharedArrayBuffer);
      expect(debuggerInstance.sharedBuffer.byteLength).toBe(8);
    });

    it('should create an Int32Array view on the shared buffer', () => {
      expect(debuggerInstance.controlArray).toBeInstanceOf(Int32Array);
      expect(debuggerInstance.controlArray.buffer).toBe(debuggerInstance.sharedBuffer);
    });
  });

  describe('initPyodide', () => {
    it('should create a Worker with the pyodide-worker URL', async () => {
      const initPromise = debuggerInstance.initPyodide();
      expect(globalThis.Worker.instances).toHaveLength(1);
      expect(debuggerInstance.worker).toBeInstanceOf(globalThis.Worker);
      debuggerInstance.worker.simulateMessage({ type: 'ready' });
      await initPromise;
    });

    it('should post init message with shared buffer to worker', async () => {
      const initPromise = debuggerInstance.initPyodide();
      const worker = debuggerInstance.worker;

      expect(worker.postMessage).toHaveBeenCalledWith({
        type: 'init',
        buffer: debuggerInstance.sharedBuffer
      });

      worker.simulateMessage({ type: 'ready' });
      await initPromise;
    });

    it('should resolve when worker sends ready message', async () => {
      const initPromise = debuggerInstance.initPyodide();
      debuggerInstance.worker.simulateMessage({ type: 'ready' });
      await expect(initPromise).resolves.toBeUndefined();
    });

    it('should set isReady to true when ready message received', async () => {
      const initPromise = debuggerInstance.initPyodide();
      debuggerInstance.worker.simulateMessage({ type: 'ready' });
      await initPromise;
      expect(debuggerInstance.isReady).toBe(true);
    });

    it('should reject when worker fires onerror', async () => {
      const initPromise = debuggerInstance.initPyodide();
      const worker = debuggerInstance.worker;

      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      worker.simulateError('Worker failed');

      await expect(initPromise).rejects.toEqual({ message: 'Worker failed' });
      expect(mockUI.appendError).toHaveBeenCalledWith(expect.stringContaining('Worker 错误'));
      consoleSpy.mockRestore();
    });
  });

  describe('worker message handling', () => {
    let worker;

    beforeEach(async () => {
      const initPromise = debuggerInstance.initPyodide();
      worker = debuggerInstance.worker;
      worker.simulateMessage({ type: 'ready' });
      await initPromise;
    });

    describe('stdout message', () => {
      it('should call ui.appendConsole with content', () => {
        worker.simulateMessage({ type: 'stdout', content: 'Hello World' });
        expect(mockUI.appendConsole).toHaveBeenCalledWith('Hello World');
      });

      it('should handle multiple stdout messages', () => {
        worker.simulateMessage({ type: 'stdout', content: 'Line 1' });
        worker.simulateMessage({ type: 'stdout', content: 'Line 2' });
        expect(mockUI.appendConsole).toHaveBeenCalledTimes(2);
        expect(mockUI.appendConsole).toHaveBeenNthCalledWith(1, 'Line 1');
        expect(mockUI.appendConsole).toHaveBeenNthCalledWith(2, 'Line 2');
      });
    });

    describe('stderr message', () => {
      it('should call ui.appendError with content', () => {
        worker.simulateMessage({ type: 'stderr', content: 'Warning message' });
        expect(mockUI.appendError).toHaveBeenCalledWith('Warning message');
      });
    });

    describe('paused message', () => {
      it('should highlight the paused line', () => {
        worker.simulateMessage({
          type: 'paused',
          line: 42,
          vars: { x: { type: 'int', value: '10' } },
          stack: [{ name: 'main', line: 42 }]
        });
        expect(mockUI.highlightLine).toHaveBeenCalledWith(42);
      });

      it('should update variables panel', () => {
        const vars = { x: { type: 'int', value: '10' } };
        worker.simulateMessage({
          type: 'paused',
          line: 1,
          vars,
          stack: []
        });
        expect(mockUI.updateVariables).toHaveBeenCalledWith(vars);
      });

      it('should update call stack panel', () => {
        const stack = [{ name: 'foo', line: 10 }, { name: 'bar', line: 20 }];
        worker.simulateMessage({
          type: 'paused',
          line: 10,
          vars: {},
          stack
        });
        expect(mockUI.updateCallStack).toHaveBeenCalledWith(stack);
      });

      it('should set status with paused line number', () => {
        worker.simulateMessage({
          type: 'paused',
          line: 15,
          vars: {},
          stack: []
        });
        expect(mockUI.setStatus).toHaveBeenCalledWith('已暂停在第 15 行');
      });
    });

    describe('done message', () => {
      it('should call finishExecution and reset running state', () => {
        debuggerInstance.isRunning = true;
        worker.simulateMessage({ type: 'done' });
        expect(debuggerInstance.isRunning).toBe(false);
      });

      it('should set status to 运行结束 when not stopped', () => {
        worker.simulateMessage({ type: 'done' });
        expect(mockUI.setStatus).toHaveBeenCalledWith('运行结束');
      });

      it('should set status to 调试已停止 when stopped is true', () => {
        worker.simulateMessage({ type: 'done', stopped: true });
        expect(mockUI.setStatus).toHaveBeenCalledWith('调试已停止');
      });

      it('should exit debug mode', () => {
        debuggerInstance.isDebugMode = true;
        worker.simulateMessage({ type: 'done' });
        expect(debuggerInstance.isDebugMode).toBe(false);
        expect(mockUI.setDebugMode).toHaveBeenCalledWith(false);
      });
    });

    describe('error message', () => {
      it('should call ui.appendError with the error message', () => {
        worker.simulateMessage({ type: 'error', message: 'SyntaxError: invalid syntax' });
        expect(mockUI.appendError).toHaveBeenCalledWith('SyntaxError: invalid syntax');
      });

      it('should finish execution after error', () => {
        debuggerInstance.isRunning = true;
        debuggerInstance.isDebugMode = true;
        worker.simulateMessage({ type: 'error', message: 'boom' });
        expect(debuggerInstance.isRunning).toBe(false);
        expect(debuggerInstance.isDebugMode).toBe(false);
        expect(mockUI.setDebugMode).toHaveBeenCalledWith(false);
      });

      it('should set status to 运行结束 on error', () => {
        worker.simulateMessage({ type: 'error', message: 'err' });
        expect(mockUI.setStatus).toHaveBeenCalledWith('运行结束');
      });
    });
  });

  describe('run', () => {
    beforeEach(async () => {
      const initPromise = debuggerInstance.initPyodide();
      debuggerInstance.worker.simulateMessage({ type: 'ready' });
      await initPromise;
    });

    it('should not run if not ready', () => {
      debuggerInstance.isReady = false;
      debuggerInstance.run('code');
      expect(debuggerInstance.isRunning).toBe(false);
    });

    it('should not run if already running', () => {
      debuggerInstance.isRunning = true;
      debuggerInstance.run('code');
      expect(mockUI.clearOutput).not.toHaveBeenCalled();
    });

    it('should start execution in non-debug mode when ready', () => {
      debuggerInstance.run('print("hi")');
      expect(debuggerInstance.isRunning).toBe(true);
      expect(debuggerInstance.isDebugMode).toBe(false);
    });

    it('should clear output and set status before running', () => {
      debuggerInstance.run('code');
      expect(mockUI.clearOutput).toHaveBeenCalled();
      expect(mockUI.setStatus).toHaveBeenCalledWith('正在运行...');
      expect(mockUI.setDebugMode).toHaveBeenCalledWith(false);
    });

    it('should post run message with code and breakpoints to worker', () => {
      mockUI.getBreakpoints.mockReturnValue([1, 5, 9]);
      debuggerInstance.run('my code');

      expect(debuggerInstance.worker.postMessage).toHaveBeenCalledWith({
        type: 'run',
        code: 'my code',
        breakpoints: [1, 5, 9]
      });
    });

    it('should reset shared control buffer', () => {
      Atomics.store(debuggerInstance.controlArray, 0, 99);
      Atomics.store(debuggerInstance.controlArray, 1, 99);

      debuggerInstance.run('code');

      expect(Atomics.load(debuggerInstance.controlArray, 0)).toBe(0);
      expect(Atomics.load(debuggerInstance.controlArray, 1)).toBe(0);
    });
  });

  describe('debug', () => {
    beforeEach(async () => {
      const initPromise = debuggerInstance.initPyodide();
      debuggerInstance.worker.simulateMessage({ type: 'ready' });
      await initPromise;
    });

    it('should not start if not ready', () => {
      debuggerInstance.isReady = false;
      debuggerInstance.debug('code');
      expect(debuggerInstance.isDebugMode).toBe(false);
    });

    it('should not start if already running', () => {
      debuggerInstance.isRunning = true;
      debuggerInstance.debug('code');
      expect(mockUI.clearOutput).not.toHaveBeenCalled();
    });

    it('should start execution in debug mode when ready', () => {
      debuggerInstance.debug('code');
      expect(debuggerInstance.isRunning).toBe(true);
      expect(debuggerInstance.isDebugMode).toBe(true);
    });

    it('should set debug status and enable debug UI', () => {
      debuggerInstance.debug('code');
      expect(mockUI.setStatus).toHaveBeenCalledWith('正在调试...');
      expect(mockUI.setDebugMode).toHaveBeenCalledWith(true);
    });

    it('should post debug message to worker with breakpoints', () => {
      mockUI.getBreakpoints.mockReturnValue([3, 7]);
      debuggerInstance.debug('debug code');

      expect(debuggerInstance.worker.postMessage).toHaveBeenCalledWith({
        type: 'debug',
        code: 'debug code',
        breakpoints: [3, 7]
      });
    });
  });

  describe('finishExecution', () => {
    it('should set isRunning to false', () => {
      debuggerInstance.isRunning = true;
      debuggerInstance.finishExecution();
      expect(debuggerInstance.isRunning).toBe(false);
    });

    it('should set isDebugMode to false', () => {
      debuggerInstance.isDebugMode = true;
      debuggerInstance.finishExecution();
      expect(debuggerInstance.isDebugMode).toBe(false);
    });

    it('should set status to 运行结束 by default', () => {
      debuggerInstance.finishExecution();
      expect(mockUI.setStatus).toHaveBeenCalledWith('运行结束');
    });

    it('should set status to 调试已停止 when stopped is true', () => {
      debuggerInstance.finishExecution(true);
      expect(mockUI.setStatus).toHaveBeenCalledWith('调试已停止');
    });

    it('should disable debug mode in UI', () => {
      debuggerInstance.finishExecution();
      expect(mockUI.setDebugMode).toHaveBeenCalledWith(false);
    });
  });

  describe('sendCommand', () => {
    beforeEach(() => {
      debuggerInstance.isDebugMode = true;
    });

    it('should not send command when not in debug mode', () => {
      debuggerInstance.isDebugMode = false;
      const storeSpy = vi.spyOn(Atomics, 'store');
      debuggerInstance.sendCommand(1);
      expect(storeSpy).not.toHaveBeenCalled();
    });

    it('should store command in controlArray[1]', () => {
      debuggerInstance.sendCommand(2);
      expect(Atomics.load(debuggerInstance.controlArray, 1)).toBe(2);
    });

    it('should set status to 0 (running) in controlArray[0]', () => {
      Atomics.store(debuggerInstance.controlArray, 0, 2);
      debuggerInstance.sendCommand(1);
      expect(Atomics.load(debuggerInstance.controlArray, 0)).toBe(0);
    });

    it('should call Atomics.notify on controlArray index 0', () => {
      const notifySpy = vi.spyOn(Atomics, 'notify');
      debuggerInstance.sendCommand(3);
      expect(notifySpy).toHaveBeenCalledWith(debuggerInstance.controlArray, 0);
    });
  });

  describe('debug control commands', () => {
    beforeEach(() => {
      debuggerInstance.isDebugMode = true;
    });

    it('continue should send command 1', () => {
      const sendSpy = vi.spyOn(debuggerInstance, 'sendCommand');
      debuggerInstance.continue();
      expect(sendSpy).toHaveBeenCalledWith(1);
    });

    it('stepOver should send command 2', () => {
      const sendSpy = vi.spyOn(debuggerInstance, 'sendCommand');
      debuggerInstance.stepOver();
      expect(sendSpy).toHaveBeenCalledWith(2);
    });

    it('stepInto should send command 3', () => {
      const sendSpy = vi.spyOn(debuggerInstance, 'sendCommand');
      debuggerInstance.stepInto();
      expect(sendSpy).toHaveBeenCalledWith(3);
    });

    it('stepOut should send command 4', () => {
      const sendSpy = vi.spyOn(debuggerInstance, 'sendCommand');
      debuggerInstance.stepOut();
      expect(sendSpy).toHaveBeenCalledWith(4);
    });

    it('should not send commands when not in debug mode', () => {
      debuggerInstance.isDebugMode = false;
      const storeSpy = vi.spyOn(Atomics, 'store');
      const notifySpy = vi.spyOn(Atomics, 'notify');
      debuggerInstance.continue();
      debuggerInstance.stepOver();
      debuggerInstance.stepInto();
      debuggerInstance.stepOut();
      expect(storeSpy).not.toHaveBeenCalled();
      expect(notifySpy).not.toHaveBeenCalled();
    });
  });

  describe('stop', () => {
    it('should send stop command (5) when in debug mode', () => {
      debuggerInstance.isDebugMode = true;
      const sendSpy = vi.spyOn(debuggerInstance, 'sendCommand');
      debuggerInstance.stop();
      expect(sendSpy).toHaveBeenCalledWith(5);
    });

    it('should terminate worker when not in debug mode (running)', async () => {
      const initPromise = debuggerInstance.initPyodide();
      debuggerInstance.worker.simulateMessage({ type: 'ready' });
      await initPromise;

      debuggerInstance.isDebugMode = false;
      debuggerInstance.isRunning = true;
      const worker = debuggerInstance.worker;

      debuggerInstance.stop();

      expect(worker.terminate).toHaveBeenCalled();
    });

    it('should reinitialize pyodide and finish execution after terminating run', async () => {
      const initPromise = debuggerInstance.initPyodide();
      debuggerInstance.worker.simulateMessage({ type: 'ready' });
      await initPromise;

      debuggerInstance.isDebugMode = false;
      debuggerInstance.isRunning = true;

      debuggerInstance.stop();

      const newWorker = globalThis.Worker.instances[globalThis.Worker.instances.length - 1];
      newWorker.simulateMessage({ type: 'ready' });

      await new Promise(resolve => setTimeout(resolve, 0));

      expect(mockUI.setStatus).toHaveBeenCalledWith('调试已停止');
    });
  });

  describe('startExecution', () => {
    beforeEach(async () => {
      const initPromise = debuggerInstance.initPyodide();
      debuggerInstance.worker.simulateMessage({ type: 'ready' });
      await initPromise;
    });

    it('should set isRunning and isDebugMode flags', () => {
      debuggerInstance.startExecution('code', true);
      expect(debuggerInstance.isRunning).toBe(true);
      expect(debuggerInstance.isDebugMode).toBe(true);
    });

    it('should use Atomics.store to reset control buffer', () => {
      const storeSpy = vi.spyOn(Atomics, 'store');
      debuggerInstance.startExecution('code', false);
      expect(storeSpy).toHaveBeenCalledWith(debuggerInstance.controlArray, 0, 0);
      expect(storeSpy).toHaveBeenCalledWith(debuggerInstance.controlArray, 1, 0);
    });
  });
});
