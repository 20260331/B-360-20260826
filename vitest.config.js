import { defineConfig } from 'vitest/config';

const amdRequirePlugin = {
  name: 'amd-require-shim',
  transform(code, id) {
    if (id.includes('/src/ui.js')) {
      let transformed = code;
      transformed = transformed.replace(/\brequire\s*\./g, 'globalThis.__amdRequire__.');
      transformed = transformed.replace(/\brequire\s*\(/g, 'globalThis.__amdRequire__(');
      return transformed;
    }
    if (id.includes('/src/pyodide-worker.js')) {
      return code.replace(
        /\bimportScripts\s*\(/g,
        'globalThis.__importScripts__('
      );
    }
    return null;
  }
};

export default defineConfig({
  plugins: [amdRequirePlugin],
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./tests/setup.js'],
    include: ['tests/**/*.test.js'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'text-summary', 'lcov'],
      include: ['src/**/*.js'],
      exclude: ['src/main.js']
    }
  }
});
