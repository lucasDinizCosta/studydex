/**
 * Processo principal: cria a janela, monta os serviços e dispara a indexação.
 */
import { app, BrowserWindow, shell } from 'electron';
import { join } from 'node:path';
import { Cache } from './scan/cache';
import { Indexer } from './scan/indexer';
import { SearchEngine } from './search';
import { runIndexing, registerIpc, type Services } from './ipc';

/**
 * Impede que uma falha de escrita em stdout/stderr derrube o app.
 *
 * Quando o app é lançado de um terminal cuja saída é canalizada (por exemplo
 * `app.exe | head`), o cano pode fechar antes de o app terminar. A próxima
 * escrita dispara `EPIPE`, e sem este guarda o Electron mostra a caixa
 * "A JavaScript error occurred in the main process" e encerra — um erro de
 * log não deve ter esse poder.
 */
function ignoreOutputErrors(): void {
  for (const stream of [process.stdout, process.stderr]) {
    stream.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code !== 'EPIPE') throw error;
    });
  }
}

/**
 * Caminho do arquivo do worker de extração.
 *
 * Em produção o `electron-vite` emite `out/main/scan/extract.worker.js`, ao
 * lado do bundle do main — daí o caminho relativo a `__dirname`. Em
 * desenvolvimento o electron-vite também compila para `out/`, então o mesmo
 * caminho serve nos dois casos.
 */
function workerPath(): string {
  return join(__dirname, 'scan', 'extract.worker.js');
}

/**
 * Cria a janela principal.
 *
 * Configuração de segurança: `contextIsolation` ligado e `nodeIntegration`
 * desligado (ambos são o padrão do Electron moderno, declarados aqui para
 * ficar explícito). A página só alcança o sistema pelas funções que o preload
 * expõe.
 */
function createWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 1200,
    height: 820,
    minWidth: 720,
    minHeight: 480,
    show: false,
    title: 'Studydex',
    backgroundColor: '#11131a',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  // Evita o "flash" de janela branca antes do React montar.
  window.on('ready-to-show', () => window.show());

  // Link externo abre no navegador do sistema, não numa janela do app.
  window.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: 'deny' };
  });

  // Em dev o electron-vite serve o renderer por HTTP e dá HMR; em produção
  // carrega o HTML compilado.
  const devUrl = process.env['ELECTRON_RENDERER_URL'];
  if (devUrl) void window.loadURL(devUrl);
  else void window.loadFile(join(__dirname, '../renderer/index.html'));

  return window;
}

ignoreOutputErrors();

void app.whenReady().then(async () => {
  const cache = new Cache(app.getPath('userData'));
  await cache.load();

  const services: Services = {
    cache,
    indexer: new Indexer(cache, workerPath()),
    engine: new SearchEngine(),
  };

  registerIpc(services);
  createWindow();

  // Reconstrói a busca com o que já está em cache, para a janela ficar
  // utilizável de imediato, e só então varre o disco em busca de novidades.
  await services.engine.rebuild(cache.materials(), (id) => cache.readText(id));
  void runIndexing(services);

  // No macOS o app segue vivo sem janelas; reabrir cria outra.
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

// No Windows e Linux, fechar a última janela encerra o app.
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
