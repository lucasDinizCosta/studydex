/**
 * Testes dos utilitários de texto e da montagem de linhas do extrator.
 */
import { describe, expect, it } from 'vitest';
import { normalize, spacingTolerantRegex, collapseLetterSpacing } from '../src/main/scan/text';
import { buildLines } from '../src/main/scan/extract';

describe('normalize', () => {
  it('remove acentos e baixa a caixa', () => {
    expect(normalize('Orçamento Público')).toBe('orcamento publico');
    expect(normalize('ÍNDICE')).toBe('indice');
  });

  it('faz "orcamento" casar com "orçamento"', () => {
    // Sem isto, buscar sem acento não acha nada e o app parece quebrado.
    expect(normalize('orçamento')).toBe(normalize('orcamento'));
  });
});

describe('spacingTolerantRegex', () => {
  it('casa a frase com espaçamento entre letras', () => {
    // PDFs usam letter-spacing para estilizar marcas, e cada caractere vira um
    // fragmento. Uma marca assim era extraída espaçada, e a regex literal não
    // reconhecia nenhum arquivo do provedor.
    const pattern = spacingTolerantRegex('Concurseiro Fora da Caixa');
    expect(pattern.test('Concurseiro Fora da Caixa')).toBe(true);
    expect(pattern.test('C o n c u r s e i r o F o r a d a C a i x a')).toBe(true);
    expect(pattern.test('Outro provedor qualquer')).toBe(false);
  });
});

describe('collapseLetterSpacing', () => {
  it('cola texto artificialmente espaçado', () => {
    expect(collapseLetterSpacing('C o n c u r s e i r o')).toBe('Concurseiro');
  });

  it('preserva siglas legítimas separadas por espaço', () => {
    // Conservador de propósito: não pode destruir "PPA, LDO e LOA".
    expect(collapseLetterSpacing('PPA, LDO e LOA')).toBe('PPA, LDO e LOA');
  });
});

describe('buildLines', () => {
  /** Monta um fragmento no formato que o pdfjs entrega. */
  const fragment = (text: string, x: number, y: number) => ({
    str: text,
    transform: [0, 0, 0, 0, x, y],
  });

  it('agrupa por coordenada Y e ordena por X', () => {
    // Os fragmentos chegam fora da ordem de leitura. Concatenar na ordem bruta
    // grudava linhas distintas, produzindo coisas como "3 de 338gran.com.br".
    const lines = buildLines([
      fragment('mundo', 60, 100),
      fragment('rodape.com.br', 10, 50),
      fragment('Olá ', 10, 100),
    ]);

    expect(lines).toBe('Olá mundo\nrodape.com.br');
  });

  it('descarta fragmentos sobrepostos (negrito simulado)', () => {
    // PDFs simulam negrito desenhando o mesmo texto duas vezes com
    // deslocamento mínimo. Sem descartar, títulos saíam como
    // "CCiiCLCLoo DDee PPooLÍCLÍCiiAA".
    const lines = buildLines([
      fragment('Ci', 10, 100),
      fragment('Ci', 10.3, 100),
      fragment('clo', 24, 100),
      fragment('clo', 24.2, 100),
    ]);

    expect(lines).toBe('Ciclo');
  });

  it('tolera variação de até 2pt no Y da mesma linha', () => {
    const lines = buildLines([fragment('a', 10, 100), fragment('b', 20, 101)]);
    expect(lines).toBe('ab');
  });

  it('ordena as linhas de cima para baixo', () => {
    // No PDF o eixo Y cresce para cima, então Y maior é a linha mais ao topo.
    const lines = buildLines([fragment('baixo', 10, 10), fragment('topo', 10, 500)]);
    expect(lines).toBe('topo\nbaixo');
  });
});
