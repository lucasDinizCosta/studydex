/**
 * Indexador: orquestra varredura, cache, extração em paralelo e enriquecimento.
 *
 * É a peça que faz o app se manter sozinho: {@link Indexer.index} é chamado a
 * cada abertura e processa **somente** o que é novo ou mudou desde a última
 * vez.
 */
import { createHash } from 'node:crypto';
import { availableParallelism } from 'node:os';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Worker } from 'node:worker_threads';
import type { IndexProgress, Material } from '@shared/types';
import { Cache } from './cache';
import { cacheKey, walk, type FoundFile } from './walker';
import type { WorkerRequest, WorkerResponse } from './extract.worker';

/** Callback de progresso, para a barra na interface. */
export type ProgressCallback = (progress: IndexProgress) => void;

/**
 * Identificador estável de um material: hash curto do caminho absoluto.
 *
 * Baseado no caminho, não no conteúdo: é barato e sobrevive a reindexações.
 * Se o arquivo for movido, ganha id novo — correto, porque passou a ser outro
 * item na árvore.
 */
export function idFromPath(path: string): string {
  return createHash('sha1').update(path).digest('hex').slice(0, 16);
}

/** Resultado de uma rodada de indexação. */
export interface IndexResult {
  materials: Material[];
  /** Quantos foram extraídos agora (novos ou alterados). */
  extracted: number;
  /** Quantos vieram do cache sem custo. */
  fromCache: number;
  /** Quantos saíram do índice por não existirem mais. */
  removed: number;
  /** Arquivos que falharam na extração, com a mensagem de erro. */
  failures: { path: string; error: string }[];
}

/**
 * Mantém o índice em dia com o disco.
 *
 * Instanciado uma vez no início do app e reaproveitado: guarda a referência do
 * cache e o caminho do worker, que não mudam durante a execução.
 */
export class Indexer {
  constructor(
    private readonly cache: Cache,
    /** Caminho do arquivo do worker, resolvido pelo chamador. */
    private readonly workerPath: string,
  ) {}

  /**
   * Indexa a raiz, reaproveitando o cache.
   *
   * @param root Pasta a varrer.
   * @param ignore Pastas a pular.
   * @param onProgress Chamado a cada arquivo processado.
   * @returns Materiais e estatísticas da rodada.
   */
  async index(
    root: string,
    ignore: string[],
    onProgress: ProgressCallback = () => {},
  ): Promise<IndexResult> {
    onProgress({ phase: 'scanning', done: 0, total: 0 });
    const found = await walk(root, ignore);

    // Separa o que já está em cache do que precisa ser extraído.
    const currentKeys = new Set<string>();
    const pending: FoundFile[] = [];
    const materials: Material[] = [];

    for (const file of found) {
      const key = cacheKey(file);
      currentKeys.add(key);
      const cached = this.cache.get(key);
      if (cached) materials.push(cached);
      else pending.push(file);
    }

    const removed = this.cache.prune(currentKeys);
    const failures: { path: string; error: string }[] = [];

    if (pending.length > 0) {
      onProgress({ phase: 'extracting', done: 0, total: pending.length });
      const fresh = await this.extractInParallel(pending, failures, onProgress);
      materials.push(...fresh);
    }

    onProgress({ phase: 'indexing', done: pending.length, total: pending.length });
    await this.enrichFromSidecar(materials, root);
    await this.cache.save();

    onProgress({ phase: 'done', done: pending.length, total: pending.length });

    return {
      materials,
      extracted: pending.length - failures.length,
      fromCache: found.length - pending.length,
      removed,
      failures,
    };
  }

  /**
   * Extrai um lote de PDFs usando um pool de workers.
   *
   * O pool tem `núcleos - 1` workers (mínimo 1, máximo 8): deixa um núcleo
   * livre para a interface não engasgar, e o teto evita abrir dezenas de
   * instâncias do pdfjs, que são caras em memória.
   */
  private async extractInParallel(
    pending: FoundFile[],
    failures: { path: string; error: string }[],
    onProgress: ProgressCallback,
  ): Promise<Material[]> {
    const workerCount = Math.max(1, Math.min(8, availableParallelism() - 1));
    const results: Material[] = [];
    const queue = [...pending];
    /** Mapa caminho → dados da varredura, para montar o Material na volta. */
    const byPath = new Map(pending.map((file) => [file.path, file]));
    let done = 0;

    await Promise.all(
      Array.from({ length: workerCount }, () =>
        this.runWorker(queue, async (response) => {
          done++;
          const file = byPath.get(response.path);

          if (response.error || !file || !response.metadata) {
            if (file) {
              failures.push({ path: response.path, error: response.error ?? 'resposta vazia' });
            }
            onProgress({ phase: 'extracting', done, total: pending.length });
            return;
          }

          const id = idFromPath(file.path);
          const metadata = response.metadata;
          const material: Material = {
            id,
            path: file.path,
            fileName: file.fileName,
            collection: file.collection,
            subfolders: file.subfolders,
            size: file.size,
            modifiedAt: file.modifiedAt,
            pageCount: response.pageCount ?? 0,
            hasNoText: response.hasNoText ?? false,
            kind: metadata.kind,
            title: metadata.title ?? file.fileName,
            subject: metadata.subject,
            author: metadata.author,
            publisher: metadata.publisher,
            topics: metadata.topics ?? [],
            citedLaws: response.citedLaws ?? [],
            questionCount: metadata.questionCount ?? 0,
          };

          if (response.text) await this.cache.saveText(id, response.text);
          this.cache.set(cacheKey(file), material);
          results.push(material);

          onProgress({
            phase: 'extracting',
            done,
            total: pending.length,
            current: file.fileName,
          });
        }),
      ),
    );

    return results;
  }

