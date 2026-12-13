/**
 * Testes do motor de busca.
 *
 * Usa um acervo sintético pequeno, para rodar rápido e não depender de
 * arquivos da máquina. Cada caso corresponde a uma regra de busca que foi
 * medida num acervo real.
 */
import { describe, expect, it, beforeAll } from 'vitest';
import { SearchEngine, querySynonyms } from '../src/main/search';
import { HIGHLIGHT_MARKER } from '../src/shared/highlightMarker';
import type { Material } from '../src/shared/types';

/** Cria um material de teste com valores padrão razoáveis. */
function material(partial: Partial<Material> & { id: string; title: string }): Material {
  return {
    path: `C:/teste/${partial.id}.pdf`,
    fileName: `${partial.id}.pdf`,
    collection: 'TESTE',
    subfolders: [],
    size: 1000,
    modifiedAt: 0,
    pageCount: 10,
    hasNoText: false,
    kind: 'coursebook',
    topics: [],
    citedLaws: [],
    questionCount: 0,
    ...partial,
  };
}

const MATERIALS: Material[] = [
  material({
    id: 'poderes',
    title: 'Poderes Administrativos',
    subject: 'DIREITO ADMINISTRATIVO',
    topics: ['Poder de Polícia', 'Ciclo de Polícia', 'Desvio de Poder'],
  }),
  material({
    id: 'competencias',
    title: 'Gestão por Competências',
    subject: 'ADMINISTRAÇÃO',
    topics: ['Mapeamento de competências'],
  }),
  material({
    id: 'orcamento',
    title: 'Do Orçamento - Conceitos, Técnicas e Vedações',
    subject: 'ADMINISTRAÇÃO FINANCEIRA E ORÇAMENTÁRIA',
  }),
  material({
    id: 'vademecum',
    title: 'Vade-Mecum Consolidado',
    collection: 'OUTRA',
    kind: 'summary',
  }),
];

/** Textos integrais sintéticos, imitando o que um acervo real traz. */
const TEXTS: Record<string, string> = {
  poderes:
    'O ciclo de polícia compreende quatro fases: ordem, consentimento, fiscalização e sanção. ' +
    'O desvio de finalidade vicia o ato administrativo.',
  competencias:
    'A gestão por competências parte do conhecimento, habilidade e atitude (o famoso CHA) ' +
    'para mapear o que a organização precisa.',
  orcamento: 'O orçamento público é a peça que estima receitas e fixa despesas para o exercício.',
  // Documento volumoso que menciona tudo de passagem: é quem afogava os
  // resultados antes das correções de combinação e de frase exata.
  vademecum:
    'Polícia rodoviária. ciclo de trabalho. de acordo com. polícia judiciária. ' +
    'ciclo de vida. polícia administrativa. '.repeat(40),
};

describe('SearchEngine', () => {
  const engine = new SearchEngine();

  beforeAll(async () => {
    await engine.rebuild(MATERIALS, async (id) => TEXTS[id] ?? '');
  });

  it('acha termo que só existe no corpo do texto', () => {
    // Prova que a busca é full-text, não só por título.
    const hits = engine.search('ciclo de polícia');
    expect(hits[0]?.material.id).toBe('poderes');
  });

  it('prefere a frase exata a termos espalhados', () => {
    // O vade-mécum contém "ciclo", "de" e "polícia" dezenas de vezes, mas
    // separados. Sem o bônus de frase exata, ele vencia por frequência.
    const hits = engine.search('ciclo de polícia');
    const vademecumPos = hits.findIndex((hit) => hit.material.id === 'vademecum');
    const poderesPos = hits.findIndex((hit) => hit.material.id === 'poderes');
    expect(poderesPos).toBeLessThan(vademecumPos === -1 ? Infinity : vademecumPos);
  });

  it('exige todos os termos da consulta (AND, não OR)', () => {
    // Com OR, "de" sozinho trazia o acervo inteiro.
    const hits = engine.search('orçamento público');
    expect(hits.length).toBeLessThan(MATERIALS.length);
    expect(hits[0]?.material.id).toBe('orcamento');
  });

  it('acha termo acentuado digitado sem acento', () => {
    expect(engine.search('orcamento')[0]?.material.id).toBe('orcamento');
  });

  it('acha pela sigla do dicionário global', () => {
    // "CHA" está no texto; o dicionário também o liga a "gestão por competências".
    expect(engine.search('CHA')[0]?.material.id).toBe('competencias');
  });

  it('devolve o trecho com o termo marcado', () => {
    const snippet = engine.search('ciclo de polícia')[0]?.snippet;
    expect(snippet).toBeDefined();
    // Dois marcadores delimitam o termo encontrado.
    expect(snippet!.split(HIGHLIGHT_MARKER)).toHaveLength(3);
  });

  it('não devolve HTML no trecho', () => {
    // O trecho vem de conteúdo de PDF: devolver HTML abriria caminho para
    // injeção de marcação na interface.
    const snippet = engine.search('ciclo de polícia')[0]?.snippet ?? '';
    expect(snippet).not.toContain('<');
  });

  it('consulta vazia lista o acervo em ordem alfabética', () => {
    const hits = engine.search('');
    expect(hits).toHaveLength(MATERIALS.length);
    expect(hits[0]?.material.title).toBe('Do Orçamento - Conceitos, Técnicas e Vedações');
  });

  it('aplica filtro por coleção', () => {
    const hits = engine.search('', { collection: 'OUTRA' });
    expect(hits).toHaveLength(1);
    expect(hits[0]?.material.id).toBe('vademecum');
  });

  it('aplica filtro por disciplina junto com a busca', () => {
    const hits = engine.search('polícia', { subject: 'DIREITO ADMINISTRATIVO' });
    expect(hits.every((hit) => hit.material.subject === 'DIREITO ADMINISTRATIVO')).toBe(true);
  });

  it('monta as facetas a partir do acervo', () => {
    const facets = engine.facets();
    expect(facets.collections).toEqual(['OUTRA', 'TESTE']);
    expect(facets.subjects).toContain('DIREITO ADMINISTRATIVO');
  });

  it('soma as estatísticas', () => {
    const stats = engine.stats();
    expect(stats.materials).toBe(MATERIALS.length);
    expect(stats.pages).toBe(MATERIALS.length * 10);
  });
});

describe('querySynonyms', () => {
  it('expande siglas conhecidas', () => {
    expect(querySynonyms('LAI').join(' ')).toContain('Acesso a Informacao');
  });

  it('não expande sigla que é parte de outra palavra', () => {
    // Precisa casar como palavra inteira, senão "laicidade" expandiria LAI.
    expect(querySynonyms('laicidade')).toEqual([]);
  });

  it('devolve vazio para consulta sem sigla conhecida', () => {
    expect(querySynonyms('assunto qualquer')).toEqual([]);
  });
});
