/**
 * Adapter do Gran Cursos Online.
 *
 * O Gran publica dois produtos com layouts distintos, e este adapter trata os
 * dois porque a assinatura de provedor é a mesma (rodapé `gran.com.br`):
 *
 * - **Apostila** ("Livro Eletrônico"): capa com disciplina, título e, após o
 *   marcador `CÓDIGO:`, o nome do professor em caixa alta.
 * - **Caderno de questões**: sem capa estruturada, às vezes com a página 1 em
 *   branco; o título aparece no cabeçalho corrido.
 */
import { extractTopics } from '../tableOfContents';
import type { Adapter, AdapterContext, ExtractedMetadata } from './types';

/**
 * Textos de capa que parecem nome de professor mas não são.
 *
 * Na capa, o título é seguido de "Livro Eletrônico" — e o fallback que procura
 * "a linha após o título" capturava isso em vez do nome real, que está na
 * repetição seguinte do cabeçalho.
 */
const NOT_AN_AUTHOR = /^(?:livro\s+eletr[ôo]nico|livro\s+digital)$/i;

/**
 * Quantas páginas olhar procurando a capa.
 *
 * Não pode ser 1: em parte dos PDFs a página 1 é imagem e não rende texto.
 * Oito páginas cobrem todos os casos encontrados com folga.
 */
const COVER_PAGES = 8;

/** Linhas de rodapé e paginação que não interessam ao parser de capa. */
const FOOTER_NOISE = /^(gran\.com\.br|www\.grancursosonline\.com\.br|\d+\s+de\s+\d+)$/i;

/**
 * Linhas em caixa alta que são seção estrutural, não disciplina.
 *
 * Os cadernos de questões costumam ter a página 1 em branco, então a primeira
 * linha com texto é "SUMÁRIO" — e a reconstrução de disciplina a capturava
 * como se fosse o nome da matéria.
 */
const NOT_A_SUBJECT = /^(s\s*um[ÁA]RIO|SUM[ÁA]RIO|APRESENTA[ÇC][ÃA]O|RESUMO|GABARITO)/i;

/** Disciplina reconstruída e quantas linhas da capa ela consumiu. */
interface RebuiltSubject {
  subject: string;
  linesUsed: number;
}

/**
 * Devolve as linhas não vazias das primeiras páginas, já sem rodapé.
 *
 * @param pages Texto por página.
 * @returns Linhas limpas, na ordem de leitura.
 */
function coverLines(pages: string[]): string[] {
  return pages
    .slice(0, COVER_PAGES)
    .join('\n')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !FOOTER_NOISE.test(line));
}

/**
 * Reconstrói a disciplina a partir das primeiras linhas em caixa alta.
 *
 * Por que juntar linhas: na capa a disciplina está em fonte grande e o
 * extrator a devolve **quebrada por linha visual** — `DIREITO` e
 * `ADMINISTRATIVO` vêm separados. Sem juntar, a disciplina ficaria truncada
 * em "DIREITO".
 *
 * @param lines Linhas da capa, já limpas.
 * @returns A disciplina e quantas linhas usou, ou `undefined` se a capa não
 *   começa em caixa alta.
 */
function rebuildSubject(lines: string[]): RebuiltSubject | undefined {
  const parts: string[] = [];

  for (const line of lines) {
    if (/livro eletr[ôo]nico/i.test(line)) break;
    // "SUMÁRIO" e afins são seção, não disciplina. Sem este filtro, um caderno
    // de questões com a página 1 em branco ganhava disciplina "SUMÁRIO".
    if (NOT_A_SUBJECT.test(line)) break;
    // Só letras, espaços e pontuação leve, em caixa alta, sem dígitos.
    const isUpperCase =
      line === line.toUpperCase() && /\p{Lu}/u.test(line) && !/\d/.test(line) && line.length <= 45;
    if (!isUpperCase) break;
    parts.push(line);
    // Até 3 linhas: nomes longos como "ADMINISTRAÇÃO FINANCEIRA E
    // ORÇAMENTÁRIA" são quebrados em três pelo extrator. Com o limite em 2, a
    // disciplina saía truncada e o resto vazava no título.
    if (parts.length === 3) break;
  }

  if (!parts.length) return undefined;
  return {
    subject: parts.join(' ').replace(/\s+/g, ' ').trim(),
    linesUsed: parts.length,
  };
}

/**
 * Converte NOME EM CAIXA ALTA para Nome em Caixa de Título.
 *
 * Mantém partículas (`de`, `da`, `dos`, `e`) minúsculas, como se escreve em
 * português: `ADRIEL SÁ` → `Adriel Sá`, `MARIA DA SILVA` → `Maria da Silva`.
 */
function toProperName(raw: string): string {
  return raw
    .toLowerCase()
    .split(/\s+/)
    .map((word, index) =>
      index > 0 && /^(?:de|da|do|das|dos|e)$/.test(word)
        ? word
        : word.charAt(0).toUpperCase() + word.slice(1),
    )
    .join(' ');
}

/**
 * Acha o professor na capa.
 *
 * Estratégia principal: a primeira linha em caixa alta depois do marcador
 * `CÓDIGO:`. Fallback para o layout antigo, que não tem esse marcador: o
 * cabeçalho corrido repete `<Disciplina>/<Título>/<Professor>`, então a linha
 * seguinte ao título é o nome.
 *
 * @param lines Linhas da capa.
 * @param title Título já identificado, usado pelo fallback.
 * @returns Nome em Caixa de Título, ou `undefined`.
 */
