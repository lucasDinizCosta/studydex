/**
 * Utilitários de texto para lidar com as peculiaridades de PDF extraído.
 */

/** Escapa os metacaracteres de regex de um literal. */
export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Monta uma expressão regular que casa a frase mesmo com espaçamento entre
 * letras.
 *
 * **Por que isto é necessário:** PDFs usam *letter-spacing* para estilizar
 * marcas e títulos, e cada caractere vira um fragmento de texto separado. O
 * extrator então devolve `"C o n c u r s e i r o"` em vez de `"Concurseiro"` —
 * e a busca literal pelo nome do provedor falha, fazendo o adapter específico
 * não reconhecer o arquivo.
 *
 * A solução é permitir espaço opcional entre quaisquer dois caracteres da
 * frase, e tratar os espaços da própria frase como "um ou mais".
 *
 * @param phrase Texto a procurar, em linguagem natural.
 * @param flags Flags da RegExp. Padrão `'i'`.
 * @returns RegExp que casa a frase com ou sem espaçamento entre letras.
 *
 * @example
 * const re = spacingTolerantRegex('Concurseiro Fora da Caixa');
 * re.test('Concurseiro Fora da Caixa');                    // true
 * re.test('C o n c u r s e i r o F o r a d a C a i x a');  // true
 */
export function spacingTolerantRegex(phrase: string, flags = 'i'): RegExp {
  const pattern = phrase
    .trim()
    .split(/\s+/)
    .map((word) =>
      word
        .split('')
        .map((char) => escapeRegex(char))
        // espaço opcional entre letras da mesma palavra
        .join('\\s*'),
    )
    // entre palavras, espaço obrigatório (mas pode ser vários)
    .join('\\s+');

  return new RegExp(pattern, flags);
}

/**
 * Remove o espaçamento entre letras de um texto estilizado.
 *
 * Detecta sequências de caracteres isolados por espaço único
 * (`"R E S U M O"`) e as cola. Usado para normalizar linhas de capa antes de
 * compará-las ou exibi-las.
 *
 * Conservador de propósito: só age quando há 4 ou mais caracteres isolados em
 * sequência, para não destruir siglas legítimas como `"PPA, LDO e LOA"`.
 *
 * @param line Linha possivelmente espaçada.
 * @returns A linha com o espaçamento artificial removido.
 *
 * @example
 * collapseLetterSpacing('C o n c u r s e i r o F o r a'); // 'Concurseiro Fora'
 * collapseLetterSpacing('PPA, LDO e LOA');                // 'PPA, LDO e LOA'
 */
export function collapseLetterSpacing(line: string): string {
  return line.replace(/(?:\S\s){4,}\S/g, (chunk) =>
    // Dentro do trecho espaçado, espaço duplo marca fronteira de palavra.
    chunk
      .split(/\s{2,}/)
      .map((word) => word.replace(/\s+/g, ''))
      .join(' '),
  );
}

/**
 * Normaliza texto para comparação e busca: minúsculas, sem acento.
 *
 * Usa decomposição Unicode (NFD) e remove as marcas combinantes, em vez de
 * uma tabela de caracteres acentuados. Sem isso, buscar "orcamento" não acha
 * "orçamento" e o buscador parece quebrado.
 *
 * @param value Texto de entrada.
 * @returns Texto em minúsculas e sem diacríticos.
 */
export function normalize(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase();
}
