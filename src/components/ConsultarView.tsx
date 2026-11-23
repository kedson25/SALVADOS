import { useCallback, useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Printer, RotateCcw, Search } from 'lucide-react';
import { api } from '../lib/api.ts';
import type { EscopoDados, GaylordComContagem, PacoteSemid, StatusPacote } from '../types/ssp21.ts';
import { formatDateTimePt, PacoteStatusBadge } from './StatusText.tsx';

interface ConsultarViewProps {
  scope: EscopoDados;
  refreshTick: number;
  gaylords: GaylordComContagem[];
  operadores: Array<{ id: string; nome: string }>;
  onSelectPacote: (pacote: PacoteSemid) => void;
  onPrintSingle: (pacote: PacoteSemid) => void;
}

export function ConsultarView({
  scope,
  refreshTick,
  gaylords,
  operadores,
  onSelectPacote,
  onPrintSingle,
}: ConsultarViewProps) {
  const [q, setQ] = useState('');
  const [gaylordId, setGaylordId] = useState('');
  const [operadorId, setOperadorId] = useState('');
  const [status, setStatus] = useState<StatusPacote | ''>('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [page, setPage] = useState(1);

  const [items, setItems] = useState<PacoteSemid[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchPacotes = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getPacotes({
        q: q.trim() || undefined,
        gaylordId: gaylordId || undefined,
        operadorId: operadorId || undefined,
        status: status || undefined,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
        scope,
        page,
        pageSize: 25,
      });
      setItems(res.items);
      setTotal(res.total);
      setTotalPages(res.totalPages);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao consultar salvados.');
    } finally {
      setLoading(false);
    }
  }, [q, gaylordId, operadorId, status, dateFrom, dateTo, scope, page]);

  useEffect(() => {
    fetchPacotes();
  }, [fetchPacotes, refreshTick]);

  const handleReset = () => {
    setQ('');
    setGaylordId('');
    setOperadorId('');
    setStatus('');
    setDateFrom('');
    setDateTo('');
    setPage(1);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Consultar Salvados</h2>
          <p className="text-xs text-slate-600 mt-0.5">
            Pesquise por SEMID, produto, Gaylord, operador ou data e inspecione detalhes completos
          </p>
        </div>
        <span className="text-xs font-mono text-slate-600 tabular-nums">
          {total} registro(s) encontrado(s)
        </span>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
          <div className="lg:col-span-2">
            <label className="block text-xs text-slate-500 mb-1">
              Buscar SEMID, descrição ou código
            </label>
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={q}
                onChange={(e) => {
                  setQ(e.target.value);
                  setPage(1);
                }}
                placeholder="Ex.: SEMID_SSP21_5136 ou Celular"
                className="w-full pl-9 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs text-slate-500 mb-1">Gaylord</label>
            <select
              value={gaylordId}
              onChange={(e) => {
                setGaylordId(e.target.value);
                setPage(1);
              }}
              className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
            >
              <option value="">Todos</option>
              <option value="SEM_GAYLORD">Sem Gaylord (Aguardando)</option>
              {gaylords.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.codigo}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs text-slate-500 mb-1">Operador</label>
            <select
              value={operadorId}
              onChange={(e) => {
                setOperadorId(e.target.value);
                setPage(1);
              }}
              className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
            >
              <option value="">Todos</option>
              {operadores.map((op) => (
                <option key={op.id} value={op.id}>
                  {op.nome}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs text-slate-500 mb-1">Status</label>
            <select
              value={status}
              onChange={(e) => {
                setStatus(e.target.value as StatusPacote | '');
                setPage(1);
              }}
              className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
            >
              <option value="">Todos</option>
              <option value="ARMAZENADO">Armazenado</option>
              <option value="AGUARDANDO">Aguardando</option>
              <option value="CANCELADO">Cancelado</option>
            </select>
          </div>

          <div>
            <label className="block text-xs text-slate-500 mb-1">Data inicial / final</label>
            <div className="flex items-center gap-1">
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => {
                  setDateFrom(e.target.value);
                  setPage(1);
                }}
                className="w-1/2 px-1.5 py-1.5 text-[11px] border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
              <input
                type="date"
                value={dateTo}
                onChange={(e) => {
                  setDateTo(e.target.value);
                  setPage(1);
                }}
                className="w-1/2 px-1.5 py-1.5 text-[11px] border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>
          </div>
        </div>

        {(q || gaylordId || operadorId || status || dateFrom || dateTo) && (
          <div className="flex justify-end">
            <button
              type="button"
              onClick={handleReset}
              className="inline-flex items-center gap-1 text-xs text-slate-600 hover:text-slate-900"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Limpar pesquisa</span>
            </button>
          </div>
        )}
      </div>

      {error && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-xs text-red-800">
          {error}
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <th className="py-3 px-4">SEMID</th>
                <th className="py-3 px-4">Produto</th>
                <th className="py-3 px-4">Qtd</th>
                <th className="py-3 px-4">Gaylord</th>
                <th className="py-3 px-4">Operador</th>
                <th className="py-3 px-4">Cadastro</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Etiqueta</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {loading && items.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-slate-500">
                    Carregando salvados...
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-slate-500">
                    Nenhum pacote encontrado para os filtros informados.
                  </td>
                </tr>
              ) : (
                items.map((p) => (
                  <tr
                    key={p.id}
                    onClick={() => onSelectPacote(p)}
                    className="hover:bg-slate-50 cursor-pointer transition-colors"
                  >
                    <td className="py-2.5 px-4 font-mono font-bold text-slate-900 whitespace-nowrap">
                      {p.semid}
                      {p.isDemo && (
                        <span className="ml-2 text-[10px] font-sans font-semibold text-amber-700">
                          DEMO
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-slate-800 max-w-xs">
                      <div className="font-medium truncate">{p.descricao}</div>
                      {p.categoria && (
                        <div className="text-[11px] text-slate-400">{p.categoria}</div>
                      )}
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-slate-700">
                      {p.quantidade}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-800 whitespace-nowrap">
                      {p.gaylord_codigo ?? '—'}
                    </td>
                    <td className="py-2.5 px-4 text-slate-700 whitespace-nowrap">
                      {p.criado_por_nome}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-500 tabular-nums whitespace-nowrap">
                      {formatDateTimePt(p.criado_em)}
                    </td>
                    <td className="py-2.5 px-4 whitespace-nowrap">
                      <PacoteStatusBadge status={p.status} />
                    </td>
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onPrintSingle(p);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 hover:text-slate-950 bg-slate-100 hover:bg-slate-200 rounded transition-colors"
                        title="Imprimir etiqueta"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        <span>Imprimir</span>
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Paginação */}
        <div className="px-4 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between text-xs text-slate-600">
          <span className="tabular-nums">
            Página {page} de {totalPages}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="inline-flex items-center gap-1 px-2.5 py-1 bg-white border border-slate-300 rounded disabled:opacity-40 hover:bg-slate-100"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span>Anterior</span>
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="inline-flex items-center gap-1 px-2.5 py-1 bg-white border border-slate-300 rounded disabled:opacity-40 hover:bg-slate-100"
            >
              <span>Próxima</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
