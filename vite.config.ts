import { defineConfig, type Plugin } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

/** 雲端版會公開，絕不能把 private/ 裡自己家的資料包進去 */
const noPrivate: Plugin = {
  name: 'no-private', enforce: 'pre',
  transform(code, id) { if (id.includes('/private/')) throw new Error('雲端版不能包含 private/'); return id.endsWith('/src/core/demo.ts') ? code.replace(/import\.meta\.glob<Private>\([^)]*\)/, '({} as Record<string, Private>)') : undefined; },
};

// 預設輸出單一 HTML：可直接用瀏覽器開，也可發布成 claude.ai artifact。--mode saas 輸出給 Worker 用的雲端版。
export default defineConfig(({ mode }) => mode === 'saas'
  ? { plugins: [noPrivate], build: { target: 'es2022', outDir: 'dist-saas', chunkSizeWarningLimit: 4000 } }
  : { plugins: [viteSingleFile()], build: { target: 'es2022', assetsInlineLimit: 100_000_000, chunkSizeWarningLimit: 4000 } });
