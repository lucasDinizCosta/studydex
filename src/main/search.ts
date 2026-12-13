/**
 * Motor de busca.
 *
 * Roda no processo principal: o renderer consulta por IPC e nunca carrega o
 * texto integral do acervo, que pode ter dezenas de MB.
 *
 * As regras aqui não são detalhe de estilo — foram medidas num acervo real e
 * estão cobertas por teste:
 *
 * 1. **Normalizar acento nas duas pontas.** Sem isso, "orcamento" não acha
 *    "orçamento" e o buscador parece quebrado.
 * 2. **Consulta curta casa por limite de palavra, não por substring.** Buscar
 *    `CHA` por substring devolvia 10 falsos positivos, casando dentro de
 *    "fechamento" e "chave".
 * 3. **Todos os termos são obrigatórios.** O padrão do MiniSearch é OR, e isso
 *    trazia o acervo inteiro para qualquer busca por frase.
 * 4. **Frase exata vence termos espalhados.**
 */
import MiniSearch from 'minisearch';
import type { Filters, Material, SearchHit, Facets, Stats } from '@shared/types';
import { highlight } from '@shared/highlightMarker';
import { escapeRegex, normalize } from './scan/text';
import rawSynonyms from '@shared/synonyms.json';

/**
 * Até quantos caracteres a consulta é tratada como sigla.
 *
 * Siglas (`LAI`, `CHA`, `PA`) precisam de correspondência exata por palavra;
 * frases longas se beneficiam de correspondência parcial.
 */
const ACRONYM_MAX_LENGTH = 4;

/** Quantos caracteres de contexto mostrar ao redor do acerto no texto. */
const SNIPPET_CONTEXT = 150;

/** Quantos resultados devolver no máximo. */
const MAX_RESULTS = 200;

/**
 * Peso do passe de sinônimos em relação ao da consulta literal.
 *
 * Baixo de propósito: um material que casa o que foi digitado deve sempre
 * vencer um que só casa um termo relacionado. O sinônimo serve para achar o
 * material quando a consulta literal não acha nada, não para reordenar o que
 * já foi achado.
 */
const SYNONYM_WEIGHT = 0.25;

/** Multiplicador quando a frase exata aparece no título ou num tópico. */
const PHRASE_BONUS_PROMINENT = 12;

/** Multiplicador quando a frase exata aparece apenas no corpo do texto. */
const PHRASE_BONUS_BODY = 4;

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
 * Lista os sinônimos aplicáveis a uma consulta.
 *
 * É o que faz `LAI` achar a Lei de Acesso à Informação mesmo que a sigla não
 * apareça no PDF. Como o dicionário é global (e não por arquivo), toda entrada
 * nova vale para o acervo inteiro, inclusive para PDFs adicionados depois.
 *
 * @param query Texto digitado pelo usuário.
 * @returns Termos equivalentes, ou lista vazia.
 */
