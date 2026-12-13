/**
 * Cache em disco do índice.
 *
 * É o que faz a auto-indexação ser viável: sem cache, cada abertura do app
 * reextrairia o acervo inteiro. Com ele, só o que é novo ou mudou é
 * processado, e a segunda abertura é instantânea.
 *
 * Fica em `app.getPath('userData')` — **fora** das pastas de material, para
 * que o app nunca escreva na árvore de PDFs do usuário.
 */
import { mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { Material } from '@shared/types';

/** Formato do arquivo de cache. */
interface CacheFile {
  /**
   * Versão do formato. Incrementar quando a extração mudar de forma que o
   * dado antigo fique errado — isso invalida todo o cache e força reextração.
   */
  version: number;
  /** Materiais indexados, com a chave de invalidação de cada um. */
  entries: { key: string; material: Material }[];
}

/**
 * Versão atual do formato.
 *
 * **Incremente ao mudar qualquer regra de extração ou de adapter**, senão o
 * usuário continuará vendo os metadados antigos (que vieram do cache) e a
 * correção não terá efeito.
 *
 * Histórico:
 *
 * 3 — campos do `Material` renomeados para inglês; o cache anterior ficaria
 *     com campos indefinidos.
 * 2 — `buildLines` passou a descartar fragmentos sobrepostos. PDFs que
 *     simulam negrito desenhando o texto duas vezes produziam títulos como
 *     "CCiiCLCLoo DDee PPooLÍCLÍCiiAA" e números de questão como "001.001.".
 * 1 — versão inicial.
 */
const CACHE_VERSION = 3;

/** Cache do índice, persistido como um JSON mais os textos extraídos. */
export class Cache {
  /** Chave de invalidação → material. */
  private entries = new Map<string, Material>();

  /**
   * @param dataDir Pasta de dados do app (`app.getPath('userData')`).
   */
  constructor(private readonly dataDir: string) {}

  /** Caminho do JSON do índice. */
  private get indexFile(): string {
    return join(this.dataDir, 'index.json');
  }

  /** Pasta onde ficam os textos extraídos, um `.txt` por material. */
  private get textDir(): string {
    return join(this.dataDir, 'txt');
  }

  /**
   * Carrega o cache do disco.
   *
   * Tolera ausência e corrupção: em qualquer problema, começa vazio e o
   * indexador reextrai tudo. Um cache ilegível nunca deve impedir o app de
   * abrir.
   */
  async load(): Promise<void> {
    this.entries.clear();
    try {
      const raw = await readFile(this.indexFile, 'utf8');
      const data = JSON.parse(raw) as CacheFile;
      if (data.version !== CACHE_VERSION) return; // formato velho: ignora
      for (const entry of data.entries) this.entries.set(entry.key, entry.material);
    } catch {
      // sem cache ou cache inválido: segue vazio
    }
  }

  /** Grava o cache no disco. */
  async save(): Promise<void> {
    await mkdir(this.dataDir, { recursive: true });
    const data: CacheFile = {
      version: CACHE_VERSION,
      entries: [...this.entries].map(([key, material]) => ({ key, material })),
    };
    await writeFile(this.indexFile, JSON.stringify(data), 'utf8');
  }

  /**
   * Busca um material pela chave de invalidação.
   *
   * @param key Vinda de `cacheKey()`.
   * @returns O material, ou `undefined` se não está em cache ou se mudou.
   */
  get(key: string): Material | undefined {
    return this.entries.get(key);
  }

  /** Registra (ou substitui) um material no cache. */
  set(key: string, material: Material): void {
    this.entries.set(key, material);
  }

  /**
   * Remove do cache tudo que não está no conjunto de chaves atual.
   *
   * É assim que PDFs apagados ou movidos saem do índice.
   *
   * @param currentKeys Chaves encontradas na varredura desta rodada.
   * @returns Quantas entradas foram removidas.
   */
  prune(currentKeys: Set<string>): number {
    let removed = 0;
    for (const key of this.entries.keys()) {
      if (!currentKeys.has(key)) {
        this.entries.delete(key);
        removed++;
      }
    }
    return removed;
  }

  /** Todos os materiais em cache. */
  materials(): Material[] {
    return [...this.entries.values()];
  }

  /** Caminho do `.txt` com o texto integral de um material. */
  textPath(id: string): string {
    return join(this.textDir, `${id}.txt`);
  }

  /** Grava o texto integral de um material. */
  async saveText(id: string, text: string): Promise<void> {
    await mkdir(this.textDir, { recursive: true });
    await writeFile(this.textPath(id), text, 'utf8');
  }

  /**
   * Lê o texto integral de um material.
   *
   * @returns O texto, ou string vazia se o arquivo não existir.
   */
  async readText(id: string): Promise<string> {
    try {
      return await readFile(this.textPath(id), 'utf8');
    } catch {
      return '';
    }
  }

  /**
   * Apaga todo o cache, índice e textos.
   *
   * Usado pelo botão "Reindexar" da interface.
   */
  async clear(): Promise<void> {
    this.entries.clear();
    await rm(this.indexFile, { force: true });
    await rm(this.textDir, { recursive: true, force: true });
  }
}
