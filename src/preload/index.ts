/**
 * Preload: expõe ao renderer uma API tipada e restrita.
 *
 * Roda com acesso ao Node, mas o que vai para a página é só o objeto
 * construído aqui, publicado via `contextBridge`. A página não recebe
 * `require` nem `ipcRenderer` — só estas funções. Se algo não está nesta
 * lista, o renderer não consegue fazer.
 */
import { contextBridge, ipcRenderer } from 'electron';
import type {
  Config,
  Facets,
  IndexProgress,
  SearchHit,
  Stats,
  StudydexAPI,
} from '@shared/types';
import { CHANNELS } from '../main/ipc';

const api: StudydexAPI = {
  search: (query, filters) =>
    ipcRenderer.invoke(CHANNELS.search, query, filters) as Promise<SearchHit[]>,

  openFile: (path) => ipcRenderer.invoke(CHANNELS.openFile, path) as Promise<void>,

  revealInFolder: (path) => ipcRenderer.invoke(CHANNELS.revealInFolder, path) as Promise<void>,

  reindex: () => ipcRenderer.invoke(CHANNELS.reindex) as Promise<void>,

  getConfig: () => ipcRenderer.invoke(CHANNELS.getConfig) as Promise<Config>,

  chooseRoot: () => ipcRenderer.invoke(CHANNELS.chooseRoot) as Promise<Config | null>,

  getFacets: () => ipcRenderer.invoke(CHANNELS.getFacets) as Promise<Facets>,

  getStats: () => ipcRenderer.invoke(CHANNELS.getStats) as Promise<Stats>,

  /**
   * Assina o progresso da indexação.
   *
   * Devolve a função de cancelamento em vez de só registrar: sem isso, um
   * `useEffect` do React acumularia listeners a cada remontagem do componente.
   */
  onProgress: (callback) => {
    const listener = (_event: unknown, progress: IndexProgress): void => callback(progress);
    ipcRenderer.on(CHANNELS.progress, listener);
    return () => ipcRenderer.removeListener(CHANNELS.progress, listener);
  },
};

// O nome 'studydex' aqui precisa casar com a declaração em
// `shared/global.d.ts`, que é o que dá tipo a `window.studydex` no renderer.
contextBridge.exposeInMainWorld('studydex', api);
