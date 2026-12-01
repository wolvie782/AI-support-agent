import { cp } from 'node:fs/promises';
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

  /**
   * The knowledge base is markdown read from disk at runtime, so a JS bundler
   * leaves it behind. Copying it here rather than in the Dockerfile keeps
   * `npm run build` self-contained: a plain Node deploy, which never runs the
   * Dockerfile, would otherwise start cleanly with an empty corpus and refuse
   * every question while looking perfectly healthy.
   */
  async onSuccess() {
    await cp('src/modules/knowledge/data', 'dist/data', { recursive: true });
  },
});
