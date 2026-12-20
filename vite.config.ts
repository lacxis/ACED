import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import path from 'node:path';

export default defineConfig({
  plugins: [react()],
  resolve: { alias: { '@': path.resolve(__dirname, 'src') } },
  test: { exclude: ['rules/**', 'node_modules/**'] },
  build: { outDir: 'dist', sourcemap: true },
});
