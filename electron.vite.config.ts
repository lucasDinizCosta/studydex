import { resolve } from 'node:path';
import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import react from '@vitejs/plugin-react';

/**
 * Configuração de build do electron-vite: três bundles separados
 * (main, preload, renderer), cada um com seu alvo e suas regras.
 *
 * Pontos não óbvios:
 *
 * - `externalizeDepsPlugin()` mantém as dependências de runtime fora do bundle
 *   do processo principal. É o que permite ao `pdfjs-dist` carregar as fontes
 *   padrão do próprio pacote em disco (`standard_fonts/`); se ele fosse
 *   embutido no bundle, esses arquivos não seriam encontrados.
 *
 * - O worker de extração (`extract.worker.ts`) é declarado como entrada
 *   adicional do `main`. Sem isso o `electron-vite` não o emitiria, e o pool
 *   de workers não teria arquivo para carregar em produção.
 */
export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    resolve: {
      alias: { '@shared': resolve('src/shared') },
    },
    build: {
      rollupOptions: {
        input: {
          index: resolve('src/main/index.ts'),
          'scan/extract.worker': resolve('src/main/scan/extract.worker.ts'),
        },
        output: {
          // Nomes estáveis: o pool resolve o worker por caminho relativo
          // a partir do bundle do main, então o arquivo não pode ganhar hash.
          entryFileNames: '[name].js',
        },
      },
    },
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    resolve: {
      alias: { '@shared': resolve('src/shared') },
    },
  },
  renderer: {
    root: 'src/renderer',
    plugins: [react()],
    resolve: {
      alias: { '@shared': resolve('src/shared') },
    },
    build: {
      rollupOptions: {
        input: { index: resolve('src/renderer/index.html') },
      },
    },
  },
});
