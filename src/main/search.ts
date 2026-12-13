/**
 * Motor de busca.
 *
 * Roda no processo principal: o renderer consulta por IPC e nunca carrega o
 * texto integral do acervo, que pode ter dezenas de MB.
 *
 * Uma regra aqui não é detalhe de estilo: **normalizar acento nas duas
 * pontas** — consulta e índice. Sem isso, "orcamento" não acha "orçamento" e
 * o buscador parece quebrado para quem digita sem acento.
 */
import MiniSearch from 'minisearch';
import type { Filters, Material, SearchHit, Facets, Stats } from '@shared/types';
import { highlight } from '@shared/highlightMarker';
import { escapeRegex, normalize } from './scan/text';
import rawSynonyms from '@shared/synonyms.json';

/**
 * Até quantos caracteres a consulta é tratada como sigla.
 *
 * Siglas precisam de correspondência exata por palavra; frases longas se
 * beneficiam de correspondência parcial.
 */
const ACRONYM_MAX_LENGTH = 4;

/** Quantos caracteres de contexto mostrar ao redor do acerto no texto. */
const SNIPPET_CONTEXT = 150;

/** Quantos resultados devolver no máximo. */
const MAX_RESULTS = 200;

/** Dicionário de sinônimos, já sem a chave de documentação. */
const SYNONYMS: Record<string, string[]> = Object.fromEntries(
  Object.entries(rawSynonyms as Record<string, unknown>).filter(
    (entry): entry is [string, string[]] => entry[0] !== '_readme' && Array.isArray(entry[1]),
  ),
);

/** Documento como vai para o índice do MiniSearch. */
interface IndexedDoc {
  id: string;
  title: string;
  description: string;
  subject: string;
  author: string;
  collection: string;
  topics: string;
  synonyms: string;
  fileName: string;
  fullText: string;
}

/**
 * Expande a consulta com os sinônimos do dicionário global.
 *
 * É o que faz `LAI` achar a Lei de Acesso à Informação mesmo que a sigla não
 * apareça no PDF. Como o dicionário é global (e não por arquivo), toda entrada
 * nova vale para o acervo inteiro, inclusive para PDFs adicionados depois.
 *
 * @param query Texto digitado pelo usuário.
 * @returns A consulta mais os sinônimos aplicáveis, separados por espaço.
 */
export function expandWithSynonyms(query: string): string {
  const target = normalize(query.trim());
  if (!target) return query;

  const extras: string[] = [];
  for (const [acronym, equivalents] of Object.entries(SYNONYMS)) {
    // Casa a sigla como palavra inteira dentro da consulta.
    const pattern = new RegExp(`\\b${escapeRegex(normalize(acronym))}\\b`);
    if (pattern.test(target)) extras.push(...equivalents);
  }

  return extras.length ? `${query} ${extras.join(' ')}` : query;
}

/** Índice de busca do acervo. */
export class SearchEngine {
  private index: MiniSearch<IndexedDoc>;
  /** id → material, para devolver o registro completo nos resultados. */
  private byId = new Map<string, Material>();
  /** id → texto integral, para extrair o trecho do acerto. */
  private texts = new Map<string, string>();

  constructor() {
    this.index = this.createIndex();
  }

  /**
   * Cria um índice MiniSearch vazio com os pesos de campo.
   *
   * Os pesos refletem o que identifica melhor um material: o título vale mais
   * que uma menção solta no meio de 300 páginas, senão um PDF grande dominaria
   * todos os resultados só por mencionar o termo de passagem.
   */
  private createIndex(): MiniSearch<IndexedDoc> {
    return new MiniSearch<IndexedDoc>({
      fields: [
        'title',
        'description',
        'subject',
        'author',
        'collection',
        'topics',
        'synonyms',
        'fileName',
        'fullText',
      ],
      storeFields: ['id'],
      // Normaliza acento no índice; a consulta passa pelo mesmo tratamento.
      processTerm: (term) => {
        const normalized = normalize(term);
        return normalized.length > 1 ? normalized : null;
      },
      searchOptions: {
        boost: {
          title: 8,
          subject: 5,
          synonyms: 5,
          topics: 3,
          description: 3,
          author: 2,
          collection: 2,
          fileName: 2,
          fullText: 1,
        },
        prefix: true,
        fuzzy: 0.15,
      },
    });
  }

  /**
   * Substitui todo o conteúdo do índice.
   *
   * @param materials Materiais indexados.
   * @param loadText Devolve o texto integral de um id. Chamada uma vez por
   *   material; o chamador a liga ao cache em disco.
   */
  async rebuild(materials: Material[], loadText: (id: string) => Promise<string>): Promise<void> {
    this.index = this.createIndex();
    this.byId.clear();
    this.texts.clear();

    const docs: IndexedDoc[] = [];
    for (const material of materials) {
      this.byId.set(material.id, material);
      const text = await loadText(material.id);
      this.texts.set(material.id, text);

      docs.push({
        id: material.id,
        title: material.title,
        description: material.description ?? '',
        subject: material.subject ?? '',
        author: material.author ?? '',
        collection: material.collection,
        topics: material.topics.join(' '),
        // Indexa os sinônimos cujos equivalentes aparecem no material, para
        // que buscar a sigla encontre o PDF mesmo sem ela estar escrita lá.
        synonyms: this.synonymsFor(material, text),
        fileName: material.fileName,
        fullText: text,
      });
    }

    this.index.addAll(docs);
  }