export function querySynonyms(query: string): string[] {
  const target = normalize(query.trim());
  if (!target) return [];

  const extras: string[] = [];
  for (const [acronym, equivalents] of Object.entries(SYNONYMS)) {
    // Casa a sigla como palavra inteira dentro da consulta.
    const pattern = new RegExp(`\\b${escapeRegex(normalize(acronym))}\\b`);
    if (pattern.test(target)) extras.push(...equivalents);
  }
  return extras;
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
  async rebuild(
    materials: Material[],
    loadText: (id: string) => Promise<string>,
  ): Promise<void> {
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
   * no seu título, disciplina, tópicos ou texto. É isso que permite buscar
   * `CHA` e achar um material sobre gestão por competências.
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

    // Passo 1: a consulta literal, com TODOS os termos obrigatórios (AND).
    //
    // O padrão do MiniSearch é OR, e isso arruinava a busca por frase: "ciclo
    // de polícia" virava "ciclo OU de OU polícia", e como "de" aparece em todo
    // documento em português, o acervo inteiro casava. O resultado era o PDF
    // mais volumoso no topo, em vez do material certo.
    const primary = this.index.search(trimmed, {
      combineWith: 'AND',
      // Sigla curta não usa prefixo nem fuzzy: "PA" casaria com "pagamento",
      // "padrao", "palavra"... e afogaria o resultado certo.
      prefix: !isAcronym,
      fuzzy: isAcronym ? false : 0.15,
    });

    // Passo 2: os sinônimos, como reforço — nunca como exigência.
    //
    // Entram num passe separado em OR e com peso reduzido, de modo que um
    // material que casa a consulta literal sempre vence um que só casa um
    // sinônimo. Misturar os dois numa consulta só fazia os sinônimos inflarem
    // o OR e trazerem o acervo inteiro.
    const synonyms = querySynonyms(trimmed);
    const secondary = synonyms.length
      ? this.index.search(synonyms.join(' '), {
          combineWith: 'OR',
          prefix: false,
          fuzzy: false,
        })
      : [];

    /** id → pontuação combinada. */
    const scores = new Map<string, number>();
    /** id → campos que casaram. */
    const fields = new Map<string, string[]>();

    for (const result of primary) {
      scores.set(result.id as string, result.score);
      fields.set(result.id as string, Object.values(result.match ?? {}).flat());
    }
    for (const result of secondary) {
      const id = result.id as string;
      const current = scores.get(id);
      const boost = result.score * SYNONYM_WEIGHT;
      if (current === undefined) {
        scores.set(id, boost);
        fields.set(id, Object.values(result.match ?? {}).flat());
      } else {
        scores.set(id, current + boost);
      }
    }

    // Passo 3: valoriza a correspondência de FRASE EXATA.
    //
    // O AND exige todos os termos, mas não que estejam juntos. Buscando
    // "ciclo de polícia", um vade-mécum de centenas de páginas contém os três
    // termos espalhados e vencia por frequência, enquanto quem traz a
    // expressão literal ficava para trás.
    this.applyPhraseBonus(scores, trimmed);

    return [...scores.entries()]
      .sort((a, b) => b[1] - a[1])
      .reduce<SearchHit[]>((hits, [id, score]) => {
        if (hits.length >= MAX_RESULTS) return hits;
        const material = this.byId.get(id);
        if (!material || !this.passesFilters(material, filters)) return hits;
        hits.push({
          material,
          score,
          matchedFields: fields.get(id) ?? [],
          snippet: this.buildSnippet(material.id, trimmed),
        });
        return hits;
      }, []);
  }

  /**
   * Multiplica a pontuação dos materiais que contêm a frase exata.
   *
   * Só age em consultas de duas palavras ou mais: numa única palavra, "frase
   * exata" é o mesmo que o acerto normal e o bônus não discriminaria nada.
   *
   * Aparecer no título ou num tópico do sumário vale mais do que aparecer no
   * corpo: indica que a frase é o assunto do material, não uma menção de
   * passagem.
   *
   * @param scores Mapa id → pontuação, alterado no lugar.
   * @param query Consulta como digitada.
   */
  private applyPhraseBonus(scores: Map<string, number>, query: string): void {
    const phrase = normalize(query.trim());
    if (!phrase.includes(' ')) return;

    for (const [id, score] of scores) {
      const material = this.byId.get(id);
      if (!material) continue;

      const prominent = normalize(`${material.title} ${material.topics.join(' ')}`).includes(
        phrase,
      );
      if (prominent) {
        scores.set(id, score * PHRASE_BONUS_PROMINENT);
        continue;
      }

      const text = this.texts.get(id);
      if (text && normalize(text).includes(phrase)) {
        scores.set(id, score * PHRASE_BONUS_BODY);
      }
    }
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
   * Escolhe a melhor posição para mostrar o termo no trecho.
   *
   * A primeira ocorrência costuma estar no **sumário**, onde a linha é só
   * título e pontos-guia ("Ciclo de Polícia . . . . . . 32"). Isso dá um
   * trecho inútil, que não explica nada. Esta função pula ocorrências cercadas
   * de pontos-guia e devolve a primeira que esteja em texto corrido.
   *
   * @param haystack Texto já normalizado.
   * @param needle Termo já normalizado.
   * @param wholeWord `true` para siglas.
   * @returns Posição escolhida, ou -1 se o termo não existe.
   */
  private bestOccurrence(haystack: string, needle: string, wholeWord: boolean): number {
    const pattern = wholeWord
      ? new RegExp(`\\b${escapeRegex(needle)}\\b`, 'g')
      : new RegExp(escapeRegex(needle), 'g');

    let first = -1;
    let match: RegExpExecArray | null;
    let attempts = 0;

    while ((match = pattern.exec(haystack)) !== null && attempts < 12) {
      attempts++;
      if (first < 0) first = match.index;

      const around = haystack.slice(Math.max(0, match.index - 70), match.index + needle.length + 70);
      // Três ou mais pontos espaçados, ou quatro contíguos: é linha de sumário.
      const looksLikeToc = /\.(?:[ \t]*\.){2,}|\.{4,}/.test(around);
      if (!looksLikeToc) return match.index;
    }

    // Só havia ocorrências no sumário: melhor mostrar isso do que nada.
    return first;
  }

  /**
   * Monta um trecho do texto integral ao redor da primeira ocorrência útil.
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

    const position = this.bestOccurrence(
      haystack,
      needle,
      query.trim().length <= ACRONYM_MAX_LENGTH,
    );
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
