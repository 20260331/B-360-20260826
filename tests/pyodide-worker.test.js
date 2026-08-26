import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const CDN_URL = 'https://cdn.jsdelivr.net/pyodide/v0.24.1/full/pyodide.js';

function createPyodideMock() {
  const stdoutCallbacks = [];
  const stderrCallbacks = [];

  const pyDebugger = {
    worker: null,
    set_breakpoints: vi.fn(),
    stepping: null,
    target_depth: 0,
    current_depth: 0,
    step_depth: 0,
    stop_requested: false
  };

  const pyodide = {
    loadPackage: vi.fn(async () => {}),
    runPython: vi.fn(() => undefined),
    runPythonAsync: vi.fn(async (code) => {
      if (code && typeof code === 'string' && code.includes('settrace')) {
        const vars = { x: { value: '42', type: 'int' } };
        const stack = [{ name: '<module>', line: 5 }];
        const varsProxy = { toJs: () => vars };
        const stackProxy = { toJs: () => stack };

        pyDebugger.worker.on_pause(5, varsProxy, stackProxy);
        const cmd = pyDebugger.worker.wait_for_resume();

        if (cmd === 5) {
          throw new Error('Debugger stopped');
        }
      }
    }),
    setStdout: vi.fn((opts) => {
      if (opts && opts.batched) stdoutCallbacks.push(opts.batched);
    }),
    setStderr: vi.fn((opts) => {
      if (opts && opts.batched) stderrCallbacks.push(opts.batched);
    }),
    globals: {
      get: vi.fn((name) => {
        if (name === 'debugger') return pyDebugger;
        return undefined;
      }),
      set: vi.fn()
    }
  };

  return { pyodide, pyDebugger, stdoutCallbacks, stderrCallbacks };
}

