import { useEffect, useState, type FormEvent } from 'react';
import {
  Ban,
  Check,
  Download,
  History,
  Printer,
  Save,
  X,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import { exportLabelsToPdf } from '../lib/qrAndPdf.ts';
import type {
  ConfiguracaoEtiqueta,
  GaylordComContagem,
  HistoricoMovimentacao,
  PacoteSemid,
  PerfilUsuario,
} from '../types/ssp21.ts';
import { LabelCard } from './LabelPreview.tsx';
import { formatActionLabel, formatDateTimePt, PacoteStatusBadge } from './StatusText.tsx';

interface PackageDetailModalProps {
  pacote: PacoteSemid;
  userRole: PerfilUsuario;
  openGaylords: GaylordComContagem[];
  labelConfig: ConfiguracaoEtiqueta;
  onClose: () => void;
  onUpdated: (updated: PacoteSemid) => void;
  onPrintSingle: (pacote: PacoteSemid) => void;
}

export function PackageDetailModal({
  pacote,
  userRole,
  openGaylords,
  labelConfig,
  onClose,
  onUpdated,
  onPrintSingle,
}: PackageDetailModalProps) {
  const canEdit = userRole === 'SUPERVISOR' || userRole === 'ADMINISTRADOR';
  const [descricao, setDescricao] = useState(pacote.descricao);
  const [categoria, setCategoria] = useState(pacote.categoria);
  const [quantidade, setQuantidade] = useState(pacote.quantidade);
  const [observacao, setObservacao] = useState(pacote.observacao);
  const [gaylordId, setGaylordId] = useState(pacote.gaylord_id ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);
  const [history, setHistory] = useState<HistoricoMovimentacao[]>([]);
  const [loadingHist, setLoadingHist] = useState(true);

  useEffect(() => {
    setDescricao(pacote.descricao);
    setCategoria(pacote.categoria);
    setQuantidade(pacote.quantidade);
    setObservacao(pacote.observacao);
    setGaylordId(pacote.gaylord_id ?? '');
    setError(null);
    setSavedNotice(false);

    let active = true;
    setLoadingHist(true);
    api
      .getHistorico({ identificador: pacote.semid, pageSize: 30 })
      .then((res) => {
        if (active) setHistory(res.items);
      })
      .catch(() => {
        if (active) setHistory([]);
      })
      .finally(() => {
        if (active) setLoadingHist(false);
      });

    return () => {
      active = false;
    };
  }, [pacote]);

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    setSaving(true);
    setError(null);
    setSavedNotice(false);
    try {
      const res = await api.updatePacote(pacote.id, {
        descricao,
        categoria,
        quantidade,
        observacao,
        gaylord_id: gaylordId || null,
      });
      setSavedNotice(true);
      onUpdated(res.pacote);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao atualizar pacote.');
    } finally {
      setSaving(false);
    }
  };

  const handleCancelPackage = async () => {
    if (!canEdit || pacote.status === 'CANCELADO') return;
    setSaving(true);
    setError(null);
    try {
      const res = await api.updatePacote(pacote.id, { status: 'CANCELADO' });
      onUpdated(res.pacote);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao cancelar cadastro.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs text-slate-300">
              <span>Detalhes do Salvado</span>
              {pacote.isDemo && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-amber-300 font-medium">Registro de Demonstração</span>
                </>
              )}
            </div>
            <h3 className="text-lg font-mono font-bold truncate">{pacote.semid}</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 transition-colors"
            aria-label="Fechar painel"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {error && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">
              {error}
            </div>
          )}
          {savedNotice && (
            <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-800 flex items-center gap-2">
              <Check className="w-4 h-4" />
              <span>Cadastro atualizado com preservação do SEMID original.</span>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200">
                <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
                  <PacoteStatusBadge status={pacote.status} />
                  <span aria-hidden="true">·</span>
                  <span>Operador: {pacote.criado_por_nome}</span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{formatDateTimePt(pacote.criado_em)}</span>
                </div>
                <span className="font-mono text-xs font-semibold text-slate-800">
                  Gaylord: {pacote.gaylord_codigo ?? 'Aguardando armazenamento'}
                </span>
              </div>

              {pacote.foto_url && (
                <div>
                  <p className="text-xs font-medium text-slate-600 mb-2">Foto registrada</p>
                  <img
                    src={pacote.foto_url}
                    alt={pacote.descricao}
                    className="max-h-52 rounded-lg border border-slate-200 object-contain bg-slate-50"
                  />
                </div>
              )}

              <form onSubmit={handleSave} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Identificação SEMID (Imutável)
                  </label>
                  <input
                    type="text"
                    readOnly
                    value={pacote.semid}
                    className="w-full px-3 py-2 text-sm font-mono bg-slate-100 border border-slate-200 rounded-lg text-slate-700"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Descrição do produto
                  </label>
                  <input
                    type="text"
                    required
                    disabled={!canEdit || pacote.status === 'CANCELADO'}
                    value={descricao}
                    onChange={(e) => setDescricao(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg disabled:bg-slate-50 disabled:text-slate-600 focus:outline-none focus:ring-2 focus:ring-slate-900"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Categoria
                    </label>
                    <input
                      type="text"
                      disabled={!canEdit || pacote.status === 'CANCELADO'}
                      value={categoria}
                      onChange={(e) => setCategoria(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Quantidade
                    </label>
                    <input
                      type="number"
                      min={1}
                      disabled={!canEdit || pacote.status === 'CANCELADO'}
                      value={quantidade}
                      onChange={(e) => setQuantidade(Number(e.target.value) || 1)}
                      className="w-full px-3 py-2 text-sm tabular-nums border border-slate-300 rounded-lg disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Gaylord vinculado
                    </label>
                    <select
                      disabled={!canEdit || pacote.status === 'CANCELADO'}
                      value={gaylordId}
                      onChange={(e) => setGaylordId(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-slate-900"
                    >
                      <option value="">Aguardando armazenamento</option>
                      {pacote.gaylord_id &&
                        !openGaylords.some((g) => g.id === pacote.gaylord_id) && (
                          <option value={pacote.gaylord_id}>
                            {pacote.gaylord_codigo} (Atual)
                          </option>
                        )}
                      {openGaylords.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.codigo} ({g.total_pacotes} pct)
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Observações
                  </label>
                  <textarea
                    rows={2}
                    disabled={!canEdit || pacote.status === 'CANCELADO'}
                    value={observacao}
                    onChange={(e) => setObservacao(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-slate-900"
                  />
                </div>

                {canEdit && pacote.status !== 'CANCELADO' && (
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                    <button
                      type="button"
                      disabled={saving}
                      onClick={handleCancelPackage}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-red-700 hover:bg-red-50 border border-red-200 rounded-lg transition-colors"
                    >
                      <Ban className="w-3.5 h-3.5" />
                      <span>Cancelar Cadastro</span>
                    </button>

                    <button
                      type="submit"
                      disabled={saving}
                      className="inline-flex items-center gap-2 px-4 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold rounded-lg transition-colors"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>{saving ? 'Salvando...' : 'Salvar Alterações'}</span>
                    </button>
                  </div>
                )}

                {!canEdit && (
                  <p className="text-xs text-slate-500">
                    Edição de dados ou cancelamento disponível para perfis Supervisor e Administrador.
                  </p>
                )}
              </form>
            </div>

            <div className="space-y-4">
              <p className="text-xs font-semibold text-slate-700">Etiqueta QR Code</p>
              <LabelCard
                label={{ tipo: 'PACOTE', codigo: pacote.semid }}
                widthMm={labelConfig.largura_mm}
                heightMm={labelConfig.altura_mm}
                compact
              />
              <div className="flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() => onPrintSingle(pacote)}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg transition-colors"
                >
                  <Printer className="w-4 h-4" />
                  <span>Imprimir Etiqueta</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    exportLabelsToPdf([{ tipo: 'PACOTE', codigo: pacote.semid }], labelConfig)
                  }
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 text-xs font-semibold rounded-lg transition-colors"
                >
                  <Download className="w-4 h-4" />
                  <span>Baixar Etiqueta PDF</span>
                </button>
              </div>
            </div>
          </div>

          <div className="pt-4 border-t border-slate-200">
            <h4 className="text-sm font-semibold text-slate-900 mb-3 flex items-center gap-2">
              <History className="w-4 h-4 text-slate-600" />
              <span>Histórico de movimentações do pacote</span>
            </h4>
            {loadingHist ? (
              <p className="text-xs text-slate-500">Carregando histórico...</p>
            ) : history.length === 0 ? (
              <p className="text-xs text-slate-500">Nenhuma movimentação registrada.</p>
            ) : (
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg overflow-hidden">
                {history.map((h) => (
                  <div key={h.id} className="px-4 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2 bg-white">
                    <div className="space-y-0.5">
                      <div className="font-medium text-slate-900">{formatActionLabel(h.acao)}</div>
                      <div className="text-slate-500">
                        Operador: {h.operador_nome}
                        {h.dados_novos && (
                          <span className="font-mono ml-2 text-slate-600">
                            {JSON.stringify(h.dados_novos)}
                          </span>
                        )}
                      </div>
                    </div>
                    <span className="font-mono text-slate-500 tabular-nums">
                      {formatDateTimePt(h.criado_em)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
