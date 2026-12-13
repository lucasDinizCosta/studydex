/**
 * Utilitários de texto para lidar com as peculiaridades de PDF extraído.
 */

/** Escapa os metacaracteres de regex de um literal. */
export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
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