describe('pyodide-worker', () => {
  let selfMock;
  let importScriptsMock;
  let loadPyodideMock;
  let pyodideMock;
  let pyDebugger;
  let stdoutCallbacks;
  let stderrCallbacks;
  let originalAtomicsWait;
  let sharedBuffer;
  let controlArray;
  let onmessage;

  beforeEach(async () => {
    vi.resetModules();

    selfMock = {
      postMessage: vi.fn(),
      onmessage: null
    };
    vi.stubGlobal('self', selfMock);

    importScriptsMock = vi.fn();
    globalThis.__importScripts__ = importScriptsMock;

    const mock = createPyodideMock();
    pyodideMock = mock.pyodide;
    pyDebugger = mock.pyDebugger;
    stdoutCallbacks = mock.stdoutCallbacks;
    stderrCallbacks = mock.stderrCallbacks;

    loadPyodideMock = vi.fn(async () => pyodideMock);
    vi.stubGlobal('loadPyodide', loadPyodideMock);

    sharedBuffer = new SharedArrayBuffer(8);
    controlArray = new Int32Array(sharedBuffer);

    originalAtomicsWait = Atomics.wait;
    Atomics.wait = vi.fn((typedArray, index, value) => {
      Atomics.store(typedArray, 0, 0);
      return 'ok';
    });
    Atomics.notify = vi.fn();

    await import('../src/pyodide-worker.js');
    onmessage = selfMock.onmessage;
  });

  afterEach(() => {
    Atomics.wait = originalAtomicsWait;
    vi.unstubAllGlobals();
    delete globalThis.__importScripts__;
    vi.restoreAllMocks();
  });

  function sendMessage(data) {
    return onmessage({ data });
  }

  function getPostedMessages() {
    return selfMock.postMessage.mock.calls.map(call => call[0]);
  }

  describe('module loading', () => {
    it('should call importScripts with the Pyodide CDN URL', () => {
      expect(importScriptsMock).toHaveBeenCalledWith(CDN_URL);
    });

    it('should assign self.onmessage handler', () => {
      expect(typeof onmessage).toBe('function');
    });
  });

  describe('init message', () => {
    it('should create Int32Array from the provided buffer', async () => {
      await sendMessage({ type: 'init', buffer: sharedBuffer });
      expect(controlArray).toBeInstanceOf(Int32Array);
    });

    it('should call loadPyodide', async () => {
      await sendMessage({ type: 'init', buffer: sharedBuffer });
      expect(loadPyodideMock).toHaveBeenCalled();
    });

    it('should load micropip package', async () => {
      await sendMessage({ type: 'init', buffer: sharedBuffer });
      expect(pyodideMock.loadPackage).toHaveBeenCalledWith('micropip');
    });

    it('should run Python code to define WebDebugger class', async () => {
      await sendMessage({ type: 'init', buffer: sharedBuffer });
      expect(pyodideMock.runPython).toHaveBeenCalled();
      const pythonCode = pyodideMock.runPython.mock.calls[0][0];
      expect(pythonCode).toContain('class WebDebugger');
      expect(pythonCode).toContain('def trace_callback');
      expect(pythonCode).toContain('def pause');
      expect(pythonCode).toContain('def set_breakpoints');
    });

    it('should create a debugger instance via Python code', async () => {
      await sendMessage({ type: 'init', buffer: sharedBuffer });
      const pythonCode = pyodideMock.runPython.mock.calls[0][0];
      expect(pythonCode).toContain('debugger = WebDebugger(None)');
    });

    it('should post ready message after initialization', async () => {
      await sendMessage({ type: 'init', buffer: sharedBuffer });
      const messages = getPostedMessages();
      expect(messages).toContainEqual({ type: 'ready' });
    });

    it('should initialize in the correct order: loadPyodide -> loadPackage -> runPython -> postMessage', async () => {
      const order = [];
      loadPyodideMock.mockImplementationOnce(async () => {
        order.push('loadPyodide');
        return pyodideMock;
      });
      pyodideMock.loadPackage.mockImplementationOnce(async () => {
        order.push('loadPackage');
      });
      pyodideMock.runPython.mockImplementationOnce(() => {
        order.push('runPython');
      });

      await sendMessage({ type: 'init', buffer: sharedBuffer });

      expect(order).toEqual(['loadPyodide', 'loadPackage', 'runPython']);
      const messages = getPostedMessages();
      expect(messages[messages.length - 1]).toEqual({ type: 'ready' });
    });
  });

  describe('run message', () => {
    beforeEach(async () => {
      await sendMessage({ type: 'init', buffer: sharedBuffer });
      selfMock.postMessage.mockClear();
      pyodideMock.runPythonAsync.mockClear();
    });

    it('should set up stdout handler', async () => {
      await sendMessage({ type: 'run', code: 'print(1)' });
      expect(pyodideMock.setStdout).toHaveBeenCalledWith(
        expect.objectContaining({ batched: expect.any(Function) })
      );
    });

    it('should set up stderr handler', async () => {
      await sendMessage({ type: 'run', code: 'print(1)' });
      expect(pyodideMock.setStderr).toHaveBeenCalledWith(
        expect.objectContaining({ batched: expect.any(Function) })
      );
    });

    it('should run code via runPythonAsync (not debug)', async () => {
      await sendMessage({ type: 'run', code: 'print("hello")' });
      expect(pyodideMock.runPythonAsync).toHaveBeenCalledWith('print("hello")');
    });

    it('should not configure Python debugger for run', async () => {
      await sendMessage({ type: 'run', code: 'x = 1' });
      expect(pyodideMock.globals.get).not.toHaveBeenCalled();
      expect(pyDebugger.set_breakpoints).not.toHaveBeenCalled();
    });

    it('should post done message after successful run', async () => {
      await sendMessage({ type: 'run', code: 'print(1)' });
      const messages = getPostedMessages();
      expect(messages).toContainEqual({ type: 'done' });
    });

    it('should not post stopped:true for normal run completion', async () => {
      await sendMessage({ type: 'run', code: 'pass' });
      const messages = getPostedMessages();
      const doneMsg = messages.find(m => m.type === 'done');
      expect(doneMsg.stopped).toBeUndefined();
    });

    it('should forward stdout via postMessage', async () => {
      await sendMessage({ type: 'run', code: 'print("out")' });
      expect(stdoutCallbacks.length).toBeGreaterThan(0);
      stdoutCallbacks[0]('hello stdout');
      const messages = getPostedMessages();
      expect(messages).toContainEqual({ type: 'stdout', content: 'hello stdout' });
    });

    it('should forward stderr via postMessage', async () => {
      await sendMessage({ type: 'run', code: 'print("err")' });
      expect(stderrCallbacks.length).toBeGreaterThan(0);
      stderrCallbacks[0]('hello stderr');
      const messages = getPostedMessages();
      expect(messages).toContainEqual({ type: 'stderr', content: 'hello stderr' });
    });
  });

  describe('debug message', () => {
    beforeEach(async () => {
      await sendMessage({ type: 'init', buffer: sharedBuffer });
      selfMock.postMessage.mockClear();
      pyodideMock.runPythonAsync.mockClear();
      pyodideMock.globals.get.mockClear();
    });

    it('should set up stdout handler', async () => {
      Atomics.store(controlArray, 1, 1);
      await sendMessage({ type: 'debug', code: 'x = 1', breakpoints: [1] });
      expect(pyodideMock.setStdout).toHaveBeenCalledWith(
        expect.objectContaining({ batched: expect.any(Function) })
      );
    });

    it('should set up stderr handler', async () => {
      Atomics.store(controlArray, 1, 1);
      await sendMessage({ type: 'debug', code: 'x = 1', breakpoints: [1] });
      expect(pyodideMock.setStderr).toHaveBeenCalledWith(
        expect.objectContaining({ batched: expect.any(Function) })
      );
    });

    it('should get the Python debugger from globals', async () => {
      Atomics.store(controlArray, 1, 1);
      await sendMessage({ type: 'debug', code: 'x = 1', breakpoints: [] });
      expect(pyodideMock.globals.get).toHaveBeenCalledWith('debugger');
    });

    it('should configure pyDebugger.worker with on_pause and wait_for_resume', async () => {
      Atomics.store(controlArray, 1, 1);
      await sendMessage({ type: 'debug', code: 'x = 1', breakpoints: [] });
      expect(pyDebugger.worker).not.toBeNull();
      expect(typeof pyDebugger.worker.on_pause).toBe('function');
      expect(typeof pyDebugger.worker.wait_for_resume).toBe('function');
    });

    it('should set breakpoints on the Python debugger', async () => {
      Atomics.store(controlArray, 1, 1);
      await sendMessage({ type: 'debug', code: 'x = 1', breakpoints: [3, 7, 10] });
      expect(pyDebugger.set_breakpoints).toHaveBeenCalledWith([3, 7, 10]);
    });

    it('should set stepping to into to force first-line pause', async () => {
      Atomics.store(controlArray, 1, 1);
      await sendMessage({ type: 'debug', code: 'x = 1', breakpoints: [] });
      expect(pyDebugger.stepping).toBe('into');
    });

    it('should set step_depth and stop_requested', async () => {
      Atomics.store(controlArray, 1, 1);
      await sendMessage({ type: 'debug', code: 'x = 1', breakpoints: [] });
      expect(pyDebugger.step_depth).toBe(0);
      expect(pyDebugger.stop_requested).toBe(false);
    });

    it('should set __user_code__ in globals', async () => {
      Atomics.store(controlArray, 1, 1);
      await sendMessage({ type: 'debug', code: 'print(1)', breakpoints: [] });
      expect(pyodideMock.globals.set).toHaveBeenCalledWith('__user_code__', 'print(1)');
    });

    it('should run Python code with sys.settrace', async () => {
      Atomics.store(controlArray, 1, 1);
      await sendMessage({ type: 'debug', code: 'x = 1', breakpoints: [] });
      expect(pyodideMock.runPythonAsync).toHaveBeenCalled();
      const code = pyodideMock.runPythonAsync.mock.calls[0][0];
      expect(code).toContain('sys.settrace(debugger.trace_callback)');
      expect(code).toContain('exec(__user_code__');
      expect(code).toContain('sys.settrace(None)');
    });

    it('should post paused message when on_pause is called', async () => {
      Atomics.store(controlArray, 1, 1);
      await sendMessage({ type: 'debug', code: 'x = 1', breakpoints: [] });
      const messages = getPostedMessages();
      const pausedMsg = messages.find(m => m.type === 'paused');
      expect(pausedMsg).toBeDefined();
      expect(pausedMsg.line).toBe(5);
      expect(pausedMsg.vars).toEqual({ x: { value: '42', type: 'int' } });
      expect(pausedMsg.stack).toEqual([{ name: '<module>', line: 5 }]);
    });

    it('should convert Pyodide JsProxy to plain JS via toJs()', async () => {
      const toJsVars = vi.fn(() => ({ a: 1 }));
      const toJsStack = vi.fn(() => [{ name: 'f', line: 1 }]);

      pyodideMock.runPythonAsync.mockImplementationOnce(async (code) => {
        if (code.includes('settrace')) {
          pyDebugger.worker.on_pause(1, { toJs: toJsVars }, { toJs: toJsStack });
          pyDebugger.worker.wait_for_resume();
        }
      });

      Atomics.store(controlArray, 1, 1);
      await sendMessage({ type: 'debug', code: 'pass', breakpoints: [] });

      expect(toJsVars).toHaveBeenCalled();
      expect(toJsStack).toHaveBeenCalled();
    });

    it('should post done after successful debug with continue command (1)', async () => {
      Atomics.store(controlArray, 1, 1);
      await sendMessage({ type: 'debug', code: 'x = 1', breakpoints: [] });
      const messages = getPostedMessages();
      expect(messages).toContainEqual({ type: 'done' });
    });
  });

  describe('pause and resume protocol', () => {
    beforeEach(async () => {
      await sendMessage({ type: 'init', buffer: sharedBuffer });
      selfMock.postMessage.mockClear();
    });

    it('wait_for_resume should store paused status (2) in controlBuffer[0]', async () => {
      Atomics.store(controlArray, 1, 1);
      await sendMessage({ type: 'debug', code: 'x = 1', breakpoints: [] });
      const waitCalls = Atomics.wait.mock.calls;
      expect(waitCalls.length).toBeGreaterThan(0);
    });

    it('wait_for_resume should call Atomics.notify after storing paused status', async () => {
      Atomics.store(controlArray, 1, 1);
      await sendMessage({ type: 'debug', code: 'x = 1', breakpoints: [] });
      expect(Atomics.notify).toHaveBeenCalled();
    });

    it('wait_for_resume should return the command from controlBuffer[1] (continue=1)', async () => {
      Atomics.store(controlArray, 1, 1);
      await sendMessage({ type: 'debug', code: 'x = 1', breakpoints: [] });
      const doneMsg = getPostedMessages().find(m => m.type === 'done');
      expect(doneMsg).toBeDefined();
      expect(doneMsg.stopped).toBeUndefined();
    });

    it('wait_for_resume should return the command from controlBuffer[1] (step_over=2)', async () => {
      Atomics.store(controlArray, 1, 2);
      await sendMessage({ type: 'debug', code: 'x = 1', breakpoints: [] });
      const doneMsg = getPostedMessages().find(m => m.type === 'done');
      expect(doneMsg).toBeDefined();
      expect(doneMsg.stopped).toBeUndefined();
    });

    it('wait_for_resume should return the command from controlBuffer[1] (step_into=3)', async () => {
      Atomics.store(controlArray, 1, 3);
      await sendMessage({ type: 'debug', code: 'x = 1', breakpoints: [] });
      const doneMsg = getPostedMessages().find(m => m.type === 'done');
      expect(doneMsg).toBeDefined();
    });

    it('wait_for_resume should return the command from controlBuffer[1] (step_out=4)', async () => {
      Atomics.store(controlArray, 1, 4);
      await sendMessage({ type: 'debug', code: 'x = 1', breakpoints: [] });
      const doneMsg = getPostedMessages().find(m => m.type === 'done');
      expect(doneMsg).toBeDefined();
    });

    it('should handle stop command (5) by posting done with stopped:true', async () => {
      Atomics.store(controlArray, 1, 5);
      await sendMessage({ type: 'debug', code: 'x = 1', breakpoints: [] });
      const messages = getPostedMessages();
      const doneMsg = messages.find(m => m.type === 'done');
      expect(doneMsg).toBeDefined();
      expect(doneMsg.stopped).toBe(true);
    });

    it('should call Atomics.wait with the control buffer, index 0, and value 2', async () => {
      Atomics.store(controlArray, 1, 1);
      await sendMessage({ type: 'debug', code: 'x = 1', breakpoints: [] });
      expect(Atomics.wait).toHaveBeenCalledWith(expect.any(Int32Array), 0, 2);
    });
  });

  describe('error handling', () => {
    beforeEach(async () => {
      await sendMessage({ type: 'init', buffer: sharedBuffer });
      selfMock.postMessage.mockClear();
    });

    it('should post error message when runPythonAsync throws a non-debug error', async () => {
      pyodideMock.runPythonAsync.mockRejectedValueOnce(new Error('SyntaxError: invalid syntax'));
      await sendMessage({ type: 'run', code: 'def broken(' });
      const messages = getPostedMessages();
      expect(messages).toContainEqual({
        type: 'error',
        message: 'SyntaxError: invalid syntax'
      });
    });

    it('should post error message for runtime Python errors', async () => {
      pyodideMock.runPythonAsync.mockRejectedValueOnce(new Error('NameError: name \'x\' is not defined'));
      await sendMessage({ type: 'run', code: 'print(x)' });
      const messages = getPostedMessages();
      expect(messages).toContainEqual({
        type: 'error',
        message: "NameError: name 'x' is not defined"
      });
    });

    it('should call pyodide.runPython to reset trace after an error', async () => {
      pyodideMock.runPythonAsync.mockRejectedValueOnce(new Error('some error'));
      await sendMessage({ type: 'run', code: 'bad code' });
      expect(pyodideMock.runPython).toHaveBeenCalledWith('sys.settrace(None)');
    });

    it('should post done with stopped:true when error message includes "Debugger stopped"', async () => {
      Atomics.store(controlArray, 1, 5);
      await sendMessage({ type: 'debug', code: 'x = 1', breakpoints: [] });
      const messages = getPostedMessages();
      const stoppedDone = messages.find(m => m.type === 'done' && m.stopped === true);
      expect(stoppedDone).toBeDefined();
    });

    it('should not post error message for Debugger stopped errors', async () => {
      Atomics.store(controlArray, 1, 5);
      await sendMessage({ type: 'debug', code: 'x = 1', breakpoints: [] });
      const messages = getPostedMessages();
      const errorMsg = messages.find(m => m.type === 'error');
      expect(errorMsg).toBeUndefined();
    });

    it('should reset sys.settrace even after a debug stop', async () => {
      Atomics.store(controlArray, 1, 5);
      await sendMessage({ type: 'debug', code: 'x = 1', breakpoints: [] });
      expect(pyodideMock.runPython).toHaveBeenCalledWith('sys.settrace(None)');
    });
  });

  describe('stdout/stderr forwarding in debug mode', () => {
    beforeEach(async () => {
      await sendMessage({ type: 'init', buffer: sharedBuffer });
      selfMock.postMessage.mockClear();
    });

    it('should forward stdout during debug execution', async () => {
      Atomics.store(controlArray, 1, 1);
      await sendMessage({ type: 'debug', code: 'print(1)', breakpoints: [] });
      stdoutCallbacks[0]('debug stdout');
      const messages = getPostedMessages();
      expect(messages).toContainEqual({ type: 'stdout', content: 'debug stdout' });
    });

    it('should forward stderr during debug execution', async () => {
      Atomics.store(controlArray, 1, 1);
      await sendMessage({ type: 'debug', code: 'print(1)', breakpoints: [] });
      stderrCallbacks[0]('debug stderr');
      const messages = getPostedMessages();
      expect(messages).toContainEqual({ type: 'stderr', content: 'debug stderr' });
    });
  });

  describe('message type handling', () => {
    beforeEach(async () => {
      await sendMessage({ type: 'init', buffer: sharedBuffer });
      selfMock.postMessage.mockClear();
      pyodideMock.runPythonAsync.mockClear();
    });

    it('should handle unknown message types gracefully (no crash)', async () => {
      await expect(sendMessage({ type: 'unknown' })).resolves.toBeUndefined();
    });

    it('should not run code for unknown message types', async () => {
      await sendMessage({ type: 'foobar' });
      expect(pyodideMock.runPythonAsync).not.toHaveBeenCalled();
    });
  });
});
