/**
 * Marcador de destaque usado nos trechos de resultado de busca.
 *
 * O processo principal envolve o termo encontrado entre dois marcadores, e o
 * renderer fatia a string por eles para montar os `<mark>`.
 *
 * **Por que não devolver HTML pronto:** o trecho vem do conteúdo de um PDF.
 * Se fosse HTML interpretado pelo renderer, qualquer coisa dentro de um PDF
 * poderia injetar marcação na interface. Com o marcador, os pedaços entram
 * como texto puro em nós React e não há caminho para injeção.
 *
 * **Por que U+2063 (INVISIBLE SEPARATOR):** é um caractere de formatação que
 * não aparece em texto natural nem em PDF extraído, então nunca colide com o
 * conteúdo real. Está escrito como `String.fromCharCode` de propósito — um
 * caractere invisível literal no código-fonte é impossível de ver ao dar
 * manutenção, e faz ferramentas como o `grep` tratarem o arquivo como binário.
 */
export const HIGHLIGHT_MARKER = String.fromCharCode(0x2063);

/**
 * Envolve um texto com os marcadores de destaque.
 *
 * @param text Trecho a destacar.
 * @returns O texto cercado pelos marcadores.
 */
export function highlight(text: string): string {
  return `${HIGHLIGHT_MARKER}${text}${HIGHLIGHT_MARKER}`;
}

/**
 * Fatia um trecho pelos marcadores de destaque.
 *
 * Os índices ímpares do resultado são os pedaços que estavam entre
 * marcadores — ou seja, o que deve ser destacado.
 *
 * @param snippet Texto com marcadores.
 * @returns Pedaços alternando "normal" e "destacado".
 */
export function splitHighlight(snippet: string): string[] {
  return snippet.split(HIGHLIGHT_MARKER);
}
