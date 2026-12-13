/**
 * Cartão de um resultado de busca.
 */
import type { SearchHit, MaterialKind } from '@shared/types';
import { splitHighlight } from '@shared/highlightMarker';

/** Rótulos legíveis para os tipos de material. */
const KIND_LABEL: Record<MaterialKind, string> = {
  coursebook: 'apostila',
  questions: 'questões',
  summary: 'resumo',
  document: 'documento',
  unknown: '—',
};

/**
 * Renderiza o trecho do texto com o termo encontrado destacado.
 *
 * O motor de busca delimita o acerto com o marcador invisível de
 * `shared/highlightMarker.ts`, não com HTML. Aqui o texto é fatiado por esse
 * marcador e os pedaços entram como nós React — então conteúdo vindo do PDF
 * nunca é interpretado como marcação. É o que evita injeção de HTML a partir
 * de um PDF estranho ou malicioso.
 *
 * @param snippet Texto com os marcadores de destaque.
 */
function HighlightedSnippet({ snippet }: { snippet: string }): React.ReactElement {
  const parts = splitHighlight(snippet);
  return (
    <div className="card-snippet">
      {parts.map((part, index) =>
        // Índices ímpares são o conteúdo entre os marcadores: o acerto.
        index % 2 === 1 ? <mark key={index}>{part}</mark> : <span key={index}>{part}</span>,
      )}
    </div>
  );
}

/** Propriedades de {@link ResultCard}. */
export interface ResultCardProps {
  hit: SearchHit;
  /** Abre o PDF no leitor padrão. */
  onOpen: (path: string) => void;
  /** Abre o explorador com o arquivo selecionado. */
  onReveal: (path: string) => void;
}

/**
 * Um resultado da busca.
 *
 * Mostra o **título real extraído do PDF**, não o nome do arquivo, e logo
 * abaixo o caminho relativo — porque o título sozinho é ambíguo: coleções
 * diferentes costumam ter materiais homônimos, e a mesma disciplina aparece
 * como apostila, resumo e caderno de questões.
 */
export function ResultCard({ hit, onOpen, onReveal }: ResultCardProps): React.ReactElement {
  const material = hit.material;

  // Caminho relativo à raiz configurada: coleção, subpastas e nome do arquivo.
  // O caminho absoluto fica no tooltip, para quando for preciso o completo.
  const relativePath = [material.collection, ...material.subfolders, material.fileName].join(' \\ ');

  return (
    <div
      className="card"
      onDoubleClick={() => onOpen(material.path)}
      title="Clique duas vezes para abrir"
    >
      <p className="card-title">{material.title}</p>

      <div className="card-path" title={material.path}>
        {relativePath}
      </div>

      <div className="card-meta">
        <span className="badge">{KIND_LABEL[material.kind]}</span>
        {material.subject && <span>{material.subject}</span>}
        {material.author && <span>· {material.author}</span>}
        <span>· {material.pageCount} pág.</span>
        {material.questionCount > 0 && <span>· {material.questionCount} questões</span>}
        {material.hasNoText && <span className="error">· sem texto (escaneado)</span>}
      </div>

      {material.description && <p className="card-description">{material.description}</p>}

      {hit.snippet && <HighlightedSnippet snippet={hit.snippet} />}

      {material.topics.length > 0 && (
        <div className="card-topics">{material.topics.slice(0, 8).join(' · ')}</div>
      )}

      <div className="card-actions">
        <button className="button button-primary" onClick={() => onOpen(material.path)}>
          Abrir PDF
        </button>
        <button className="button" onClick={() => onReveal(material.path)}>
          Abrir pasta
        </button>
      </div>
    </div>
  );
}
