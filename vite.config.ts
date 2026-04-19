import { defineConfig } from 'vite';
import { resolve } from 'path';
import { copyFileSync, mkdirSync, existsSync } from 'fs';

export default defineConfig({
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src'),
      '@shared': resolve(__dirname, 'src/shared'),
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    rollupOptions: {
      input: {
        background: resolve(__dirname, 'src/background/index.ts'),
        popup: resolve(__dirname, 'src/popup/index.html'),
        options: resolve(__dirname, 'src/options/index.html'),
        changelog: resolve(__dirname, 'src/changelog/index.html'),
      },
      output: {
        entryFileNames: '[name].js',
        chunkFileNames: 'chunks/[name].js',
        assetFileNames: 'assets/[name][extname]',
      },
    },
  },
  plugins: [
    {
      name: 'copy-manifest',
      closeBundle() {
        const srcManifest = resolve(__dirname, 'public/manifest.json');
        const destManifest = resolve(__dirname, 'dist/manifest.json');
        if (existsSync(srcManifest)) {
          copyFileSync(srcManifest, destManifest);
        }

        const srcAssets = resolve(__dirname, 'public/assets');
        const destAssets = resolve(__dirname, 'dist/assets');
        if (existsSync(srcAssets) && !existsSync(destAssets)) {
          mkdirSync(destAssets, { recursive: true });
        }
      },
    },
  ],
  appType: 'mpa',
});
