import { defineConfig } from 'vitest/config';

// Real Worker (workerd) with real D1 and R2 behind it, driven over HTTP and in a phone-sized browser.
export default defineConfig({ root: '.', test: { include: ['tests/e2e/**/*.test.ts'], environment: 'node', testTimeout: 180_000, hookTimeout: 180_000, fileParallelism: false } });
