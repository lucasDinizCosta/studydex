/**
 * Seletores de filtro: coleção, disciplina, autor e tipo.
 *
 * As opções vêm das facetas calculadas pelo processo principal — ou seja, só
 * aparecem valores que realmente existem no acervo. Não há lista fixa no
 * código, então uma coleção nova aparece aqui sozinha depois da indexação.
 */
import type { Facets, Filters, MaterialKind } from '@shared/types';

/** Rótulos legíveis dos tipos, para o seletor. */
const KIND_LABEL: Record<MaterialKind, string> = {
  coursebook: 'Apostilas',
  questions: 'Questões',
  summary: 'Resumos',
  document: 'Documentos',
  unknown: 'Não classificados',
};

/** Propriedades de {@link FiltersPanel}. */
export interface FiltersPanelProps {
  facets: Facets;
  value: Filters;
  onChange: (filters: Filters) => void;
}

/**
 * Painel de filtros.
 *
 * Cada seletor usa string vazia como "sem filtro", convertida para `undefined`
 * no objeto de filtros — é o que o motor de busca espera para não restringir.
 */
export function FiltersPanel({ facets, value, onChange }: FiltersPanelProps): React.ReactElement {
  /** Atualiza um campo, tratando string vazia como ausência de filtro. */
  const update = <K extends keyof Filters>(field: K, raw: string): void => {
    onChange({ ...value, [field]: raw === '' ? undefined : (raw as Filters[K]) });
  };

  const hasFilter = Object.values(value).some(Boolean);

  return (
    <div className="filters">
      <select
        value={value.collection ?? ''}
        onChange={(event) => update('collection', event.target.value)}
        title="Filtrar pela pasta de primeiro nível"
      >
        <option value="">Todas as coleções</option>
        {facets.collections.map((collection) => (
          <option key={collection} value={collection}>
            {collection}
          </option>
        ))}
      </select>

      <select
        value={value.subject ?? ''}
        onChange={(event) => update('subject', event.target.value)}
        title="Filtrar pela disciplina declarada no PDF"
      >
        <option value="">Todas as disciplinas</option>
        {facets.subjects.map((subject) => (
          <option key={subject} value={subject}>
            {subject}
          </option>
        ))}
      </select>

      <select
        value={value.author ?? ''}
        onChange={(event) => update('author', event.target.value)}
        title="Filtrar por autor ou professor"
      >
        <option value="">Todos os autores</option>
        {facets.authors.map((author) => (
          <option key={author} value={author}>
            {author}
          </option>
        ))}
      </select>

      <select
        value={value.kind ?? ''}
        onChange={(event) => update('kind', event.target.value)}
        title="Filtrar pela natureza do material"
      >
        <option value="">Todos os tipos</option>
        {facets.kinds.map((kind) => (
          <option key={kind} value={kind}>
            {KIND_LABEL[kind]}
          </option>
        ))}
      </select>

      {hasFilter && (
        <button className="button" onClick={() => onChange({})} title="Remover todos os filtros">
          Limpar filtros
        </button>
      )}
    </div>
  );
}
