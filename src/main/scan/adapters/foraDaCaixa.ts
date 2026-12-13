/**
 * Adapter dos resumos "Concurseiro Fora da Caixa".
 *
 * O layout da capa é estável:
 *
 * ```
 * Direito Administrativo          <- título/disciplina
 * Concurseiro Fora da Caixa       <- provedor
 * RESUMO                          <- marcador de tipo
 * DIREITO ADMINISTRATIVO          <- disciplina em caixa alta
 * por Concurseiro Fora da Caixa
 * ...
 * Sumário
 * Glossário de Siglas ..........
 * ```
 */
import { extractTopics } from '../tableOfContents';
import type { Adapter, AdapterContext, ExtractedMetadata } from './types';

const PUBLISHER = 'Concurseiro Fora da Caixa';

/** Quantas páginas iniciais olhar em busca da capa. */
const COVER_PAGES = 6;

/**
 * Acha a disciplina: a linha em caixa alta imediatamente após o marcador
 * `RESUMO`.
 *
 * @param lines Linhas das primeiras páginas.
 * @returns Disciplina em caixa alta, ou `undefined`.
 */
function subjectAfterSummaryMarker(lines: string[]): string | undefined {
  const markerIndex = lines.findIndex((line) => /^resumo$/i.test(line));
  if (markerIndex < 0) return undefined;

  for (const line of lines.slice(markerIndex + 1, markerIndex + 4)) {
    if (/^por\s/i.test(line)) continue;
    if (line === line.toUpperCase() && /\p{Lu}/u.test(line) && line.length > 3 && line.length <= 60) {
      return line.replace(/\s+/g, ' ').trim();
    }
  }
  return undefined;
}

/** Adapter dos resumos do Concurseiro Fora da Caixa. */
export const foraDaCaixaAdapter: Adapter = {
  name: 'fora-da-caixa',

  matches({ text }: AdapterContext): boolean {
    return /concurseiro\s+fora\s+da\s+caixa/i.test(text);
  },

  extract(context: AdapterContext): ExtractedMetadata {
    const lines = context.pages
      .slice(0, COVER_PAGES)
      .join('\n')
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);

    const subject = subjectAfterSummaryMarker(lines);

    // A primeira linha da capa é o título em caixa de título; quando falta,
    // usa a disciplina. Último recurso: o nome do arquivo, que nestes PDFs é
    // justamente a disciplina, então é um fallback aceitável.
    const title =
      lines.find(
        (line) => line !== line.toUpperCase() && !/fora da caixa/i.test(line) && line.length > 3,
      ) ??
      subject ??
      context.fileName.replace(/\.pdf$/i, '');

    return {
      kind: 'summary',
      publisher: PUBLISHER,
      title,
      subject,
      // O provedor assina como coletivo, não há autor individual.
      author: undefined,
      questionCount: 0,
      topics: extractTopics(context.text, { exclude: [subject, title, PUBLISHER] }),
    };
  },
};