  /**
   * Descobre quais siglas do dicionário global se aplicam a este material.
   *
   * Um material "ganha" a sigla quando algum dos termos equivalentes aparece
   * no seu título, disciplina, tópicos ou texto.
   *
   * O texto é truncado em 200 mil caracteres: além disso o custo cresce sem
   * melhorar o resultado, porque as siglas relevantes aparecem no começo.
   */
  private synonymsFor(material: Material, text: string): string {
    const haystack = normalize(
      [
        material.title,
        material.subject ?? '',
        material.topics.join(' '),
        text.slice(0, 200_000),
      ].join(' '),
    );

    const applicable: string[] = [];
    for (const [acronym, equivalents] of Object.entries(SYNONYMS)) {
      if (equivalents.some((term) => haystack.includes(normalize(term)))) {
        applicable.push(acronym, ...equivalents);
      }
    }
    return applicable.join(' ');
  }

  /**
   * Busca materiais.
   *
   * @param query Texto digitado. Vazio devolve todo o acervo (filtrado).
   * @param filters Restrições por coleção, disciplina, autor e tipo.
   * @returns Até {@link MAX_RESULTS} resultados, mais relevantes primeiro.
   */
  search(query: string, filters: Filters = {}): SearchHit[] {
    const trimmed = query.trim();

    // Consulta vazia: catálogo filtrado, em ordem alfabética.
    if (!trimmed) {
      return [...this.byId.values()]
        .filter((material) => this.passesFilters(material, filters))
        .sort((a, b) => a.title.localeCompare(b.title, 'pt-BR'))
        .slice(0, MAX_RESULTS)
        .map((material) => ({ material, score: 0, matchedFields: [] }));
    }

    const isAcronym = trimmed.length <= ACRONYM_MAX_LENGTH;

    const results = this.index.search(expandWithSynonyms(trimmed), {
      // Sigla curta não usa prefixo nem fuzzy: "PA" casaria com "pagamento",
      // "padrao", "palavra"... e afogaria o resultado certo.
      prefix: !isAcronym,
      fuzzy: isAcronym ? false : 0.15,
    });

    const hits: SearchHit[] = [];
    for (const result of results) {
      const material = this.byId.get(result.id as string);
      if (!material || !this.passesFilters(material, filters)) continue;
      hits.push({
        material,
        score: result.score,
        matchedFields: Object.values(result.match ?? {}).flat(),
        snippet: this.buildSnippet(material.id, trimmed),
      });
      if (hits.length >= MAX_RESULTS) break;
    }
    return hits;
  }

  /** Verifica se um material satisfaz os filtros ativos. */
  private passesFilters(material: Material, filters: Filters): boolean {
    if (filters.collection && material.collection !== filters.collection) return false;
    if (filters.subject && material.subject !== filters.subject) return false;
    if (filters.author && material.author !== filters.author) return false;
    if (filters.kind && material.kind !== filters.kind) return false;
    return true;
  }

  /**
   * Monta um trecho do texto integral ao redor da primeira ocorrência.
   *
   * O termo encontrado é cercado pelos marcadores de `highlight()`, nunca por
   * HTML: o trecho vem do conteúdo de um PDF, e devolver HTML abriria caminho
   * para injeção de marcação na interface.
   *
   * @param id Id do material.
   * @param query Termo buscado, como digitado.
   * @returns O trecho, ou `undefined` se o termo não está no texto integral.
   */
  private buildSnippet(id: string, query: string): string | undefined {
    const text = this.texts.get(id);
    if (!text) return undefined;

    const haystack = normalize(text);
    const needle = normalize(query.trim());
    if (!needle) return undefined;

    // Para sigla, exige palavra inteira — mesma razão da busca.
    const position =
      query.trim().length <= ACRONYM_MAX_LENGTH
        ? haystack.search(new RegExp(`\\b${escapeRegex(needle)}\\b`))
        : haystack.indexOf(needle);
    if (position < 0) return undefined;

    const start = Math.max(0, position - SNIPPET_CONTEXT / 2);
    const end = Math.min(text.length, position + needle.length + SNIPPET_CONTEXT / 2);

    // O colapso de espaços é feito em cada pedaço separadamente: aplicá-lo na
    // string já montada arriscaria tocar nos marcadores de destaque.
    const before = text.slice(start, position).replace(/\s+/g, ' ').trimStart();
    const middle = text.slice(position, position + needle.length).replace(/\s+/g, ' ');
    const after = text
      .slice(position + needle.length, end)
      .replace(/\s+/g, ' ')
      .trimEnd();

    const leadingEllipsis = start > 0 ? '…' : '';
    const trailingEllipsis = end < text.length ? '…' : '';

    return `${leadingEllipsis}${before}${highlight(middle)}${after}${trailingEllipsis}`;
  }

  /** Valores presentes no acervo, para montar os seletores de filtro. */
  facets(): Facets {
    const collections = new Set<string>();
    const subjects = new Set<string>();
    const authors = new Set<string>();
    const kinds = new Set<Material['kind']>();

    for (const material of this.byId.values()) {
      collections.add(material.collection);
      if (material.subject) subjects.add(material.subject);
      if (material.author) authors.add(material.author);
      kinds.add(material.kind);
    }

    const sorted = (values: Set<string>): string[] =>
      [...values].sort((a, b) => a.localeCompare(b, 'pt-BR'));

    return {
      collections: sorted(collections),
      subjects: sorted(subjects),
      authors: sorted(authors),
      kinds: [...kinds].sort(),
    };
  }

  /** Resumo do acervo para a barra de status. */
  stats(): Stats {
    let pages = 0;
    let questions = 0;
    let withoutText = 0;
    for (const material of this.byId.values()) {
      pages += material.pageCount;
      questions += material.questionCount;
      if (material.hasNoText) withoutText++;
    }
    return { materials: this.byId.size, pages, questions, withoutText };
  }
}
