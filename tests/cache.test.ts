/**
 * Testes do cache e da varredura.
 *
 * São eles que garantem a promessa central do app: arquivo novo entra sozinho,
 * arquivo inalterado não é reprocessado, arquivo apagado sai do índice.
 */
import { mkdtemp, mkdir, writeFile, rm, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Cache } from '../src/main/scan/cache';
import { walk, cacheKey, DEFAULT_IGNORED } from '../src/main/scan/walker';
import type { Material } from '../src/shared/types';

let tempDir: string;

beforeEach(async () => {
  tempDir = await mkdtemp(join(tmpdir(), 'studydex-test-'));
});

afterEach(async () => {
  await rm(tempDir, { recursive: true, force: true });
});

/** Cria um PDF falso (o conteúdo não importa para a varredura). */
async function createPdf(path: string, content = 'pdf-falso'): Promise<void> {
  await mkdir(join(path, '..'), { recursive: true });
  await writeFile(path, content);
}

describe('walk', () => {
  it('encontra PDFs recursivamente e deduz a coleção pela primeira pasta', async () => {
    await createPdf(join(tempDir, 'ColecaoA', 'arquivo.pdf'));
    await createPdf(join(tempDir, 'ColecaoA', 'modulo', 'outro.pdf'));
    await createPdf(join(tempDir, 'ColecaoB', 'terceiro.pdf'));

    const found = await walk(tempDir);

    expect(found).toHaveLength(3);
    const nested = found.find((file) => file.fileName === 'outro.pdf');
    expect(nested?.collection).toBe('ColecaoA');
    expect(nested?.subfolders).toEqual(['modulo']);
  });

  it('ignora a pasta BACKUP', async () => {
    // BACKUP é um nome comum para cópias de segurança do próprio acervo.
    // Indexá-la duplicaria cada material nos resultados.
    await createPdf(join(tempDir, 'Colecao', 'material.pdf'));
    await createPdf(join(tempDir, 'Colecao', 'BACKUP', 'material.pdf'));

    const found = await walk(tempDir, DEFAULT_IGNORED);

    expect(found).toHaveLength(1);
    expect(found[0]?.path).not.toContain('BACKUP');
  });

  it('ignora arquivos que não são PDF', async () => {
    await createPdf(join(tempDir, 'C', 'bom.pdf'));
    await createPdf(join(tempDir, 'C', 'planilha.xlsx'));

    expect(await walk(tempDir)).toHaveLength(1);
  });

  it('não quebra com pasta inexistente', async () => {
    expect(await walk(join(tempDir, 'nao-existe'))).toEqual([]);
  });
});

describe('cacheKey', () => {
  it('muda quando o arquivo é alterado', async () => {
    const pdf = join(tempDir, 'C', 'a.pdf');
    await createPdf(pdf, 'conteudo-curto');
    const before = cacheKey((await walk(tempDir))[0]!);

    // Conteúdo maior => tamanho diferente => chave diferente.
    await writeFile(pdf, 'conteudo-bem-mais-longo-que-o-anterior');
    const after = cacheKey((await walk(tempDir))[0]!);

    expect(after).not.toBe(before);
  });

  it('muda quando só o mtime muda', async () => {
    const pdf = join(tempDir, 'C', 'a.pdf');
    await createPdf(pdf);
    const before = cacheKey((await walk(tempDir))[0]!);

    const future = new Date(Date.now() + 60_000);
    await utimes(pdf, future, future);
    const after = cacheKey((await walk(tempDir))[0]!);

    expect(after).not.toBe(before);
  });

  it('é estável quando nada muda', async () => {
    await createPdf(join(tempDir, 'C', 'a.pdf'));
    const first = cacheKey((await walk(tempDir))[0]!);
    const second = cacheKey((await walk(tempDir))[0]!);
    expect(first).toBe(second);
  });
});

describe('Cache', () => {
  /** Material mínimo para os testes de cache. */
  const sample = (id: string): Material => ({
    id,
    path: `C:/x/${id}.pdf`,
    fileName: `${id}.pdf`,
    collection: 'C',
    subfolders: [],
    size: 1,
    modifiedAt: 0,
    pageCount: 1,
    hasNoText: false,
    kind: 'coursebook',
    title: id,
    topics: [],
    citedLaws: [],
    questionCount: 0,
  });

  it('persiste e recarrega entradas', async () => {
    const first = new Cache(tempDir);
    first.set('chave-1', sample('a'));
    await first.save();

    const second = new Cache(tempDir);
    await second.load();

    expect(second.get('chave-1')?.title).toBe('a');
  });

  it('poda entradas cujos arquivos sumiram', async () => {
    const cache = new Cache(tempDir);
    cache.set('fica', sample('a'));
    cache.set('sai', sample('b'));

    const removed = cache.prune(new Set(['fica']));

    expect(removed).toBe(1);
    expect(cache.get('sai')).toBeUndefined();
    expect(cache.materials()).toHaveLength(1);
  });

  it('guarda e lê o texto integral', async () => {
    const cache = new Cache(tempDir);
    await cache.saveText('id-1', 'conteudo do pdf');
    expect(await cache.readText('id-1')).toBe('conteudo do pdf');
  });

  it('devolve texto vazio quando o arquivo não existe', async () => {
    expect(await new Cache(tempDir).readText('inexistente')).toBe('');
  });

  it('clear apaga índice e textos', async () => {
    const cache = new Cache(tempDir);
    cache.set('k', sample('a'));
    await cache.saveText('a', 'texto');
    await cache.save();

    await cache.clear();

    expect(cache.materials()).toHaveLength(0);
    expect(await cache.readText('a')).toBe('');
  });

  it('começa vazio quando o índice está corrompido', async () => {
    // Um cache ilegível nunca deve impedir o app de abrir: ele reextrai.
    await writeFile(join(tempDir, 'index.json'), '{ isto nao e json valido');

    const cache = new Cache(tempDir);
    await cache.load();

    expect(cache.materials()).toEqual([]);
  });

  it('ignora cache de versão antiga', async () => {
    // Quando as regras de extração mudam, o cache velho precisa ser
    // descartado — senão o usuário continua vendo metadados desatualizados.
    await writeFile(
      join(tempDir, 'index.json'),
      JSON.stringify({ version: 0, entries: [{ key: 'k', material: sample('a') }] }),
    );

    const cache = new Cache(tempDir);
    await cache.load();

    expect(cache.materials()).toEqual([]);
  });
});
