/**
 * Adapter genérico — rede de segurança para todo PDF que nenhum adapter
 * específico reconheceu.
 *
 * Aceita qualquer arquivo, de propósito: é o último da fila no despachante.
 * Cobre editais, gabaritos, anexos, simulados e material de provedores ainda
 * não mapeados. O material fica pesquisável pelo texto integral mesmo sem
 * metadados estruturados — é o que garante que **nenhum PDF desaparece** do
 * app.
 */
import { extractTopics } from '../tableOfContents';
import type { Adapter, AdapterContext, ExtractedMetadata } from './types';
import type { MaterialKind } from '@shared/types';

/**
 * Palavras que denunciam um documento oficial em vez de material de estudo.
 * Usadas no nome do arquivo e nas primeiras linhas.
 */
const DOCUMENT_HINTS =
  /\b(edital|retifica[çc][ãa]o|gabarito|anexo|portaria|homologa[çc][ãa]o|conte[úu]do\s+program[áa]tico|cronograma|convoca[çc][ãa]o|resultado)\b/i;

/** Palavras que indicam caderno de questões ou simulado. */
const QUESTION_HINTS = /\b(quest[õo]es|simulado|caderno\s+de\s+quest[õo]es|prova)\b/i;

/** Palavras que indicam resumo ou esquematizado. */
const SUMMARY_HINTS = /\b(resum[oã]o?|esquematizad[oa]|mapa\s+mental|lei\s+seca)\b/i;

/**
 * Deduz o tipo pelo nome do arquivo e pelo início do texto.
 *
 * Heurística deliberadamente conservadora: na dúvida devolve `unknown` em vez
 * de arriscar um palpite que apareceria errado na interface.
 *
 * @param fileName Nome do arquivo, com extensão.
 * @param beginning Primeiras linhas do texto.
 */
function inferKind(fileName: string, beginning: string): MaterialKind {
  const haystack = `${fileName}\n${beginning}`;
  if (DOCUMENT_HINTS.test(haystack)) return 'document';
  if (QUESTION_HINTS.test(haystack)) return 'questions';
  if (SUMMARY_HINTS.test(haystack)) return 'summary';
  return 'unknown';
}

/**
 * Transforma o nome do arquivo num título apresentável.
 *
 * Remove a extensão, prefixos numéricos de ordenação (`"4 DIREITO..."`,
 * `"01 - ..."`), sufixos de timestamp que alguns downloads deixam
 * (`"_251001_180845"`), e normaliza separadores.
 */
export function titleFromFileName(fileName: string): string {
  return fileName
    .replace(/\.pdf$/i, '')
    .replace(/^\d{1,3}\s*[-.)]?\s*/, '')
    .replace(/_\d{6}_\d{6}$/, '')
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Adapter genérico. Aceita qualquer PDF; deve ser o último do despachante. */
export const genericAdapter: Adapter = {
  name: 'generic',

  /** Aceita tudo — é o fallback. */
  matches(): boolean {
    return true;
  },

  extract(context: AdapterContext): ExtractedMetadata {
    const beginning = context.pages.slice(0, 3).join('\n').slice(0, 1500);
    const kind = inferKind(context.fileName, beginning);

    // Primeira linha com cara de título: nem curta demais, nem um parágrafo.
    const candidate = beginning
      .split('\n')
      .map((line) => line.trim())
      .find((line) => line.length >= 12 && line.length <= 120 && !/[.·]{4,}/.test(line));

    const title = titleFromFileName(context.fileName) || candidate || context.fileName;

    return {
      kind,
      // Sem provedor nem autor: não há de onde tirar com confiança.
      topics: extractTopics(context.text, { exclude: [title], limit: 25 }),
      title,
      questionCount: 0,
    };
  },
};
