/**
 * Componente raiz: busca, filtros, resultados e barra de status.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Config, Facets, Filters, IndexProgress, SearchHit, Stats } from '@shared/types';
import { ResultCard } from './components/ResultCard';
import { FiltersPanel } from './components/Filters';

/**
 * Atraso entre a última tecla e o disparo da busca, em ms.
 *
 * Sem o atraso, cada tecla dispara uma chamada IPC que varre o índice — a
 * digitação engasga. 180 ms é curto o bastante para parecer instantâneo.
 */
const SEARCH_DEBOUNCE_MS = 180;

/** Formata número com separador de milhar pt-BR. */
function formatNumber(value: number): string {
  return value.toLocaleString('pt-BR');
}

/** Texto da barra de progresso conforme a fase da indexação. */
function progressLabel(progress: IndexProgress): string {
  switch (progress.phase) {
    case 'scanning':
      return 'Procurando PDFs…';
    case 'extracting':
      return `Lendo PDFs… ${progress.done}/${progress.total}${
        progress.current ? ` — ${progress.current}` : ''
      }`;
    case 'indexing':
      return 'Montando o índice…';
    case 'error':
      return `Erro: ${progress.message ?? 'desconhecido'}`;
    case 'done':
      return '';
  }
}

/**
 * Tela única do app: busca, filtros, resultados e barra de status.
 *
 * Todo o estado vive aqui — são poucos campos e um só fluxo, então um gerente
 * de estado externo custaria mais do que entregaria. A comunicação com o disco
 * passa exclusivamente por `window.studydex`, publicado pelo preload.
 */
export function App(): React.ReactElement {
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState<Filters>({});
  const [results, setResults] = useState<SearchHit[]>([]);
  const [facets, setFacets] = useState<Facets>({
    collections: [],
    subjects: [],
    authors: [],
    kinds: [],
  });
  const [stats, setStats] = useState<Stats | null>(null);
  const [config, setConfig] = useState<Config | null>(null);
  const [progress, setProgress] = useState<IndexProgress | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  /** Guarda o timer do debounce entre renderizações. */
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  /** Recarrega facetas, estatísticas e config — depois de cada indexação. */
  const reloadMetadata = useCallback(async () => {
    const [nextFacets, nextStats, nextConfig] = await Promise.all([
      window.studydex.getFacets(),
      window.studydex.getStats(),
      window.studydex.getConfig(),
    ]);
    setFacets(nextFacets);
    setStats(nextStats);
    setConfig(nextConfig);
  }, []);

  /** Executa a busca com os filtros atuais. */
  const runSearch = useCallback(async (text: string, active: Filters) => {
    try {
      setResults(await window.studydex.search(text, active));
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    }
  }, []);

  // Busca com debounce a cada mudança de consulta ou filtro.
  useEffect(() => {
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => void runSearch(query, filters), SEARCH_DEBOUNCE_MS);
    return () => {
      if (searchTimer.current) clearTimeout(searchTimer.current);
    };
  }, [query, filters, runSearch]);

  // Assina o progresso da indexação; refaz a busca quando ela termina, para
  // que materiais recém-indexados apareçam sem o usuário fazer nada.
  useEffect(() => {
    const unsubscribe = window.studydex.onProgress((next) => {
      setProgress(next.phase === 'done' ? null : next);
      if (next.phase === 'done') {
        void reloadMetadata();
        void runSearch(query, filters);
      }
    });
    return unsubscribe;
  }, [query, filters, runSearch, reloadMetadata]);

  // Carga inicial.
  useEffect(() => {
    void reloadMetadata();
  }, [reloadMetadata]);

  /** Abre o PDF, mostrando aviso se o arquivo não existir mais. */
  const open = useCallback(async (path: string) => {
    try {
      setNotice(null);
      await window.studydex.openFile(path);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    }
  }, []);

  const reveal = useCallback((path: string) => {
    void window.studydex.revealInFolder(path);
  }, []);

  const changeRoot = useCallback(async () => {
    const updated = await window.studydex.chooseRoot();
    if (updated) setConfig(updated);
  }, []);

  const indexing = progress !== null && progress.phase !== 'error';
  const percent =
    progress && progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0;

  return (
    <>
      <div className="toolbar">
        <div className="search-row">
          <input
            className="search-box"
            placeholder="Buscar por assunto, sigla, lei, autor… (ex.: ciclo de polícia, LAI, Tabela Price)"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            autoFocus
          />
          <button className="button" onClick={() => void changeRoot()} title={config?.root}>
            Pasta…
          </button>
          <button
            className="button"
            onClick={() => void window.studydex.reindex()}
            disabled={indexing}
            title="Descarta o cache e lê todos os PDFs de novo"
          >
            Reindexar
          </button>
        </div>

        <FiltersPanel facets={facets} value={filters} onChange={setFilters} />
      </div>

      <div className="results">
        {notice && <div className="empty error">{notice}</div>}

        {results.length === 0 && !indexing && (
          <div className="empty">
            {query
              ? `Nada encontrado para "${query}".`
              : stats?.materials
                ? 'Digite algo para buscar.'
                : 'Nenhum PDF indexado. Confira a pasta em "Pasta…".'}
          </div>
        )}

        {results.map((hit) => (
          <ResultCard key={hit.material.id} hit={hit} onOpen={open} onReveal={reveal} />
        ))}
      </div>

      <div className="statusbar">
        <span>
          {stats
            ? `${formatNumber(stats.materials)} materiais · ${formatNumber(stats.pages)} páginas · ` +
              `${formatNumber(stats.questions)} questões` +
              (stats.withoutText ? ` · ${stats.withoutText} sem texto` : '')
            : '—'}
        </span>

        {progress && (
          <>
            <span className={progress.phase === 'error' ? 'error' : ''}>
              {progressLabel(progress)}
            </span>
            {progress.phase === 'extracting' && (
              <span className="progress-track">
                <span className="progress-fill" style={{ width: `${percent}%` }} />
              </span>
            )}
          </>
        )}

        {!progress && results.length > 0 && <span>{results.length} resultados</span>}
      </div>
    </>
  );
}
