import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'],
  target: 'node26',
  platform: 'node',
  outDir: 'dist',
  clean: true,
  sourcemap: true,
  // Bundled so the shared workspace compiles in and dist/ runs without it.
  noExternal: ['@support/shared'],
});