function findAuthor(lines: string[], title?: string): string | undefined {
  const codeIndex = lines.findIndex((line) => /^C[ÓO]DIGO/i.test(line));

  if (codeIndex >= 0) {
    for (const line of lines.slice(codeIndex + 1, codeIndex + 13)) {
      if (NOT_AN_AUTHOR.test(line)) continue;
      const looksLikeName =
        line === line.toUpperCase() &&
        /\p{Lu}/u.test(line) &&
        line.length > 3 &&
        line.length < 46 &&
        !/\d/.test(line);
      if (looksLikeName) return toProperName(line);
    }
  }

  // Fallback do layout antigo: linha imediatamente após uma repetição do título.
  if (title) {
    for (let index = 0; index < lines.length - 1; index++) {
      if (lines[index] !== title) continue;
      const candidate = lines[index + 1];
      if (!candidate || NOT_AN_AUTHOR.test(candidate)) continue;
      if (/\d/.test(candidate) || candidate.length < 5 || candidate.length > 45) continue;
      const words = candidate.split(/\s+/);
      if (words.length < 2 || words.length > 5) continue;
      // Toda palavra começa com maiúscula (ou é partícula)
      if (words.some((word) => !/^(?:\p{Lu}|de$|da$|do$|das$|dos$|e$)/u.test(word))) continue;
      return candidate;
    }
  }

  return undefined;
}

/**
 * Conta as questões no padrão `NNN. (BANCA/ÓRGÃO/ANO)`.
 *
 * Conta números *distintos*, porque cada questão aparece duas vezes — no corpo
 * e no gabarito comentado. Como a numeração é sequencial de 001 a N, a
 * contagem de distintos dá exatamente N.
 *
 * O grupo opcional `(?:\s*\d{3}\s*\.)?` trata um detalhe da extração: PDFs que
 * desenham o número em duas camadas sobrepostas rendiam `"001.001. ("`. O
 * extrator já descarta sobreposições, mas a tolerância fica como defesa.
 */
function countQuestions(text: string): number {
  const numbers = new Set<string>();
  const pattern = /(\d{3})\s*\.(?:\s*\d{3}\s*\.)?\s*\(/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    if (match[1]) numbers.add(match[1]);
  }
  return numbers.size;
}

/**
 * Identifica o título de um caderno de questões.
 *
 * Esses PDFs não têm capa estruturada; o título aparece no cabeçalho corrido,
 * normalmente a primeira linha longa que não é "SUMÁRIO" nem rodapé. É o que
 * permite mostrar um arquivo de nome errado com o nome verdadeiro.
 */
function questionBookTitle(lines: string[]): string | undefined {
  for (const line of lines) {
    if (/^sum[áa]rio$/i.test(line)) continue;
    if (line.length < 15 || line.length > 140) continue;
    // Descarta linha que é só pontos-guia de sumário.
    if (/[.·]{4,}/.test(line)) continue;
    return (
      line
        // Tira ponto final e número de página que vêm colados no cabeçalho
        // corrido ("...Raciocínio Lógico 4").
        .replace(/[\s.]*\d{1,3}\s*$/, '')
        .replace(/\s*\.\s*$/, '')
        .trim()
    );
  }
  return undefined;
}

/** Adapter do Gran Cursos (apostilas e cadernos de questões). */
export const granAdapter: Adapter = {
  name: 'gran',

  /**
   * Assinatura do provedor: o rodapé do Gran em qualquer página. Presente nos
   * dois produtos e em ambos os layouts.
   */
  matches({ text }: AdapterContext): boolean {
    return /gran\.com\.br|grancursosonline\.com\.br/i.test(text);
  },

  extract(context: AdapterContext): ExtractedMetadata {
    const lines = coverLines(context.pages);
    const questionCount = countQuestions(context.text);
    const rebuilt = rebuildSubject(lines);

    // A capa de apostila é identificada pelo marcador "Livro Eletrônico".
    // Num caderno de questões ele não existe.
    const electronicBookIndex = lines.findIndex((line) => /livro eletr[ôo]nico/i.test(line));
    const hasCoursebookCover = !!rebuilt && electronicBookIndex > 0;

    if (rebuilt && hasCoursebookCover) {
      // O título é tudo entre o bloco da disciplina e "Livro Eletrônico",
      // unido com espaço. Precisa ser um intervalo, não uma linha: em fonte
      // grande o extrator quebra o título por linha visual, e pegar só uma
      // devolvia a última palavra em vez do título inteiro.
      const title =
        lines
          .slice(rebuilt.linesUsed, electronicBookIndex)
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim() || context.fileName.replace(/\.pdf$/i, '');
      const author = findAuthor(lines, title);

      return {
        kind: 'coursebook',
        publisher: 'Gran Cursos',
        title,
        subject: rebuilt.subject,
        author,
        questionCount,
        topics: extractTopics(context.text, {
          exclude: [rebuilt.subject, title, author],
        }),
      };
    }

    // Caderno de questões
    const title = questionBookTitle(lines) ?? context.fileName.replace(/\.pdf$/i, '');
    const author = findAuthor(lines, title);

    return {
      kind: questionCount > 20 ? 'questions' : 'coursebook',
      publisher: 'Gran Cursos',
      title,
      subject: rebuilt?.subject,
      author,
      questionCount,
      topics: extractTopics(context.text, {
        exclude: [rebuilt?.subject, title, author],
      }),
    };
  },
};
