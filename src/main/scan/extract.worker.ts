/**
 * Worker de extração de PDF.
 *
 * **Por que um worker:** extrair texto é trabalho de CPU, e no processo
 * principal do Electron isso travaria a interface. Medido: ~12 ms por página,
 * e um acervo de milhares de páginas leva minutos em série. Distribuindo
 * entre os núcleos, cai para menos de um minuto e a janela segue responsiva.
 *
 * Protocolo: recebe {@link WorkerRequest}, responde com {@link WorkerResponse}.
 * Nunca lança — erro vira resposta com `error` preenchido, para que um PDF
 * problemático não derrube o pool inteiro.
 */
import { parentPort } from 'node:worker_threads';
import { extractText } from './extract';
import { analyze } from './adapters';
import type { AdapterResult } from './adapters';

/** Pedido enviado ao worker. */
export interface WorkerRequest {
  path: string;
  fileName: string;
}

/** Resposta do worker. */
export interface WorkerResponse {
  path: string;
  /** Preenchido em caso de falha; os demais campos ficam ausentes. */
  error?: string;
  metadata?: AdapterResult;
  pageCount?: number;
  hasNoText?: boolean;
  /** Texto integral, gravado pelo indexador no cache. */
  text?: string;
  /** Leis citadas, detectadas no texto completo. */
  citedLaws?: string[];
}

/**
 * Detecta leis citadas no texto.
 *
 * Captura `Lei n. 14.133/2021`, `Lei 8.112/1990`, `Lei Complementar 101/2000`
 * e referências à Constituição e aos códigos. É indicativo, não exaustivo —
 * serve para enriquecer a busca, não para análise jurídica.
 *
 * @param text Texto completo do PDF.
 * @returns Até 20 leis, sem repetição, em ordem alfabética.
 */
export function detectLaws(text: string): string[] {
  const found = new Set<string>();

  const pattern = /\bLei\s+(?:Complementar\s+)?n?\.?\s*(\d{1,3}(?:\.\d{3})*)\s*\/\s*(\d{4})/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    found.add(`Lei ${match[1]}/${match[2]}`);
  }

  if (/\b(?:Constitui[çc][ãa]o\s+Federal|CF\/88|CRFB)\b/i.test(text)) found.add('CF/88');
  if (/\bC[óo]digo\s+Penal\b/i.test(text)) found.add('Código Penal');
  if (/\bC[óo]digo\s+Civil\b/i.test(text)) found.add('Código Civil');
  if (/\bCLT\b/.test(text)) found.add('CLT');

  return [...found].sort().slice(0, 20);
}

parentPort?.on('message', async (request: WorkerRequest) => {
  try {
    const { pages, text, hasNoText } = await extractText(request.path);
    const metadata = analyze({
      text,
      pages,
      fileName: request.fileName,
    });

    const response: WorkerResponse = {
      path: request.path,
      metadata,
      pageCount: pages.length,
      hasNoText,
      text,
      citedLaws: detectLaws(text),
    };
    parentPort?.postMessage(response);
  } catch (error) {
    parentPort?.postMessage({
      path: request.path,
      error: error instanceof Error ? error.message : String(error),
    } satisfies WorkerResponse);
  }
});
