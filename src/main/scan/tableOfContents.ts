/**
 * Parser de sumário, compartilhado pelos adapters.
 *
 * Os PDFs didáticos trazem um sumário com pontos-guia ("Introdução . . . . 6")
 * cujas entradas são o melhor vocabulário de busca disponível: são os termos
 * que o candidato realmente procura. Extrair isso é mais valioso que qualquer
 * palavra-chave inventada.
 */

/**
 * Entradas de sumário que não são conteúdo: são seções estruturais de toda
 * apostila. Incluí-las como tópicos poluiria a busca — "Gabarito" apareceria
 * em todos os materiais e não discriminaria nada.
 */
const STRUCTURAL_SECTIONS = new Set(
  [
    'sumário',
    'sumario',
    's umário',
    's umario',
    'apresentação',
    'apresentacao',
    'resumo',
    'questões de concurso',
    'questoes de concurso',
    'gabarito',
    'gabarito comentado',
    'referências',
    'referencias',
    'referências bibliográficas',
    'bibliografia',
    'considerações iniciais',
    'consideracoes iniciais',
    'glossário de siglas',
    'glossario de siglas',
  ].map((entry) => entry.toLowerCase()),
);

/** Rodapés e marcas de página que vazam no bloco do sumário. */
const NOISE = /^(gran\.com\.br|www\.grancursosonline\.com\.br|\d+\s+de\s+\d+|de)$/i;

/** Opções de {@link extractTopics}. */
export interface ExtractTopicsOptions {
  /** Texto a excluir dos tópicos (disciplina, título, autor). */
  exclude?: (string | undefined)[];
  /** Número máximo de tópicos devolvidos. Padrão 40. */
  limit?: number;
}

/**
 * Extrai os tópicos do bloco de sumário de um texto.
 *
 * Duas armadilhas aqui já causaram defeito na extração, e o tratamento de
 * ambas está coberto por teste:
 *
 * 1. **A numeração precisa ser removida repetidamente.** Ao quebrar nos
 *    pontos-guia, o número de página da entrada *anterior* sobra no início da
 *    linha seguinte: `"4 1. Protocolo e Tramitação"`. Uma única remoção deixa
 *    `"1. Protocolo e Tramitação"`. Daí o `+` externo no regex.
 *
 * 2. **O cabeçalho corrido vaza como tópico.** As apostilas repetem
 *    `<Disciplina>/<Título>/<Autor>` no topo de cada página, e isso cai dentro
 *    do bloco capturado. A comparação precisa ser *case-insensitive*: na capa
 *    a disciplina vem em CAIXA ALTA e no cabeçalho em Caixa de Título, então
 *    comparar exatamente não filtra nada.
 *
 * @param text Texto completo (ou as primeiras páginas) do PDF.
 * @param options Textos a excluir e limite de tópicos.
 * @returns Tópicos na ordem do sumário, sem duplicatas nem seções estruturais.
 */
export function extractTopics(text: string, options: ExtractTopicsOptions = {}): string[] {
  const { exclude = [], limit = 40 } = options;

  const block = sliceTocBlock(text);
  if (!block) return [];

  const excluded = new Set(
    exclude.filter((value): value is string => !!value).map((value) => value.trim().toLowerCase()),
  );

  const topics: string[] = [];
  const seen = new Set<string>();

  for (const rawEntry of splitEntries(block)) {
    let entry = rawEntry.trim();

    // (1) remove numeração — o `+` externo trata o número de página colado
    entry = entry.replace(/^(?:\d+(?:\.\d+)*\.?\s*)+/, '');
    // Remove o número de página no fim da entrada. O `\s+` inicial é
    // obrigatório: exige que o número seja um token separado. Com `\s*`, um
    // tópico legítimo terminado em número — "Lei 8.112" — virava "Lei 8.".
    entry = entry.replace(/\s+\d+\s*$/, '').trim();

    if (!entry || entry.length < 4 || entry.length > 90) continue;
    if (/^[\d\W]+$/.test(entry)) continue;
    if (NOISE.test(entry)) continue;

    const key = entry.toLowerCase();
    if (STRUCTURAL_SECTIONS.has(key)) continue;
    // (2) cabeçalho corrido, comparado sem diferenciar maiúsculas
    if (excluded.has(key)) continue;
    if (seen.has(key)) continue;

    seen.add(key);
    topics.push(entry);
    if (topics.length >= limit) break;
  }

  return topics;
}

/**
 * Recorta o trecho do texto que contém o sumário.
 *
 * Aceita `SUMÁRIO` e `Sumário` porque layouts antigos usam a forma com
 * minúsculas. Fecha em "Gabarito Comentado" quando acha, pois é a última
 * entrada típica; senão limita por tamanho, para não varrer a apostila
 * inteira.
 *
 * @returns O bloco do sumário, ou string vazia se não houver sumário.
 */
function sliceTocBlock(text: string): string {
  // `s\s*um[áa]rio` e não `sum[áa]rio`: em alguns layouts o "S" é capitular,
  // desenhado em fonte separada, e o texto extraído sai como "S umário".
  const start = text.search(/s\s*um[áa]rio/i);
  if (start < 0) return '';

  const rest = text.slice(start);
  const end = rest.search(/gabarito comentado/i);
  // 8000 chars cobrem com folga o maior sumário encontrado.
  return end > 0 ? rest.slice(0, end) : rest.slice(0, 8000);
}

/**
 * Quebra o bloco de sumário em entradas individuais.
 *
 * Os separadores são os pontos-guia, que aparecem em duas formas: espaçados
 * (`". . . . ."`) e contíguos (`"........"`). Também quebra em espaços
 * múltiplos, porque o extrator às vezes emite duas entradas na mesma linha
 * visual.
 */
function splitEntries(block: string): string[] {
  return block
    .replace(/[.·•](?:[ \t]*[.·•]){2,}/g, '\n')
    .replace(/[ \t]{3,}/g, '\n')
    .split('\n');
}
