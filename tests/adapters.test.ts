/**
 * Testes dos adapters de provedor.
 *
 * Usam fixtures sintéticas que reproduzem a estrutura de cada layout real
 * (ver `tests/fixtures/covers.ts`). Rodam em qualquer máquina, sem depender
 * de PDF nenhum: os adapters recebem texto puro, não arquivos.
 *
 * Cada caso corresponde a um defeito que de fato aconteceu durante o
 * desenvolvimento. São testes de regressão.
 */
import { describe, expect, it } from 'vitest';
import { analyze } from '../src/main/scan/adapters';
import {
  foraDaCaixaSummary,
  granCoursebook,
  granLegacyLayout,
  granQuestionBook,
  granThreeLineSubject,
  officialDocument,
  scannedDocument,
} from './fixtures/covers';

describe('adapter do Gran — apostila', () => {
  it('lê disciplina, título, professor e questões', () => {
    const result = analyze(granCoursebook);

    expect(result.adapterUsed).toBe('gran');
    expect(result.kind).toBe('coursebook');
    expect(result.publisher).toBe('Gran Cursos');
    expect(result.subject).toBe('DISCIPLINA DE EXEMPLO');
    expect(result.title).toBe('Tema Principal do Material');
    expect(result.author).toBe('Fulano de Tal');
    expect(result.questionCount).toBe(3);
  });

  it('extrai os tópicos do sumário, sem seções estruturais', () => {
    const result = analyze(granCoursebook);

    expect(result.topics).toContain('Primeiro Conceito');
    expect(result.topics).toContain('Subtema Derivado');
    // "Resumo", "Gabarito" e afins são seção, não conteúdo.
    expect(result.topics).not.toContain('Resumo');
    expect(result.topics).not.toContain('Gabarito Comentado');
  });

  it('não deixa o cabeçalho corrido vazar como tópico', () => {
    // O cabeçalho repete <Disciplina>/<Título>/<Professor> no topo de cada
    // página e cai dentro do bloco do sumário. A exclusão precisa ignorar
    // maiúsculas: a capa traz CAIXA ALTA e o cabeçalho, Caixa de Título.
    const result = analyze(granCoursebook);

    expect(result.topics).not.toContain('Disciplina de Exemplo');
    expect(result.topics).not.toContain('Fulano de Tal');
  });
});

describe('adapter do Gran — capa quebrada em várias linhas', () => {
  it('reconstrói a disciplina inteira e o título, sem vazamento', () => {
    // Em fonte grande o extrator quebra a capa por linha visual. Com limite
    // de 2 linhas, a disciplina saía truncada e a sobra ia parar no título.
    const result = analyze(granThreeLineSubject);

    expect(result.subject).toBe('DISCIPLINA MUITO LONGA E TAMBÉM COMPOSTA');
    expect(result.title).toBe('Título Que Também Quebra Em Duas Linhas');
    expect(result.author).toBe('Beltrana da Silva');
  });
});

describe('adapter do Gran — layout antigo', () => {
  it('acha o professor sem o marcador CÓDIGO:', () => {
    // Este layout não tem o bloco "CÓDIGO:"; o nome só aparece no cabeçalho
    // corrido, na linha seguinte a uma repetição do título.
    const result = analyze(granLegacyLayout);

    expect(result.author).toBe('Sicrano Pereira');
    expect(result.title).toBe('Título do Material Antigo');
  });

  it('reconhece o sumário com capitular separada ("S umário")', () => {
    const result = analyze(granLegacyLayout);

    expect(result.topics).toContain('Introdução');
  });
});

describe('adapter do Gran — caderno de questões', () => {
  it('usa o título de dentro do PDF, não o nome do arquivo', () => {
    // A página 1 é imagem e não rende texto, então o parser de capa não pode
    // assumir a primeira página. E o nome do arquivo está errado de propósito.
    const result = analyze(granQuestionBook);

    expect(result.adapterUsed).toBe('gran');
    expect(result.kind).toBe('questions');
    expect(result.title).toBe('Coletânea de Questões Comentadas de Disciplina de Exemplo');
    expect(result.title).not.toContain('NOME ERRADO');
  });

  it('conta as questões numeradas', () => {
    const result = analyze(granQuestionBook);
    expect(result.questionCount).toBe(30);
  });

  it('não confunde "SUMÁRIO" com a disciplina', () => {
    // Com a página 1 vazia, a primeira linha em caixa alta é "SUMÁRIO", e a
    // reconstrução de disciplina a capturava como se fosse a matéria.
    const result = analyze(granQuestionBook);
    expect(result.subject).toBeUndefined();
  });
});

describe('adapter Concurseiro Fora da Caixa', () => {
  it('reconhece a marca mesmo espaçada entre letras', () => {
    // A marca sai como "C o n c u r s e i r o F o r a d a C a i x a". Com a
    // regex literal, nenhum arquivo do provedor era reconhecido.
    const result = analyze(foraDaCaixaSummary);

    expect(result.adapterUsed).toBe('fora-da-caixa');
    expect(result.kind).toBe('summary');
    expect(result.subject).toBe('DISCIPLINA DE EXEMPLO');
    expect(result.publisher).toBe('Concurseiro Fora da Caixa');
  });

  it('não usa a marca espaçada como título', () => {
    const result = analyze(foraDaCaixaSummary);
    expect(result.title).toBe('Disciplina de Exemplo');
  });
});

describe('adapter genérico', () => {
  it('classifica documento oficial', () => {
    const result = analyze(officialDocument);

    expect(result.adapterUsed).toBe('generic');
    expect(result.kind).toBe('document');
  });

  it('não quebra com PDF sem texto', () => {
    // Um escaneado sem OCR deve ser indexado assim mesmo, com um título
    // derivado do nome do arquivo, em vez de sumir ou lançar erro.
    const result = analyze(scannedDocument);

    expect(result.adapterUsed).toBe('generic');
    expect(result.title).toBeTruthy();
    expect(result.title).toContain('Retifica');
  });

  it('limpa prefixo numérico do nome do arquivo ao derivar o título', () => {
    const result = analyze({
      fileName: '04 - Algum Material.pdf',
      pages: ['conteudo qualquer'],
      text: 'conteudo qualquer',
    });

    expect(result.title).toBe('Algum Material');
  });
});
