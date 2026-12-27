import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@aiostreams/core': path.resolve(
        import.meta.dirname,
        '../core/dist/index.js'
      ),
    },
  },
  test: {
    server: {
      deps: {
        // Load the built core package with Node's ESM loader. Vitest's
        // transformer reorders core's circular graph and breaks startup.
        external: [/packages\/core\/dist\//, /@aiostreams\/core/],
      },
    },
  },
});
