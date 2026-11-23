import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Archive,
  ArrowRightLeft,
  Download,
  History,
  Lock,
  LockOpen,
  Plus,
  Printer,
  Search,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import { exportLabelsToPdf } from '../lib/qrAndPdf.ts';
import type {
  ConfiguracaoEtiqueta,
  EscopoDados,
  Gaylord,
  GaylordComContagem,
  HistoricoMovimentacao,
  PacoteSemid,
  PerfilUsuario,
  StatusGaylord,
} from '../types/ssp21.ts';
import { LabelCard } from './LabelPreview.tsx';
import { formatActionLabel, formatDateTimePt, GaylordStatusBadge } from './StatusText.tsx';

interface GaylordsViewProps {
  scope: EscopoDados;
  refreshTick: number;
  userRole: PerfilUsuario;
  selectedGaylordId: string | null;
  labelConfig: ConfiguracaoEtiqueta;
  onSelectGaylordId: (id: string | null) => void;
  onSelectPacote: (pacote: PacoteSemid) => void;
  onPrintGaylord: (gaylord: Gaylord) => void;
  onChanged: () => void;
}

export function GaylordsView({
  scope,
  refreshTick,
  userRole,
  selectedGaylordId,
  labelConfig,
  onSelectGaylordId,
  onSelectPacote,
  onPrintGaylord,
  onChanged,
}: GaylordsViewProps) {
  const canManageStatus = userRole === 'SUPERVISOR' || userRole === 'ADMINISTRADOR';

  const [statusFilter, setStatusFilter] = useState<StatusGaylord | ''>('');
  const [search, setSearch] = useState('');
  const [gaylords, setGaylords] = useState<GaylordComContagem[]>([]);
  const [loadingList, setLoadingList] = useState(true);

  const [creatingObs, setCreatingObs] = useState('');
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [creating, setCreating] = useState(false);

  const [detail, setDetail] = useState<{
    gaylord: Gaylord;
    pacotes: PacoteSemid[];
    historico: HistoricoMovimentacao[];
  } | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailTab, setDetailTab] = useState<'pacotes' | 'historico'>('pacotes');

  const [semidToLink, setSemidToLink] = useState('');
  const [awaitingPacotes, setAwaitingPacotes] = useState<PacoteSemid[]>([]);
  const [selectedTransferIds, setSelectedTransferIds] = useState<string[]>([]);
  const [transferTargetId, setTransferTargetId] = useState('');
  const [reopenMotivo, setReopenMotivo] = useState('');
  const [showReopenPrompt, setShowReopenPrompt] = useState(false);

  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err' | 'warn'; text: string } | null>(
    null
  );

  const loadList = useCallback(async () => {
    setLoadingList(true);
    try {
      const res = await api.getGaylords({
        status: statusFilter,
        q: search.trim() || undefined,
        scope,
      });
      setGaylords(res.items);
      if (!selectedGaylordId && res.items.length > 0) {
        onSelectGaylordId(res.items[0].id);
      }
    } catch {
      // Keep UI resilient
    } finally {
      setLoadingList(false);
    }
  }, [statusFilter, search, scope, selectedGaylordId, onSelectGaylordId]);

  const loadDetail = useCallback(async (id: string) => {
    setLoadingDetail(true);
    try {
      const [det, awaiting] = await Promise.all([
        api.getGaylordDetail(id),
        api.getPacotes({ status: 'AGUARDANDO', pageSize: 100 }),
      ]);
      setDetail(det);
      setAwaitingPacotes(awaiting.items);
      setSelectedTransferIds([]);
    } catch {
      setDetail(null);
    } finally {
      setLoadingDetail(false);
    }
  }, []);

  useEffect(() => {
    loadList();
  }, [loadList, refreshTick]);

  useEffect(() => {
    if (selectedGaylordId) {
      loadDetail(selectedGaylordId);
    } else {
      setDetail(null);
    }
  }, [selectedGaylordId, loadDetail, refreshTick]);

  const handleCreateGaylord = async (e: FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setFeedback(null);
    try {
      const res = await api.createGaylord({ observacao: creatingObs, isDemo: false });
      setCreatingObs('');
      setShowCreateForm(false);
      setFeedback({ type: 'ok', text: `Gaylord ${res.gaylord.codigo} criado e aberto.` });
      onSelectGaylordId(res.gaylord.id);
      onChanged();
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao criar Gaylord.',
      });
    } finally {
      setCreating(false);
    }
  };

  const handleLinkSemid = async (codigo: string) => {
    if (!detail || !codigo.trim()) return;
    setFeedback(null);
    try {
      const res = await api.vincularPacoteGaylord(detail.gaylord.id, codigo.trim());
      if (res.alreadyLinkedSame) {
        setFeedback({
          type: 'warn',
          text: `${res.pacote.semid} já estava vinculado a este Gaylord.`,
        });
      } else {
        setFeedback({
          type: 'ok',
          text: `${res.pacote.semid} vinculado ao Gaylord ${res.gaylord.codigo}.`,
        });
      }
      setSemidToLink('');
      await loadDetail(detail.gaylord.id);
      onChanged();
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao vincular pacote.',
      });
    }
  };

  const handleTransfer = async () => {
    if (!detail || selectedTransferIds.length === 0 || !transferTargetId) return;
    setFeedback(null);
    try {
      const res = await api.transferirPacotes(selectedTransferIds, transferTargetId);
      setFeedback({
        type: 'ok',
        text: `${res.transferidos} pacote(s) transferido(s) com sucesso.`,
      });
      setTransferTargetId('');
      await loadDetail(detail.gaylord.id);
      onChanged();
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao transferir pacotes.',
      });
    }
  };

  const handleStatusChange = async (nextStatus: StatusGaylord, motivo?: string) => {
    if (!detail) return;
    setFeedback(null);
    try {
      await api.changeGaylordStatus(detail.gaylord.id, nextStatus, motivo);
      setShowReopenPrompt(false);
      setReopenMotivo('');
      setFeedback({
        type: 'ok',
        text: `Status do Gaylord ${detail.gaylord.codigo} alterado para ${nextStatus}.`,
      });
      await loadDetail(detail.gaylord.id);
      onChanged();
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao alterar status.',
      });
    }
  };

  const otherOpenGaylords = gaylords.filter(
    (g) => g.status === 'ABERTO' && g.id !== detail?.gaylord.id
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Controle de Gaylords</h2>
          <p className="text-xs text-slate-600 mt-0.5">
            Gere identificadores G_SSP21, vincule pacotes SEMID e controle fechamento e transferências
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowCreateForm((v) => !v)}
          className="inline-flex items-center gap-2 px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg transition-colors"
        >
          <Plus className="w-4 h-4" />
          <span>Criar Gaylord</span>
        </button>
      </div>

      {showCreateForm && (
        <form
          onSubmit={handleCreateGaylord}
          className="bg-white border border-slate-300 rounded-xl p-4 flex flex-wrap items-end gap-3"
        >
          <div className="flex-1 min-w-[220px]">
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Observação inicial do novo Gaylord (opcional)
            </label>
            <input
              type="text"
              value={creatingObs}
              onChange={(e) => setCreatingObs(e.target.value)}
              placeholder="Ex.: Doca 04 - Eletrônicos / Turno manhã"
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
            />
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowCreateForm(false)}
              className="px-3 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 border border-slate-200 rounded-lg"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={creating}
              className="px-4 py-2 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs font-semibold rounded-lg"
            >
              {creating ? 'Gerando ID...' : 'Confirmar e Gerar Código'}
            </button>
          </div>
        </form>
      )}

      {feedback && (
        <div
          className={`p-3 rounded-xl border text-xs ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : feedback.type === 'warn'
                ? 'bg-amber-50 border-amber-200 text-amber-800'
                : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          {feedback.text}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Lista lateral de Gaylords */}
        <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-3 border-b border-slate-200 space-y-2.5">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar G0325_SSP21..."
                className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(['', 'ABERTO', 'FECHADO', 'ARQUIVADO'] as const).map((st) => (
                <button
                  key={st || 'ALL'}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`flex-1 py-1 px-1.5 text-[11px] font-medium rounded-md transition-colors ${
                    statusFilter === st
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {st === '' ? 'Todos' : st.charAt(0) + st.slice(1).toLowerCase()}
                </button>
              ))}
            </div>
          </div>

          <div className="divide-y divide-slate-100 max-h-[620px] overflow-y-auto">
            {loadingList && gaylords.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">Carregando Gaylords...</div>
            ) : gaylords.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                Nenhum Gaylord encontrado.
              </div>
            ) : (
              gaylords.map((g) => {
                const selected = g.id === selectedGaylordId;
                return (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => onSelectGaylordId(g.id)}
                    className={`w-full text-left px-4 py-3 transition-colors ${
                      selected ? 'bg-slate-900 text-white' : 'hover:bg-slate-50 text-slate-900'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-sm font-bold">
                        {g.codigo}
                        {g.isDemo && (
                          <span
                            className={`ml-2 text-[10px] font-sans ${
                              selected ? 'text-amber-300' : 'text-amber-700'
                            }`}
                          >
                            DEMO
                          </span>
                        )}
                      </span>
                      <span
                        className={`font-mono text-xs tabular-nums ${
                          selected ? 'text-slate-200' : 'text-slate-600'
                        }`}
                      >
                        {g.total_pacotes} pct
                      </span>
                    </div>
                    <div className="mt-1 flex items-center justify-between text-[11px]">
                      <span className={selected ? 'text-slate-300' : 'text-slate-500'}>
                        {g.criado_por_nome}
                      </span>
                      <span
                        className={`font-medium ${
                          selected
                            ? 'text-white'
                            : g.status === 'ABERTO'
                              ? 'text-emerald-700'
                              : g.status === 'FECHADO'
                                ? 'text-amber-700'
                                : 'text-slate-500'
                        }`}
                      >
                        {g.status}
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Painel de detalhes do Gaylord selecionado */}
        <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl p-5">
          {!selectedGaylordId ? (
            <div className="py-16 text-center text-xs text-slate-500">
              Selecione um Gaylord à esquerda ou clique em &quot;Criar Gaylord&quot;.
            </div>
          ) : loadingDetail || !detail ? (
            <div className="py-16 text-center text-xs text-slate-500">
              Carregando detalhes do Gaylord...
            </div>
          ) : (
            <div className="space-y-6">
              {/* Cabeçalho do Gaylord */}
              <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-200">
                <div>
                  <div className="flex items-center gap-3">
                    <h3 className="font-mono text-2xl font-bold text-slate-900">
                      {detail.gaylord.codigo}
                    </h3>
                    <GaylordStatusBadge status={detail.gaylord.status} />
                  </div>
                  <div className="mt-1.5 text-xs text-slate-500 flex flex-wrap items-center gap-2">
                    <span>Criado por {detail.gaylord.criado_por_nome}</span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">{formatDateTimePt(detail.gaylord.criado_em)}</span>
                    {detail.gaylord.fechado_em && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">
                          Fechado em {formatDateTimePt(detail.gaylord.fechado_em)}
                        </span>
                      </>
                    )}
                  </div>
                  {detail.gaylord.observacao && (
                    <p className="mt-2 text-xs text-slate-700">{detail.gaylord.observacao}</p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onPrintGaylord(detail.gaylord)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Imprimir Etiqueta</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      exportLabelsToPdf(
                        [{ tipo: 'GAYLORD', codigo: detail.gaylord.codigo }],
                        labelConfig
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 text-xs font-semibold rounded-lg"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>PDF</span>
                  </button>
                </div>
              </div>

              {/* Ações de status e etiqueta */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-5 items-start">
                <div className="md:col-span-2 space-y-4">
                  {/* Controle de status (Supervisor / Admin) */}
                  {canManageStatus && (
                    <div className="flex flex-wrap items-center gap-2">
                      {detail.gaylord.status === 'ABERTO' && (
                        <button
                          type="button"
                          onClick={() => handleStatusChange('FECHADO')}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold rounded-lg"
                        >
                          <Lock className="w-3.5 h-3.5" />
                          <span>Fechar Gaylord</span>
                        </button>
                      )}
                      {detail.gaylord.status === 'FECHADO' && (
                        <>
                          <button
                            type="button"
                            onClick={() => setShowReopenPrompt((v) => !v)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg"
                          >
                            <LockOpen className="w-3.5 h-3.5" />
                            <span>Reabrir Gaylord</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleStatusChange('ARQUIVADO')}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-700 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg"
                          >
                            <Archive className="w-3.5 h-3.5" />
                            <span>Arquivar Gaylord</span>
                          </button>
                        </>
                      )}
                      {detail.gaylord.status === 'ARQUIVADO' && userRole === 'ADMINISTRADOR' && (
                        <button
                          type="button"
                          onClick={() => setShowReopenPrompt((v) => !v)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-800 hover:bg-slate-900 text-white text-xs font-semibold rounded-lg"
                        >
                          <LockOpen className="w-3.5 h-3.5" />
                          <span>Reabrir Arquivado (Admin)</span>
                        </button>
                      )}
                    </div>
                  )}

                  {showReopenPrompt && (
                    <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
                      <label className="block text-xs font-medium text-slate-700">
                        Motivo da reabertura (registrado em auditoria)
                      </label>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={reopenMotivo}
                          onChange={(e) => setReopenMotivo(e.target.value)}
                          placeholder="Ex.: Conferência de volume pendente"
                          className="flex-1 px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                        />
                        <button
                          type="button"
                          onClick={() => handleStatusChange('ABERTO', reopenMotivo)}
                          className="px-3 py-1.5 bg-emerald-700 text-white text-xs font-semibold rounded-lg"
                        >
                          Confirmar Reabertura
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Adicionar pacote ao Gaylord aberto */}
                  {detail.gaylord.status === 'ABERTO' ? (
                    <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-3">
                      <div className="text-xs font-semibold text-slate-800">
                        Adicionar pacote ao Gaylord {detail.gaylord.codigo}
                      </div>
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          handleLinkSemid(semidToLink);
                        }}
                        className="flex gap-2"
                      >
                        <input
                          type="text"
                          value={semidToLink}
                          onChange={(e) => setSemidToLink(e.target.value)}
                          placeholder="Digite ou bipe SEMID_SSP21_..."
                          className="flex-1 px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-slate-900"
                        />
                        <button
                          type="submit"
                          className="px-3.5 py-1.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg whitespace-nowrap"
                        >
                          Vincular SEMID
                        </button>
                      </form>

                      {awaitingPacotes.length > 0 && (
                        <div className="flex items-center gap-2">
                          <select
                            defaultValue=""
                            onChange={(e) => {
                              if (e.target.value) {
                                handleLinkSemid(e.target.value);
                                e.target.value = '';
                              }
                            }}
                            className="flex-1 px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                          >
                            <option value="">
                              Ou selecione um pacote aguardando ({awaitingPacotes.length})...
                            </option>
                            {awaitingPacotes.map((p) => (
                              <option key={p.id} value={p.semid}>
                                {p.semid} — {p.descricao}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-800">
                      Gaylord {detail.gaylord.status}. Novos registros e movimentações comuns estão
                      bloqueados.
                    </div>
                  )}
                </div>

                <div className="flex justify-center">
                  <LabelCard
                    label={{ tipo: 'GAYLORD', codigo: detail.gaylord.codigo }}
                    widthMm={labelConfig.largura_mm}
                    heightMm={labelConfig.altura_mm}
                    compact
                  />
                </div>
              </div>

              {/* Tabs: Pacotes vinculados vs Histórico */}
              <div className="space-y-3">
                <div className="flex items-center justify-between border-b border-slate-200">
                  <div className="flex items-center gap-4">
                    <button
                      type="button"
                      onClick={() => setDetailTab('pacotes')}
                      className={`pb-2.5 text-xs font-semibold border-b-2 transition-colors ${
                        detailTab === 'pacotes'
                          ? 'border-slate-900 text-slate-900'
                          : 'border-transparent text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      Pacotes vinculados ({detail.pacotes.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setDetailTab('historico')}
                      className={`pb-2.5 text-xs font-semibold border-b-2 transition-colors inline-flex items-center gap-1.5 ${
                        detailTab === 'historico'
                          ? 'border-slate-900 text-slate-900'
                          : 'border-transparent text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      <History className="w-3.5 h-3.5" />
                      <span>Histórico ({detail.historico.length})</span>
                    </button>
                  </div>

                  {canManageStatus && selectedTransferIds.length > 0 && otherOpenGaylords.length > 0 && (
                    <div className="flex items-center gap-2 pb-2">
                      <select
                        value={transferTargetId}
                        onChange={(e) => setTransferTargetId(e.target.value)}
                        className="px-2 py-1 text-xs border border-slate-300 rounded"
                      >
                        <option value="">Transferir {selectedTransferIds.length} para...</option>
                        {otherOpenGaylords.map((g) => (
                          <option key={g.id} value={g.id}>
                            {g.codigo}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={!transferTargetId}
                        onClick={handleTransfer}
                        className="inline-flex items-center gap-1 px-2.5 py-1 bg-slate-900 disabled:opacity-40 text-white text-xs font-semibold rounded"
                      >
                        <ArrowRightLeft className="w-3 h-3" />
                        <span>Transferir</span>
                      </button>
                    </div>
                  )}
                </div>

                {detailTab === 'pacotes' ? (
                  detail.pacotes.length === 0 ? (
                    <p className="text-xs text-slate-500 py-8 text-center">
                      Nenhum pacote vinculado a este Gaylord ainda.
                    </p>
                  ) : (
                    <div className="overflow-x-auto border border-slate-200 rounded-lg">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                            {canManageStatus && <th className="py-2 px-3 w-8" />}
                            <th className="py-2 px-3">SEMID</th>
                            <th className="py-2 px-3">Produto</th>
                            <th className="py-2 px-3">Qtd</th>
                            <th className="py-2 px-3">Operador</th>
                            <th className="py-2 px-3 text-right">Cadastro</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {detail.pacotes.map((p) => (
                            <tr key={p.id} className="hover:bg-slate-50">
                              {canManageStatus && (
                                <td className="py-2 px-3">
                                  <input
                                    type="checkbox"
                                    checked={selectedTransferIds.includes(p.id)}
                                    onChange={(e) => {
                                      setSelectedTransferIds((prev) =>
                                        e.target.checked
                                          ? [...prev, p.id]
                                          : prev.filter((id) => id !== p.id)
                                      );
                                    }}
                                  />
                                </td>
                              )}
                              <td
                                onClick={() => onSelectPacote(p)}
                                className="py-2 px-3 font-mono font-bold text-slate-900 cursor-pointer underline-offset-2 hover:underline whitespace-nowrap"
                              >
                                {p.semid}
                              </td>
                              <td
                                onClick={() => onSelectPacote(p)}
                                className="py-2 px-3 text-slate-800 cursor-pointer"
                              >
                                {p.descricao}
                              </td>
                              <td className="py-2 px-3 font-mono tabular-nums">{p.quantidade}</td>
                              <td className="py-2 px-3 text-slate-600">{p.criado_por_nome}</td>
                              <td className="py-2 px-3 text-right font-mono text-slate-500 tabular-nums whitespace-nowrap">
                                {formatDateTimePt(p.criado_em)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )
                ) : detail.historico.length === 0 ? (
                  <p className="text-xs text-slate-500 py-8 text-center">
                    Nenhuma movimentação registrada.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                    {detail.historico.map((h) => (
                      <div key={h.id} className="px-4 py-2.5 text-xs flex items-center justify-between gap-4">
                        <div>
                          <div className="font-medium text-slate-900">
                            {formatActionLabel(h.acao)} ·{' '}
                            <span className="font-mono">{h.identificador}</span>
                          </div>
                          <div className="text-slate-500">
                            Por {h.operador_nome}
                            {h.dados_novos && (
                              <span className="ml-2 font-mono text-slate-600">
                                {JSON.stringify(h.dados_novos)}
                              </span>
                            )}
                          </div>
                        </div>
                        <span className="font-mono text-slate-500 tabular-nums whitespace-nowrap">
                          {formatDateTimePt(h.criado_em)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
