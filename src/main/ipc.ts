/**
 * Handlers de IPC: a única porta entre o renderer e o sistema de arquivos.
 *
 * O renderer roda sem `nodeIntegration`, então não tem acesso a `fs` nem a
 * `shell`. Tudo que toca o disco passa por aqui, e o preload expõe só estas
 * funções. É o que impede a página de fazer qualquer coisa fora do contrato.
 */
import { BrowserWindow, dialog, ipcMain, shell } from 'electron';
import { stat } from 'node:fs/promises';
import type { Config, Filters, IndexProgress } from '@shared/types';
import { readConfig, writeConfig } from './config';
import { Cache } from './scan/cache';
import { Indexer } from './scan/indexer';
import { SearchEngine } from './search';

/** Nomes dos canais de IPC, num só lugar para não divergirem do preload. */
export const CHANNELS = {
  search: 'studydex:search',
  openFile: 'studydex:openFile',
  revealInFolder: 'studydex:revealInFolder',
  reindex: 'studydex:reindex',
  getConfig: 'studydex:getConfig',
  chooseRoot: 'studydex:chooseRoot',
  getFacets: 'studydex:getFacets',
  getStats: 'studydex:getStats',
  progress: 'studydex:progress',
} as const;

/** Estado do processo principal, montado uma vez no start do app. */
export interface Services {
  cache: Cache;
  indexer: Indexer;
  engine: SearchEngine;
}

/**
 * Executa uma indexação e reconstrói o índice de busca.
 *
 * O progresso é transmitido a todas as janelas abertas. Exportada porque é
 * chamada tanto na inicialização quanto pelo botão "Reindexar".
 *
 * @param services Cache, indexador e motor de busca.
 */
export async function runIndexing(services: Services): Promise<void> {
  const config = await readConfig();

  const emit = (progress: IndexProgress): void => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) window.webContents.send(CHANNELS.progress, progress);
    }
  };

  try {
    const result = await services.indexer.index(config.root, config.ignore, emit);
    await services.engine.rebuild(result.materials, (id) => services.cache.readText(id));

    console.log(
      `[indexacao] ${result.materials.length} materiais ` +
        `(${result.extracted} extraidos, ${result.fromCache} do cache, ${result.removed} removidos)`,
    );
    for (const failure of result.failures) {
      console.warn(`[indexacao] falhou: ${failure.path} -> ${failure.error}`);
    }

    emit({ phase: 'done', done: result.materials.length, total: result.materials.length });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error('[indexacao] erro fatal:', message);
    emit({ phase: 'error', done: 0, total: 0, message });
  }
}

/**
 * Registra todos os handlers de IPC.
 *
 * @param services Cache, indexador e motor de busca já construídos.
 */
export function registerIpc(services: Services): void {
  ipcMain.handle(CHANNELS.search, (_event, query: string, filters?: Filters) =>
    services.engine.search(query ?? '', filters ?? {}),
  );

  ipcMain.handle(CHANNELS.getFacets, () => services.engine.facets());
  ipcMain.handle(CHANNELS.getStats, () => services.engine.stats());
  ipcMain.handle(CHANNELS.getConfig, () => readConfig());

  /**
   * Abre o PDF no leitor padrão do sistema.
   *
   * Confere que o arquivo existe antes de chamar o shell, para poder devolver
   * um erro claro em vez de uma falha silenciosa — o caso comum é o PDF ter
   * sido movido ou renomeado depois da indexação.
   */
  ipcMain.handle(CHANNELS.openFile, async (_event, path: string) => {
    try {
      await stat(path);
    } catch {
      throw new Error(`Arquivo não encontrado: ${path}`);
    }
    const error = await shell.openPath(path);
    if (error) throw new Error(error);
  });

  /** Abre o explorador de arquivos com o item já selecionado. */
  ipcMain.handle(CHANNELS.revealInFolder, (_event, path: string) => {
    shell.showItemInFolder(path);
  });

  /**
   * Reindexação completa: descarta o cache e reextrai tudo.
   *
   * Útil quando uma regra de extração muda, ou quando o usuário desconfia que
   * o índice está desatualizado.
   */
  ipcMain.handle(CHANNELS.reindex, async () => {
    await services.cache.clear();
    await runIndexing(services);
  });

  /**
   * Abre o diálogo de seleção de pasta e, se confirmado, troca a raiz.
   *
   * Reindexa em seguida porque o acervo passou a ser outro. O cache não é
   * apagado: materiais da raiz antiga são podados por não aparecerem mais na
   * varredura, e se o usuário voltar à raiz anterior, o cache ainda serve.
   *
   * @returns A nova configuração, ou `null` se o usuário cancelou.
   */
  ipcMain.handle(CHANNELS.chooseRoot, async (): Promise<Config | null> => {
    const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
    const result = await dialog.showOpenDialog(window!, {
      title: 'Escolher a pasta com os materiais',
      properties: ['openDirectory'],
    });
    const chosen = result.filePaths[0];
    if (result.canceled || !chosen) return null;

    const current = await readConfig();
    const updated: Config = { ...current, root: chosen };
    await writeConfig(updated);
    await runIndexing(services);
    return updated;
  });
}
