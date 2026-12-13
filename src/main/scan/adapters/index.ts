/**
 * Despachante de adapters.
 *
 * Para acrescentar suporte a um provedor novo: crie o adapter ao lado deste
 * arquivo e insira-o em {@link ADAPTERS} **antes** do genérico. Nenhuma outra
 * parte do app precisa saber que ele existe.
 */
import { granAdapter } from './gran';
import { foraDaCaixaAdapter } from './foraDaCaixa';
import { genericAdapter } from './generic';
import type { Adapter, AdapterContext, ExtractedMetadata } from './types';

/**
 * Adapters em ordem de prioridade. A ordem importa: o primeiro que reconhece o
 * PDF é o que lê. O genérico aceita qualquer arquivo, então **tem de ser o
 * último** — se subisse na lista, engoliria todos os outros.
 */
export const ADAPTERS: Adapter[] = [granAdapter, foraDaCaixaAdapter, genericAdapter];

/** Resultado da análise, com o nome do adapter usado para diagnóstico. */
export interface AdapterResult extends ExtractedMetadata {
  /** Nome do adapter que leu o PDF. Útil para depurar classificação errada. */
  adapterUsed: string;
}

/**
 * Escolhe o adapter adequado e extrai os metadados do PDF.
 *
 * @param context Texto completo, texto por página e nome do arquivo.
 * @returns Metadados extraídos, sempre preenchidos — o genérico garante isso.
 */
export function analyze(context: AdapterContext): AdapterResult {
  for (const adapter of ADAPTERS) {
    if (!adapter.matches(context)) continue;
    return { ...adapter.extract(context), adapterUsed: adapter.name };
  }

  // Inalcançável: o genérico aceita tudo. Mantido para o caso de alguém
  // remover o genérico da lista sem perceber a consequência.
  return {
    kind: 'unknown',
    title: context.fileName,
    topics: [],
    questionCount: 0,
    adapterUsed: 'none',
  };
}

export type { Adapter, AdapterContext, ExtractedMetadata } from './types';
