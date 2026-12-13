/**
 * Declaração do objeto que o preload publica em `window`.
 *
 * Fica em `shared/` e como `.d.ts` de propósito: tanto o renderer quanto o
 * preload a enxergam, e o renderer não precisa importar nada do arquivo de
 * implementação do preload só para conhecer o tipo.
 */
import type { StudydexAPI } from './types';

declare global {
  interface Window {
    /**
     * Ponte para o processo principal, publicada pelo preload via
     * `contextBridge.exposeInMainWorld('studydex', ...)`.
     */
    studydex: StudydexAPI;
  }
}
