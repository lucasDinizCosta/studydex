/**
 * Tipos compartilhados entre os três processos (main, preload, renderer).
 *
 * Este arquivo é o contrato do app. Qualquer mudança aqui afeta os três lados,
 * então o TypeScript vai apontar o que quebrou — é de propósito.
 */

/** Natureza do material, decidida pelo adapter que reconheceu o PDF. */
export type MaterialKind =
  /** Apostila teórica, o material didático completo de uma disciplina. */
  | 'coursebook'
  /** Caderno de questões comentadas. */
  | 'questions'
  /** Resumo ou esquematizado. */
  | 'summary'
  /** Documento oficial: edital, retificação, gabarito, anexo. */
  | 'document'
  /** Não foi possível classificar. */
  | 'unknown';

/**
 * Um material indexado. É o registro que vai para o cache, para o índice de
 * busca e para a tela.
 *
 * Os campos estão agrupados por procedência, e essa distinção é importante na
 * manutenção: o que é extraído sai do PDF e é confiável; o que é derivado é
 * calculado; o que é editorial foi escrito à mão e pode estar incompleto.
 */
export interface Material {
  // ---- derivados (calculados na indexação) ----

  /** Identificador estável: hash do caminho absoluto. Chave do cache. */
  id: string;
  /** Caminho absoluto do PDF em disco. */
  path: string;
  /** Nome do arquivo, sem diretório. */
  fileName: string;
  /**
   * Coleção a que o material pertence: nome da primeira pasta abaixo da raiz
   * configurada. Com a raiz na Área de Trabalho, um arquivo em `PRF/x.pdf`
   * resulta na coleção `PRF`.
   */
  collection: string;
  /** Pastas entre a coleção e o arquivo, para exibir a localização. */
  subfolders: string[];
  /** Tamanho do arquivo em bytes. Compõe a chave de invalidação do cache. */
  size: number;
  /** mtime em epoch ms. Compõe a chave de invalidação do cache. */
  modifiedAt: number;
  /** Número de páginas do PDF. */
  pageCount: number;
  /**
   * `true` quando o PDF não rendeu texto algum (escaneado sem OCR).
   * O material continua listado — só não é encontrável pelo conteúdo.
   */
  hasNoText: boolean;

  // ---- extraídos do PDF pelo adapter ----

  /** Natureza do material. */
  kind: MaterialKind;
  /**
   * Título real, lido de dentro do PDF. Cai para o nome do arquivo apenas
   * quando o adapter genérico não acha nada melhor.
   *
   * Vale mais que o nome do arquivo: um arquivo chamado
   * `4 DIREITO Adiministrativo.pdf` pode ser, por dentro, um caderno de
   * questões com outro título inteiramente.
   */
  title: string;
  /** Disciplina declarada no PDF, quando existe. */
  subject?: string;
  /** Professor ou autor, quando o PDF declara. */
  author?: string;
  /** Provedor reconhecido pelo adapter. */
  publisher?: string;
  /** Tópicos do sumário, na ordem em que aparecem. */
  topics: string[];
  /** Leis citadas no texto, detectadas por regex. Indicativo, não exaustivo. */
  citedLaws: string[];
  /** Quantidade de questões no padrão `NNN. (BANCA/ÓRGÃO/ANO)`. */
  questionCount: number;

  // ---- editorial (opcional, vindo de sidecar) ----

  /**
   * Descrição de uma linha. Preenchida a partir de um `_busca/catalogo.json`
   * na pasta, quando existir.
   */
  description?: string;
}

/** Resultado de uma busca, com o material e o contexto do acerto. */
export interface SearchHit {
  material: Material;
  /** Pontuação combinada. Maior é mais relevante. */
  score: number;
  /** Campos onde o termo bateu. Ex.: `['title', 'topics']`. */
  matchedFields: string[];
  /**
   * Trecho do texto integral ao redor da primeira ocorrência, com o termo
   * delimitado pelos marcadores de `highlight()` (ver `shared/highlightMarker.ts`)
   * para o renderer destacar sem risco de injeção de HTML.
   */
  snippet?: string;
}

/** Progresso da indexação, emitido do main para o renderer. */
export interface IndexProgress {
  phase: 'scanning' | 'extracting' | 'indexing' | 'done' | 'error';
  /** Arquivos já processados nesta rodada. */
  done: number;
  /** Total a processar nesta rodada (só os novos ou alterados). */
  total: number;
  /** Nome do arquivo em processamento, para mostrar na barra. */
  current?: string;
  /** Preenchido quando `phase === 'error'`. */
  message?: string;
}

/** Configuração persistida em `userData/config.json`. */
export interface Config {
  /**
   * Pasta raiz varrida em busca de PDFs. Começa na Área de Trabalho do
   * usuário e pode ser trocada pela interface, sem migração.
   */
  root: string;
  /** Nomes de pasta ignorados na varredura, em qualquer nível. */
  ignore: string[];
}

/** Filtros da tela de busca. Campo ausente significa "não filtrar". */
export interface Filters {
  collection?: string;
  subject?: string;
  author?: string;
  kind?: MaterialKind;
}

/** Valores disponíveis para montar os seletores de filtro. */
export interface Facets {
  collections: string[];
  subjects: string[];
  authors: string[];
  kinds: MaterialKind[];
}

/** Resumo do acervo, para a barra de status. */
export interface Stats {
  materials: number;
  pages: number;
  questions: number;
  withoutText: number;
}

/**
 * API exposta ao renderer pelo preload via `contextBridge`.
 *
 * Toda comunicação com o sistema de arquivos passa por aqui: o renderer roda
 * sem `nodeIntegration`, então não tem acesso direto a `fs` nem a `shell`.
 */
export interface StudydexAPI {
  /** Busca por texto, opcionalmente filtrada. Consulta vazia lista tudo. */
  search(query: string, filters?: Filters): Promise<SearchHit[]>;
  /** Abre o PDF no leitor padrão do sistema. */
  openFile(path: string): Promise<void>;
  /** Abre o explorador de arquivos com o item já selecionado. */
  revealInFolder(path: string): Promise<void>;
  /** Força reindexação completa, descartando o cache. */
  reindex(): Promise<void>;
  /** Lê a configuração atual. */
  getConfig(): Promise<Config>;
  /** Abre o diálogo de pasta e, se confirmado, troca a raiz e reindexa. */
  chooseRoot(): Promise<Config | null>;
  /** Valores para os seletores de filtro. */
  getFacets(): Promise<Facets>;
  /** Resumo do acervo. */
  getStats(): Promise<Stats>;
  /** Assina o progresso da indexação. Devolve a função para cancelar a assinatura. */
  onProgress(callback: (progress: IndexProgress) => void): () => void;
}
