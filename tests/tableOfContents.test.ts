/**
 * Testes do parser de sumário.
 *
 * Cada caso aqui corresponde a um defeito que de fato aconteceu durante o
 * desenvolvimento. São testes de regressão: se um deles falhar, um bug
 * conhecido voltou.
 */
import { describe, expect, it } from 'vitest';
import { extractTopics } from '../src/main/scan/tableOfContents';

describe('extractTopics', () => {
  it('remove a numeração e o número de página da entrada anterior', () => {
    // Ao quebrar nos pontos-guia, o número de página da entrada anterior sobra
    // grudado no início da seguinte ("4 1. Protocolo..."), o que exige duas
    // remoções de numeração. Com uma só, o resultado vinha como "1. Protocolo".
    const text = [
      'SUMÁRIO',
      'Protocolo . . . . . . . . . . 4',
      '1. Protocolo e Tramitação dos Documentos. . . . . . . . 4',
      '2. Protocolo e o Ciclo Vital dos Documentos. . . . . . . 4',
      '3.1. Recebimento de Documentos. . . . . . . . . . . . . . 6',
    ].join('\n');

    const topics = extractTopics(text);

    expect(topics).toContain('Protocolo e Tramitação dos Documentos');
    expect(topics).toContain('Recebimento de Documentos');
    // Nenhum tópico pode começar com numeração residual.
    for (const topic of topics) expect(topic).not.toMatch(/^\d/);
  });

  it('descarta o cabeçalho corrido mesmo com caixa diferente', () => {
    // O cabeçalho repete <Disciplina>/<Título>/<Autor> no topo de cada página
    // e vaza no bloco do sumário. Na capa a disciplina vem em CAIXA ALTA e no
    // cabeçalho em Caixa de Título, então a comparação precisa ignorar
    // maiúsculas — comparar exatamente não filtrava nada.
    const text = [
      'SUMÁRIO',
      'Poder Vinculado . . . . . . . . 8',
      'Direito Administrativo . . . . . 9',
      'Poder de Polícia . . . . . . . . 21',
    ].join('\n');

    const topics = extractTopics(text, {
      exclude: ['DIREITO ADMINISTRATIVO', 'Poderes Administrativos'],
    });

    expect(topics).toContain('Poder Vinculado');
    expect(topics).toContain('Poder de Polícia');
    expect(topics).not.toContain('Direito Administrativo');
  });

  it('reconhece "Sumário" com capitular separada', () => {
    // Em layouts antigos o "S" é capitular em fonte própria, e o texto
    // extraído sai como "S umário". A regex precisa tolerar o espaço interno.
    const text = [
      'S umário',
      'Introdução ................... 2',
      'Resumo ...................... 9',
    ].join('\n');

    const topics = extractTopics(text);

    expect(topics).toContain('Introdução');
    // "Resumo" é seção estrutural, não conteúdo.
    expect(topics).not.toContain('Resumo');
  });

  it('descarta seções estruturais', () => {
    const text = [
      'SUMÁRIO',
      'Apresentação .............. 5',
      'Poder Hierárquico ......... 12',
      'Questões de Concurso ...... 55',
      'Gabarito .................. 76',
      'Gabarito Comentado ........ 77',
    ].join('\n');

    expect(extractTopics(text)).toEqual(['Poder Hierárquico']);
  });

  it('respeita o limite de tópicos', () => {
    // Nomes com sufixo de letras, não de número: o parser remove número no
    // fim da entrada, e nomes terminados em dígito colapsariam num só tópico.
    const entries = Array.from({ length: 60 }, (_, index) => {
      const suffix =
        String.fromCharCode(65 + Math.floor(index / 26)) + String.fromCharCode(65 + (index % 26));
      return `Assunto ${suffix} ......... ${index + 1}`;
    });
    const topics = extractTopics(['SUMÁRIO', ...entries].join('\n'), { limit: 10 });

    expect(topics).toHaveLength(10);
  });

  it('preserva tópico que termina em número colado', () => {
    // "Lei 8.112" não pode virar "Lei 8." — o número só é removido quando é
    // um token separado, como o número de página.
    const text = ['SUMÁRIO', 'Lei 8.112 . . . . . . . . . 14'].join('\n');

    expect(extractTopics(text)).toEqual(['Lei 8.112']);
  });

  it('não repete tópicos duplicados', () => {
    const text = [
      'SUMÁRIO',
      'Conceito Repetido ......... 4',
      'Conceito Repetido ......... 9',
    ].join('\n');

    expect(extractTopics(text)).toEqual(['Conceito Repetido']);
  });

  it('devolve lista vazia quando não há sumário', () => {
    expect(extractTopics('Texto qualquer sem indice algum.')).toEqual([]);
  });
});
