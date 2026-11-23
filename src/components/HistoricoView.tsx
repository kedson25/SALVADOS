import { useCallback, useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Lock, Search } from 'lucide-react';
import { api } from '../lib/api.ts';
import type { EscopoDados, HistoricoMovimentacao } from '../types/ssp21.ts';
import { formatActionLabel, formatDateTimePt } from './StatusText.tsx';

interface HistoricoViewProps {
  scope: EscopoDados;
  refreshTick: number;
  operadores: Array<{ id: string; nome: string }>;
}

export function HistoricoView({ scope, refreshTick, operadores }: HistoricoViewProps) {
  const [entidade, setEntidade] = useState('');
  const [acao, setAcao] = useState('');
  const [identificador, setIdentificador] = useState('');
  const [operadorId, setOperadorId] = useState('');
  const [page, setPage] = useState(1);

  const [items, setItems] = useState<HistoricoMovimentacao[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);

  const loadHistory = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getHistorico({
        entidade: entidade || undefined,
        acao: acao || undefined,
        identificador: identificador.trim() || undefined,
        operadorId: operadorId || undefined,
        scope,
        page,
        pageSize: 30,
      });
      setItems(res.items);
      setTotal(res.total);
      setTotalPages(res.totalPages);
    } finally {
      setLoading(false);
    }
  }, [entidade, acao, identificador, operadorId, scope, page]);

  useEffect(() => {
    loadHistory();
  }, [loadHistory, refreshTick]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Histórico e Auditoria</h2>
          <p className="text-xs text-slate-600 mt-0.5">
            Trilha imutável de todas as criações, vinculações, transferências, fechamentos e
            cancelamentos
          </p>
        </div>
        <span className="inline-flex items-center gap-1.5 text-xs text-slate-600">
          <Lock className="w-3.5 h-3.5" />
          <span className="tabular-nums">{total} evento(s) auditado(s)</span>
        </span>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div>
          <label className="block text-xs text-slate-500 mb-1">Identificador</label>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={identificador}
              onChange={(e) => {
                setIdentificador(e.target.value);
                setPage(1);
              }}
              placeholder="SEMID_SSP21_... ou G..."
              className="w-full pl-8 pr-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs text-slate-500 mb-1">Entidade</label>
          <select
            value={entidade}
            onChange={(e) => {
              setEntidade(e.target.value);
              setPage(1);
            }}
            className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
          >
            <option value="">Todas</option>
            <option value="PACOTE">Pacotes</option>
            <option value="GAYLORD">Gaylords</option>
            <option value="USUARIO">Usuários</option>
            <option value="SISTEMA">Sistema</option>
          </select>
        </div>

        <div>
          <label className="block text-xs text-slate-500 mb-1">Ação</label>
          <select
            value={acao}
            onChange={(e) => {
              setAcao(e.target.value);
              setPage(1);
            }}
            className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
          >
            <option value="">Todas</option>
            <option value="CRIACAO_PACOTE">Criação de pacote</option>
            <option value="ALTERACAO_PACOTE">Alteração de cadastro</option>
            <option value="CRIACAO_GAYLORD">Criação de Gaylord</option>
            <option value="VINCULACAO_SEMID">Vinculação de SEMID</option>
            <option value="TRANSFERENCIA_GAYLORD">Transferência de Gaylord</option>
            <option value="FECHAMENTO_GAYLORD">Fechamento de Gaylord</option>
            <option value="REABERTURA_GAYLORD">Reabertura de Gaylord</option>
            <option value="CANCELAMENTO_PACOTE">Cancelamento de cadastro</option>
            <option value="IMPORTACAO_PLANILHA">Importação de planilha</option>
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
            className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
          >
            <option value="">Todos</option>
            {operadores.map((o) => (
              <option key={o.id} value={o.id}>
                {o.nome}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <th className="py-3 px-4">Data / Hora</th>
                <th className="py-3 px-4">Ação</th>
                <th className="py-3 px-4">Identificador</th>
                <th className="py-3 px-4">Operador</th>
                <th className="py-3 px-4">Valores Anteriores</th>
                <th className="py-3 px-4">Novos Valores</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading && items.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-slate-500">
                    Carregando auditoria...
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-slate-500">
                    Nenhum evento registrado para estes filtros.
                  </td>
                </tr>
              ) : (
                items.map((h) => (
                  <tr key={h.id} className="align-top hover:bg-slate-50">
                    <td className="py-2.5 px-4 font-mono text-slate-500 tabular-nums whitespace-nowrap">
                      {formatDateTimePt(h.criado_em)}
                    </td>
                    <td className="py-2.5 px-4 font-medium text-slate-900 whitespace-nowrap">
                      {formatActionLabel(h.acao)}
                    </td>
                    <td className="py-2.5 px-4 font-mono font-bold text-slate-900 whitespace-nowrap">
                      {h.identificador}
                    </td>
                    <td className="py-2.5 px-4 text-slate-700 whitespace-nowrap">
                      {h.operador_nome}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-[11px] text-slate-500 max-w-xs break-all">
                      {h.dados_anteriores ? JSON.stringify(h.dados_anteriores) : '—'}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-[11px] text-slate-800 max-w-xs break-all">
                      {h.dados_novos ? JSON.stringify(h.dados_novos) : '—'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="px-4 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between text-xs text-slate-600">
          <span className="tabular-nums">
            Página {page} de {totalPages}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="inline-flex items-center gap-1 px-2.5 py-1 bg-white border border-slate-300 rounded disabled:opacity-40"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span>Anterior</span>
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="inline-flex items-center gap-1 px-2.5 py-1 bg-white border border-slate-300 rounded disabled:opacity-40"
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
