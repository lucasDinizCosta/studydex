/**
 * Contrato dos adapters de provedor.
 *
 * Cada provedor de material formata seus PDFs de um jeito, e um acervo real
 * costuma misturar várias naturezas. Em vez de um parser gigante cheio de
 * `if`, cada formato ganha um adapter que sabe reconhecer e ler o seu.
 * Acrescentar um provedor novo = criar um arquivo e registrá-lo na lista.
 */
import type { MaterialKind } from '@shared/types';

/** O que um adapter consegue dizer sobre o PDF. Tudo opcional exceto o tipo. */
export interface ExtractedMetadata {
  kind: MaterialKind;
  title?: string;
  subject?: string;
  author?: string;
  publisher?: string;
  topics?: string[];
  questionCount?: number;
}

/** Dados que o indexador entrega ao adapter. */
export interface AdapterContext {
  /** Texto completo do PDF. */
  text: string;
  /** Texto por página — alguns adapters só olham as primeiras. */
  pages: string[];
  /** Nome do arquivo, usado pelo adapter genérico como último recurso. */
  fileName: string;
}

/** Um adapter de provedor. */
export interface Adapter {
  /** Nome para diagnóstico e log. */
  name: string;
  /**
   * Decide se este adapter reconhece o PDF. Deve ser barato: roda para todo
   * arquivo até alguém aceitar.
   */
  matches(context: AdapterContext): boolean;
  /** Extrai o que conseguir. Só é chamado se `matches` devolveu `true`. */
  extract(context: AdapterContext): ExtractedMetadata;
}