  /**
   * Roda um worker consumindo a fila até esvaziá-la.
   *
   * Um worker por vez processa um arquivo; ao responder, pega o próximo. É um
   * pool simples de "trabalhador puxa tarefa", que mantém todos ocupados mesmo
   * com PDFs de tamanhos muito diferentes.
   */
  private runWorker(
    queue: FoundFile[],
    onResponse: (response: WorkerResponse) => Promise<void>,
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      const worker = new Worker(this.workerPath, {
        // Não encaminha a saída do worker para o stdout/stderr do processo
        // principal. Duas razões:
        //
        // 1. Se o stdout do app estiver fechado ou for um cano já encerrado
        //    (por exemplo, lançado de um terminal com a saída canalizada), a
        //    escrita vinda do worker dispara EPIPE e derruba o processo
        //    principal com exceção não tratada.
        // 2. Bibliotecas de PDF são barulhentas; esse ruído não interessa.
        stdout: true,
        stderr: true,
      });
      /** Fila de promessas para serializar o `onResponse` deste worker. */
      let chain: Promise<void> = Promise.resolve();

      const next = (): void => {
        const file = queue.shift();
        if (!file) {
          void worker.terminate().then(() => resolve());
          return;
        }
        worker.postMessage({
          path: file.path,
          fileName: file.fileName,
        } satisfies WorkerRequest);
      };

      worker.on('message', (response: WorkerResponse) => {
        chain = chain.then(() => onResponse(response)).then(next);
      });
      worker.on('error', (error) => {
        void worker.terminate().then(() => reject(error));
      });

      next();
    });
  }

  /**
   * Enriquece materiais com descrições de um `_busca/catalogo.json` na pasta.
   *
   * Mecanismo de *sidecar*: se uma pasta tiver esse arquivo, as descrições
   * escritas à mão são aproveitadas. Dá um jeito de enriquecer qualquer pasta
   * sem mexer no código.
   *
   * Procura em **todas** as pastas ancestrais de cada PDF, até a raiz — não só
   * na pasta da coleção. O sidecar pode estar em qualquer nível; limitar à
   * pasta da coleção não achava nenhum.
   *
   * Falha silenciosa de propósito: sidecar ausente ou malformado é o caso
   * normal, não um erro.
   */
  private async enrichFromSidecar(materials: Material[], root: string): Promise<void> {
    const candidateDirs = new Set<string>();
    const normalizedRoot = root.toLowerCase();

    for (const material of materials) {
      let dir = dirname(material.path);
      // Sobe até a raiz configurada, registrando cada nível.
      while (dir.toLowerCase().startsWith(normalizedRoot) && dir.length >= root.length) {
        candidateDirs.add(dir);
        const parent = dirname(dir);
        if (parent === dir) break; // chegou na raiz do volume
        dir = parent;
      }
    }

    /** caminho absoluto do PDF (minúsculo) → descrição. */
    const descriptions = new Map<string, string>();

    for (const dir of candidateDirs) {
      try {
        const raw = await readFile(join(dir, '_busca', 'catalogo.json'), 'utf8');
        const data = JSON.parse(raw) as {
          materiais?: { arquivo?: string; descricao?: string }[];
        };
        for (const item of data.materiais ?? []) {
          if (!item.arquivo || !item.descricao) continue;
          // O campo `arquivo` do sidecar é relativo à pasta que contém o
          // `_busca/`, então o caminho absoluto se monta a partir de `dir`.
          descriptions.set(join(dir, item.arquivo).toLowerCase(), item.descricao);
        }
      } catch {
        // sem sidecar nesta pasta: normal
      }
    }

    if (descriptions.size === 0) return;
    for (const material of materials) {
      const description = descriptions.get(material.path.toLowerCase());
      if (description) material.description = description;
    }
  }
}
