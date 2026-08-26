import { defineConfig } from 'vitest/config';

export default defineConfig({
    test: {
        // Use jsdom so DOM APIs (document, elements, classList) are available
        // to the UI layer without launching a real browser.
        environment: 'jsdom',
        globals: true,
        // Shared setup installs mocks for Monaco, Worker, Pyodide,
        // SharedArrayBuffer/Atomics and DOM helpers before each test file.
        setupFiles: ['./test/setup.js'],
        include: ['test/**/*.test.js'],
        coverage: {
            provider: 'v8',
            reportsDirectory: './coverage',
            reporter: ['text', 'html', 'lcov'],
            // Only the application logic under src/ is meaningful to measure.
            include: ['src/**/*.js'],
        },
    },
});
