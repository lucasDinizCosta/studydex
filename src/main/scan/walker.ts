/**
 * Varredura do sistema de arquivos em busca de PDFs.
 */
import { readdir, stat } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';

/** Um PDF encontrado na varredura, com o que o cache precisa para comparar. */
export interface FoundFile {
  /** Caminho absoluto. */
  path: string;
  /** Nome do arquivo com extensão. */
  fileName: string;
  /** Primeira pasta abaixo da raiz — é a "coleção" do material. */
  collection: string;
  /** Pastas entre a coleção e o arquivo. */
  subfolders: string[];
  /** Tamanho em bytes. */
  size: number;
  /** mtime em epoch ms. */
  modifiedAt: number;
}

/**
 * Pastas ignoradas por padrão, em qualquer nível da árvore.
 *
 * `BACKUP` está aqui porque é um nome comum para pasta de cópias de segurança
 * do próprio acervo: indexá-la duplicaria cada material nos resultados.
 * `_busca` é a pasta de catálogo sidecar, que guarda texto já extraído.
 */
export const DEFAULT_IGNORED = [
  'BACKUP',
  '_busca',
  'node_modules',
  '.git',
  '$RECYCLE.BIN',
  'System Volume Information',
];

/**
 * Varre a raiz recursivamente e devolve todos os PDFs encontrados.
 *
 * Erros de leitura de pasta (permissão, caminho longo, arquivo de nuvem ainda
 * não baixado) são ignorados em silêncio para aquela pasta: uma pasta
 * inacessível não deve impedir a indexação do resto do acervo.
 *
 * @param root Pasta raiz a varrer.
 * @param ignore Nomes de pasta a pular. Padrão {@link DEFAULT_IGNORED}.
 * @returns Lista de PDFs, ordenada por caminho.
 */
export async function walk(root: string, ignore: string[] = DEFAULT_IGNORED): Promise<FoundFile[]> {
  const ignored = new Set(ignore.map((name) => name.toLowerCase()));
  const found: FoundFile[] = [];

  /**
   * Percorre uma pasta. Função interna para carregar `root` e `ignored` do
   * escopo em vez de passar em cada chamada.
   */
  async function visit(dir: string): Promise<void> {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return; // pasta inacessível: segue o baile
    }

    for (const entry of entries) {
      const path = join(dir, entry.name);

      if (entry.isDirectory()) {
        if (ignored.has(entry.name.toLowerCase())) continue;
        await visit(path);
        continue;
      }

      if (!entry.isFile() || !/\.pdf$/i.test(entry.name)) continue;

      try {
        const info = await stat(path);
        // Caminho relativo à raiz, fatiado: o primeiro segmento é a coleção,
        // os do meio são as subpastas, o último é o arquivo.
        const parts = relative(root, path).split(sep);
        found.push({
          path,
          fileName: entry.name,
          // Arquivo solto na própria raiz não pertence a nenhuma coleção.
          collection: parts.length > 1 ? (parts[0] ?? '(raiz)') : '(raiz)',
          subfolders: parts.slice(1, -1),
          size: info.size,
          modifiedAt: info.mtimeMs,
        });
      } catch {
        // stat falhou (arquivo removido no meio da varredura): ignora
      }
    }
  }

  await visit(root);
  found.sort((a, b) => a.path.localeCompare(b.path));
  return found;
}

/**
 * Chave de invalidação do cache de um arquivo.
 *
 * Combina caminho, tamanho e mtime. Se qualquer um muda, o PDF é reextraído.
 * Não usa hash do conteúdo de propósito: ler dezenas de MB de PDF para
 * calcular hash anularia o ganho do cache, e tamanho+mtime detecta alteração
 * real na prática.
 */
export function cacheKey(file: FoundFile): string {
  return `${file.path}|${file.size}|${Math.round(file.modifiedAt)}`;
}
