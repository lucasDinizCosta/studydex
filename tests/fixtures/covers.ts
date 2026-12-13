/**
 * Capas sintéticas que reproduzem os layouts reais encontrados em PDFs
 * didáticos.
 *
 * **Por que sintéticas:** os adapters recebem `{ text, pages, fileName }` —
 * dados puros, não PDF. Então dá para testar cada layout sem depender de
 * nenhum arquivo na máquina de quem roda os testes, e sem embutir no
 * repositório trechos de material protegido por direito autoral.
 *
 * O que estas fixtures preservam é a **estrutura** que o parser enfrenta:
 * disciplina em caixa alta quebrada em várias linhas visuais, marcador
 * `CÓDIGO:` antes do nome do professor, marca de provedor com espaçamento
 * entre letras, página inicial sem texto, pontos-guia no sumário. Os nomes,
 * títulos e conteúdos são fictícios.
 */
import type { AdapterContext } from '../../src/main/scan/adapters';

/** Monta um contexto de adapter a partir das páginas. */
function context(fileName: string, pages: string[]): AdapterContext {
  return { fileName, pages, text: pages.join('\n') };
}

/** Rodapé que identifica o provedor Gran em qualquer página. */
const GRAN_FOOTER = 'gran.com.br';

/**
 * Apostila do Gran, layout atual.
 *
 * A disciplina ocupa duas linhas visuais porque a capa usa fonte grande; o
 * título vem logo depois, antes do marcador "Livro Eletrônico". O professor
 * está após `CÓDIGO:`, em caixa alta.
 */
export const granCoursebook = context('03 - Exemplo de Apostila.pdf', [
  [
    'DISCIPLINA',
    'DE EXEMPLO',
    'Tema Principal do Material',
    'Livro Eletrônico',
    'CÓDIGO:',
    'FULANO DE TAL',
    'Professor de Disciplina de Exemplo em cursos preparatórios.',
    GRAN_FOOTER,
    '2 de 40',
  ].join('\n'),
  [
    'SUMÁRIO',
    'Apresentação . . . . . . . . . . . . . . . . . . 3',
    '1. Primeiro Conceito . . . . . . . . . . . . . . 4',
    '2. Segundo Conceito . . . . . . . . . . . . . . 9',
    '2.1. Subtema Derivado . . . . . . . . . . . . . 12',
    'Resumo . . . . . . . . . . . . . . . . . . . . 20',
    'Questões de Concurso . . . . . . . . . . . . . 22',
    'Gabarito Comentado . . . . . . . . . . . . . . 30',
    GRAN_FOOTER,
    '3 de 40',
  ].join('\n'),
  [
    'Disciplina de Exemplo',
    'Tema Principal do Material',
    'Fulano de Tal',
    '1. PRIMEIRO CONCEITO',
    'Texto explicativo do primeiro conceito, com profundidade suficiente',
    'para que a busca encontre o material por expressões do corpo.',
    '001. (BANCA/ÓRGÃO/2024) Enunciado da primeira questão.',
    '002. (BANCA/ÓRGÃO/2023) Enunciado da segunda questão.',
    '003. (BANCA/ÓRGÃO/2022) Enunciado da terceira questão.',
    GRAN_FOOTER,
  ].join('\n'),
]);

/**
 * Apostila cuja disciplina ocupa **três** linhas visuais.
 *
 * Nomes longos são quebrados em três pelo extrator. Com limite de duas
 * linhas, a disciplina saía truncada e o resto vazava para o título.
 * O título aqui também quebra em duas linhas, pelo mesmo motivo.
 */
export const granThreeLineSubject = context('03 - Nome Longo.pdf', [
  [
    'DISCIPLINA MUITO',
    'LONGA E TAMBÉM',
    'COMPOSTA',
    'Título Que Também Quebra',
    'Em Duas Linhas',
    'Livro Eletrônico',
    'CÓDIGO:',
    'BELTRANA DA SILVA',
    GRAN_FOOTER,
  ].join('\n'),
  ['SUMÁRIO', '1. Tópico Qualquer . . . . . . . 4', GRAN_FOOTER].join('\n'),
]);

/**
 * Apostila em layout antigo: sem bloco `CÓDIGO:`, e com o "S" de "Sumário"
 * desenhado como capitular separada, o que faz o texto sair como "S umário".
 *
 * O professor só pode ser achado pelo cabeçalho corrido, que repete
 * `<Disciplina>` / `<Título>` / `<Professor>` no topo de cada página.
 */
export const granLegacyLayout = context('01 - Layout Antigo.pdf', [
  [
    'OUTRA DISCIPLINA',
    'Título do Material Antigo',
    'Livro Eletrônico',
    'Outra Disciplina',
    'Título do Material Antigo',
    'Sicrano Pereira',
    'S umário',
    'Introdução ..................................... 2',
    'Resumo ......................................... 9',
    'www.grancursosonline.com.br',
  ].join('\n'),
  ['Corpo do material antigo com texto corrido.', 'www.grancursosonline.com.br'].join('\n'),
]);

/**
 * Caderno de questões: **página 1 sem texto** (capa em imagem) e sem capa
 * estruturada. O título real está no cabeçalho corrido da página seguinte —
 * é o caso que prova que o nome do arquivo não pode ser a fonte da verdade.
 */
export const granQuestionBook = context('4 NOME ERRADO do arquivo.pdf', [
  '',
  [
    'SUMÁRIO',
    'Coletânea de Questões Comentadas de Disciplina de Exemplo',
    'Primeiro Bloco . . . . . . . . . . . . . . . . . 4',
    'Segundo Bloco . . . . . . . . . . . . . . . . . 40',
    GRAN_FOOTER,
    '3 de 120',
  ].join('\n'),
  [
    ...Array.from(
      { length: 30 },
      (_, index) =>
        `${String(index + 1).padStart(3, '0')}. (BANCA/ÓRGÃO/2024) Enunciado da questão ${index + 1}.`,
    ),
    GRAN_FOOTER,
  ].join('\n'),
]);

/**
 * Resumo do "Concurseiro Fora da Caixa".
 *
 * A marca é desenhada com *letter-spacing*, então o texto extraído sai com um
 * espaço entre cada letra. Sem casamento tolerante a espaçamento, nenhum
 * arquivo do provedor é reconhecido e todos caem no adapter genérico.
 */
export const foraDaCaixaSummary = context('Disciplina de Exemplo.pdf', [
  [
    'Disciplina de Exemplo',
    'C o n c u r s e i r o F o r a d a C a i x a',
    'RESUMO',
    'DISCIPLINA DE EXEMPLO',
    'p o r C o n c u r s e i r o F o r a d a C a i x a',
    'Sumário',
    'Glossário de Siglas ............................ 2',
    'Conceitos Iniciais ............................. 3',
    'Aprofundamento ................................. 8',
  ].join('\n'),
  ['Corpo do resumo, em tópicos curtos.'].join('\n'),
]);

/** Documento oficial sem estrutura didática: deve cair no adapter genérico. */
export const officialDocument = context('Edital de Abertura 2024.pdf', [
  [
    'EDITAL DE ABERTURA Nº 1/2024',
    'O órgão torna pública a abertura das inscrições do concurso público.',
    '1. DAS DISPOSIÇÕES PRELIMINARES',
  ].join('\n'),
]);

/** PDF escaneado sem OCR: nenhum texto aproveitável. */
export const scannedDocument = context('Retificação do Edital.pdf', ['']);
