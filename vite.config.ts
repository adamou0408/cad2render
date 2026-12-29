import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// 輸出單一 HTML：可直接用瀏覽器開，也可發布成 claude.ai artifact。
export default defineConfig({
  plugins: [viteSingleFile()],
  build: { target: 'es2022', assetsInlineLimit: 100_000_000, chunkSizeWarningLimit: 4000 },
});
