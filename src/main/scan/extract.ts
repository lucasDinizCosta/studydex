/**
 * Extração de texto de PDF usando `pdfjs-dist` em JS puro.
 *
 * Por que `pdfjs-dist` e não um binário externo como o `pdftotext`: o app
 * precisa rodar como executável único, sem exigir nada instalado na máquina.
 */
import { readFileSync } from 'node:fs';

/** Tipagem mínima do que usamos do pdfjs, para não depender dos tipos do pacote. */
interface TextItem {
  str?: string;
  transform?: number[];
  hasEOL?: boolean;
}

/** Resultado da extração de um PDF. */
export interface ExtractedText {
  /** Texto de cada página, na ordem. */
  pages: string[];
  /** Todas as páginas unidas por `\n`. */
  text: string;
  /** `true` se o PDF não rendeu texto útil (escaneado sem OCR). */
  hasNoText: boolean;
}

/**
 * Monta o texto de uma página a partir dos fragmentos do pdfjs.
 *
 * Concatena os fragmentos na ordem em que vêm, inserindo quebra de linha
 * quando o fragmento sinaliza fim de linha ou quando a coordenada vertical
 * muda o bastante.
 *
 * @param items Fragmentos de `page.getTextContent()`.
 * @returns O texto da página.
 */
export function buildLines(items: TextItem[]): string {
  let text = '';
  let lastY: number | null = null;

  for (const item of items) {
    if (!item.str) continue;
    const y = item.transform?.[5];
    if (lastY !== null && y !== undefined && Math.abs(y - lastY) > 2) text += '\n';
    text += item.str;
    if (item.hasEOL) text += '\n';
    if (y !== undefined) lastY = y;
  }

  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n');
}

/**
 * Extrai todo o texto de um PDF.
 *
 * Não lança quando o PDF não tem texto: devolve `hasNoText: true`, para que o
 * material continue listado no app em vez de desaparecer sem explicação.
 *
 * @param path Caminho absoluto do PDF.
 * @returns Texto por página, texto completo e o indicador `hasNoText`.
 * @throws Se o arquivo não puder ser lido ou o PDF estiver corrompido.
 */
export async function extractText(path: string): Promise<ExtractedText> {
  // Import dinâmico do build "legacy": é o que funciona em Node/Electron sem
  // ambiente de navegador.
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');

  const data = new Uint8Array(readFileSync(path));
  const doc = await pdfjs.getDocument({
    data,
    // Em Node não há worker nem fontes do sistema, e `eval` é desnecessário.
    useWorkerFetch: false,
    isEvalSupported: false,
    useSystemFonts: false,
  }).promise;

  try {
    const pages: string[] = [];
    for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber++) {
      const page = await doc.getPage(pageNumber);
      try {
        const { items } = await page.getTextContent();
        pages.push(buildLines(items as TextItem[]));
      } finally {
        // Libera os recursos da página; sem isto o uso de memória cresce
        // muito em PDFs de centenas de páginas.
        page.cleanup();
      }
    }

    const text = pages.join('\n');
    return {
      pages,
      text,
      // Limiar baixo: alguns PDFs rendem só lixo de marca d'água.
      hasNoText: text.replace(/\s/g, '').length < 50,
    };
  } finally {
    await doc.destroy();
  }
}
