import { useCallback, useEffect, useState } from 'react';
import { Filter, PackagePlus, RefreshCw, RotateCcw } from 'lucide-react';
import { api } from '../lib/api.ts';
import type {
  DashboardResponse,
  EscopoDados,
  GaylordComContagem,
  PacoteSemid,
  StatusPacote,
} from '../types/ssp21.ts';
import { formatDateTimePt, GaylordStatusBadge, PacoteStatusBadge } from './StatusText.tsx';

interface DashboardViewProps {
  scope: EscopoDados;
  refreshTick: number;
  gaylords: GaylordComContagem[];
  operadores: Array<{ id: string; nome: string }>;
  onSelectPacote: (pacote: PacoteSemid) => void;
  onSelectGaylord: (gaylordId: string) => void;
  onGoToRegistrar: () => void;
}

export function DashboardView({
  scope,
  refreshTick,
  gaylords,
  operadores,
  onSelectPacote,
  onSelectGaylord,
  onGoToRegistrar,
}: DashboardViewProps) {
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [operadorId, setOperadorId] = useState('');
  const [gaylordId, setGaylordId] = useState('');
  const [status, setStatus] = useState<StatusPacote | ''>('');
  const [data, setData] = useState<DashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getDashboard({
        scope,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
        operadorId: operadorId || undefined,
        gaylordId: gaylordId || undefined,
        status: status || undefined,
      });
      setData(res);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao carregar indicadores.');
    } finally {
      setLoading(false);
    }
  }, [scope, dateFrom, dateTo, operadorId, gaylordId, status]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard, refreshTick]);

  const resetFilters = () => {
    setDateFrom('');
    setDateTo('');
    setOperadorId('');
    setGaylordId('');
    setStatus('');
  };

  const maxDaily = Math.max(1, ...(data?.evolucao_diaria.map((d) => d.total) ?? [1]));
  const maxGaylordCount = Math.max(
    1,
    ...(data?.pacotes_por_gaylord.map((g) => g.quantidade_pacotes) ?? [1])
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Painel Operacional</h2>
          <p className="text-xs text-slate-600 mt-0.5">
            Indicadores de pacotes SEMID, alocação em Gaylords e produtividade da equipe
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={loadDashboard}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Atualizar</span>
          </button>
          <button
            type="button"
            onClick={onGoToRegistrar}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap"
          >
            <PackagePlus className="w-4 h-4" />
            <span>Registrar Salvado</span>
          </button>
        </div>
      </div>

      {/* Filtros operacionais */}
      <div className="bg-white border border-slate-200 rounded-xl p-4">
        <div className="flex items-center justify-between gap-3 mb-3">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700">
            <Filter className="w-3.5 h-3.5" />
            <span>Filtros do Painel</span>
          </span>
          {(dateFrom || dateTo || operadorId || gaylordId || status) && (
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Limpar filtros</span>
            </button>
          )}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <div>
            <label className="block text-xs text-slate-500 mb-1">Data inicial</label>
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">Data final</label>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">Operador</label>
            <select
              value={operadorId}
              onChange={(e) => setOperadorId(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
            >
              <option value="">Todos os operadores</option>
              {operadores.map((op) => (
                <option key={op.id} value={op.id}>
                  {op.nome}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">Gaylord</label>
            <select
              value={gaylordId}
              onChange={(e) => setGaylordId(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
            >
              <option value="">Todos os Gaylords</option>
              {gaylords.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.codigo} ({g.status})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">Status do pacote</label>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as StatusPacote | '')}
              className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
            >
              <option value="">Todos os status</option>
              <option value="ARMAZENADO">Armazenado</option>
              <option value="AGUARDANDO">Aguardando armazenamento</option>
              <option value="CANCELADO">Cancelado</option>
            </select>
          </div>
        </div>
      </div>

      {error && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-xs text-red-800">
          {error}
        </div>
      )}

      {/* KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Total de pacotes SEMID</div>
          <div className="mt-2 text-3xl font-bold font-mono tabular-nums text-slate-900">
            {loading && !data ? '—' : data?.kpis.total_pacotes ?? 0}
          </div>
          <div className="mt-2 text-xs text-slate-500 tabular-nums">
            {data?.kpis.pacotes_armazenados ?? 0} armazenados · {data?.kpis.pacotes_cancelados ?? 0} cancelados
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Pacotes registrados hoje</div>
          <div className="mt-2 text-3xl font-bold font-mono tabular-nums text-emerald-700">
            {loading && !data ? '—' : data?.kpis.pacotes_hoje ?? 0}
          </div>
          <div className="mt-2 text-xs text-slate-500">
            Sincronização automática em tempo real
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Gaylords cadastrados</div>
          <div className="mt-2 text-3xl font-bold font-mono tabular-nums text-slate-900">
            {loading && !data ? '—' : data?.kpis.total_gaylords ?? 0}
          </div>
          <div className="mt-2 text-xs text-slate-600 tabular-nums">
            {data?.kpis.gaylords_abertos ?? 0} abertos · {data?.kpis.gaylords_fechados ?? 0} fechados ·{' '}
            {data?.kpis.gaylords_arquivados ?? 0} arquivados
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Aguardando armazenamento</div>
          <div className="mt-2 text-3xl font-bold font-mono tabular-nums text-amber-700">
            {loading && !data ? '—' : data?.kpis.pacotes_aguardando ?? 0}
          </div>
          <div className="mt-2 text-xs text-slate-500">
            Pacotes ainda não vinculados a um Gaylord
          </div>
        </div>
      </div>

      {/* Gráficos: Evolução diária e Pacotes por Gaylord */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Evolução diária dos cadastros</h3>
              <p className="text-xs text-slate-500">Volume diário de pacotes SEMID registrados</p>
            </div>
            <span className="text-xs font-mono text-slate-500 tabular-nums">
              Últimos {data?.evolucao_diaria.length ?? 0} dias com registro
            </span>
          </div>

          {!data || data.evolucao_diaria.length === 0 ? (
            <div className="h-48 flex items-center justify-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-lg">
              Nenhum registro encontrado para o período selecionado.
            </div>
          ) : (
            <div className="h-52 flex items-end gap-2 pt-4 pb-1 border-b border-slate-200">
              {data.evolucao_diaria.map((point) => {
                const pct = Math.max(8, Math.round((point.total / maxDaily) * 100));
                const shortDate = point.data.slice(5).split('-').reverse().join('/');
                return (
                  <div
                    key={point.data}
                    className="flex-1 flex flex-col items-center justify-end h-full min-w-[28px] group"
                  >
                    <span className="text-[11px] font-mono font-semibold text-slate-700 mb-1 tabular-nums">
                      {point.total}
                    </span>
                    <div
                      className="w-full max-w-[40px] bg-slate-900 group-hover:bg-slate-700 rounded-t transition-colors"
                      style={{ height: `${pct}%` }}
                      title={`${shortDate}: ${point.total} pacote(s)`}
                    />
                    <span className="text-[11px] font-mono text-slate-500 mt-1.5 tabular-nums">
                      {shortDate}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <h3 className="text-sm font-bold text-slate-900 mb-1">Operadores com mais registros</h3>
          <p className="text-xs text-slate-500 mb-4">Produtividade acumulada e diária</p>

          {!data || data.operadores_ranking.length === 0 ? (
            <p className="text-xs text-slate-500 py-8 text-center">
              Sem registros de operadores no filtro atual.
            </p>
          ) : (
            <div className="divide-y divide-slate-100">
              {data.operadores_ranking.slice(0, 6).map((op, index) => (
                <div key={op.operador_id} className="py-2.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900 truncate">
                      {index + 1}. {op.operador_nome}
                    </div>
                    <div className="text-[11px] text-slate-500 tabular-nums">
                      Hoje: {op.total_hoje} pacote(s)
                    </div>
                  </div>
                  <div className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                    {op.total_pacotes}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Quantidade por Gaylord + Últimos pacotes */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <h3 className="text-sm font-bold text-slate-900 mb-1">Pacotes por Gaylord</h3>
          <p className="text-xs text-slate-500 mb-4">
            Clique em um Gaylord para inspecionar os pacotes armazenados
          </p>

          {!data || data.pacotes_por_gaylord.length === 0 ? (
            <p className="text-xs text-slate-500 py-8 text-center">
              Nenhum Gaylord encontrado para os filtros aplicados.
            </p>
          ) : (
            <div className="space-y-3 max-h-80 overflow-y-auto pr-1">
              {data.pacotes_por_gaylord.map((g) => {
                const widthPct = Math.max(
                  4,
                  Math.round((g.quantidade_pacotes / maxGaylordCount) * 100)
                );
                return (
                  <button
                    key={g.gaylord_id}
                    type="button"
                    onClick={() => onSelectGaylord(g.gaylord_id)}
                    className="w-full text-left p-2.5 rounded-lg hover:bg-slate-50 border border-slate-100 transition-colors"
                  >
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-bold text-slate-900">
                          {g.codigo}
                        </span>
                        <GaylordStatusBadge status={g.status} />
                      </div>
                      <span className="font-mono text-xs font-semibold text-slate-700 tabular-nums">
                        {g.quantidade_pacotes} pct · {g.quantidade_itens} un
                      </span>
                    </div>
                    <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-slate-900 rounded-full"
                        style={{ width: `${widthPct}%` }}
                      />
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <h3 className="text-sm font-bold text-slate-900 mb-1">Últimos pacotes registrados</h3>
          <p className="text-xs text-slate-500 mb-4">
            Clique em qualquer linha para abrir detalhes e imprimir etiqueta
          </p>

          {!data || data.ultimos_pacotes.length === 0 ? (
            <p className="text-xs text-slate-500 py-8 text-center">
              Nenhum pacote registrado ainda.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                    <th className="py-2 pr-3">SEMID</th>
                    <th className="py-2 pr-3">Produto</th>
                    <th className="py-2 pr-3">Gaylord</th>
                    <th className="py-2 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {data.ultimos_pacotes.map((p) => (
                    <tr
                      key={p.id}
                      onClick={() => onSelectPacote(p)}
                      className="hover:bg-slate-50 cursor-pointer transition-colors"
                    >
                      <td className="py-2.5 pr-3 font-mono font-semibold text-slate-900 whitespace-nowrap">
                        {p.semid}
                      </td>
                      <td className="py-2.5 pr-3 text-slate-700 max-w-[180px] truncate">
                        {p.descricao}
                        <div className="text-[11px] text-slate-400 tabular-nums">
                          {p.criado_por_nome} · {formatDateTimePt(p.criado_em)}
                        </div>
                      </td>
                      <td className="py-2.5 pr-3 font-mono text-slate-700 whitespace-nowrap">
                        {p.gaylord_codigo ?? '—'}
                      </td>
                      <td className="py-2.5 text-right whitespace-nowrap">
                        <PacoteStatusBadge status={p.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
