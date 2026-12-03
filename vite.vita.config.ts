import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const atlasStub = fileURLToPath(new URL('./src/vita/stubs/atlasStub.ts', import.meta.url));
const audioStub = fileURLToPath(new URL('./src/vita/stubs/audioStub.ts', import.meta.url));

/**
 * Configuração Vite para gerar o bundle único `vita/assets/game.js` (ES2020 IIFE)
 * executado pelo QuickJS no PS Vita, removendo `src/gfx/atlas.ts` (e `src/gfx/art/*`)
 * e `src/audio/audio.ts` por alias.
 */
export default defineConfig({
  define: {
    'import.meta.env.DEV': 'false',
  },
  resolve: {
    alias: [
      { find: /(?:^|.*\/)gfx\/atlas$/, replacement: atlasStub },
      { find: /(?:^|.*\/)audio\/audio$/, replacement: audioStub },
    ],
  },
  build: {
    target: 'es2020',
    outDir: 'vita/assets',
    emptyOutDir: false,
    copyPublicDir: false,
    minify: true,
    lib: {
      entry: fileURLToPath(new URL('./src/vita/entry.ts', import.meta.url)),
      name: 'PardoKiddVita',
      formats: ['iife'],
      fileName: () => 'game.js',
    },
  },
});
