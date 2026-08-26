import { defineConfig } from 'vitest/config';

// src/ui.js uses the AMD loader as a free global (`require.config(...)` /
// `require([...], cb)`). Vitest injects a CJS `require` shim into every
// module scope which shadows globalThis, so in the test transform pipeline
// we rewrite bare `require` references in src/ back to globalThis.require
// (installed as the AMD mock by tests/setup.js). Production files on disk
// are not modified.
function amdRequireToGlobalPlugin() {
    return {
        name: 'amd-require-to-global',
        enforce: 'pre',
        transform(code, id) {
            if (id.replace(/\\/g, '/').includes('/src/') && /\brequire\b/.test(code)) {
                return {
                    code: code.replace(/\brequire\b/g, 'globalThis.require'),
                    map: null,
                };
            }
            return null;
        },
    };
}

export default defineConfig({
    plugins: [amdRequireToGlobalPlugin()],
    test: {
        environment: 'jsdom',
        setupFiles: ['./tests/setup.js'],
        include: ['tests/**/*.test.js'],
        coverage: {
            provider: 'v8',
            include: ['src/**/*.js'],
            reporter: ['text', 'html'],
        },
    },
});
