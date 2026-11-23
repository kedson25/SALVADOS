import { useCallback, useEffect, useState, type ChangeEvent } from 'react';
import {
  CheckCircle2,
  Download,
  FileSpreadsheet,
  RefreshCw,
  Upload,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import {
  exportPacotesToCsv,
  exportRelatorioToXlsx,
  parseCsvText,
} from '../lib/qrAndPdf.ts';
import type {
  ConfiguracaoSistema,
  EscopoDados,
  GaylordComContagem,
  ImportCsvResult,
  ImportCsvRow,
  PacoteSemid,
  PerfilUsuario,
  StatusPacote,
} from '../types/ssp21.ts';
import { formatDateTimePt, PacoteStatusBadge } from './StatusText.tsx';

interface RelatoriosViewProps {
  scope: EscopoDados;
  refreshTick: number;
  userRole: PerfilUsuario;
  gaylords: GaylordComContagem[];
  operadores: Array<{ id: string; nome: string }>;
  systemConfig: ConfiguracaoSistema | null;
  onChanged: () => void;
}

export function RelatoriosView({
  scope,
  refreshTick,
  userRole,
  gaylords,
  operadores,
  systemConfig,
  onChanged,
}: RelatoriosViewProps) {
  const canImportOrSync = userRole === 'SUPERVISOR' || userRole === 'ADMINISTRADOR';

  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [operadorId, setOperadorId] = useState('');
  const [gaylordId, setGaylordId] = useState('');
  const [status, setStatus] = useState<StatusPacote | ''>('');
  const [pacotes, setPacotes] = useState<PacoteSemid[]>([]);
  const [loading, setLoading] = useState(true);

  // Import CSV state
  const [csvRaw, setCsvRaw] = useState('');
  const [parsedRows, setParsedRows] = useState<ImportCsvRow[]>([]);
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<ImportCsvResult | null>(null);
  const [importError, setImportError] = useState<string | null>(null);

  // Google Sheets sync state
  const [syncingSheets, setSyncingSheets] = useState(false);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getPacotes({
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
        operadorId: operadorId || undefined,
        gaylordId: gaylordId || undefined,
        status: status || undefined,
        scope,
        pageSize: 500,
      });
      setPacotes(res.items);
    } finally {
      setLoading(false);
    }
  }, [dateFrom, dateTo, operadorId, gaylordId, status, scope]);

  useEffect(() => {
    loadData();
  }, [loadData, refreshTick]);

  const mapRawRecordsToImportRows = (rawText: string) => {
    setCsvRaw(rawText);
    setImportResult(null);
    setImportError(null);
    const records = parseCsvText(rawText);
    const mapped: ImportCsvRow[] = records.map((r) => {
      const semid = r['semid'] || r['id'] || r['codigo'] || '';
      const descricao =
        r['descricao'] || r['descrição'] || r['produto'] || r['item'] || '';
      const gaylord =
        r['id do gaylord'] || r['gaylord'] || r['id_gaylord'] || r['caixa'] || '';
      const categoria = r['categoria'] || '';
      const qtd = Number.parseInt(r['quantidade'] || r['qtd'] || '1', 10) || 1;
      const obs = r['observacao'] || r['observação'] || r['observacoes'] || '';
      return {
        semid: semid || undefined,
        descricao,
        gaylord_codigo: gaylord || undefined,
        categoria: categoria || undefined,
        quantidade: qtd,
        observacao: obs || undefined,
      };
    });
    setParsedRows(mapped.filter((m) => m.descricao || m.semid));
  };

  const handleCsvUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      mapRawRecordsToImportRows(String(reader.result ?? ''));
    };
    reader.readAsText(file, 'utf-8');
    e.target.value = '';
  };

  const handleConfirmImport = async () => {
    if (parsedRows.length === 0) return;
    setImporting(true);
    setImportError(null);
    setImportResult(null);
    try {
      const result = await api.importCsv(parsedRows, false);
      setImportResult(result);
      setParsedRows([]);
      setCsvRaw('');
      onChanged();
    } catch (err: unknown) {
      setImportError(err instanceof Error ? err.message : 'Erro ao importar planilha.');
    } finally {
      setImporting(false);
    }
  };

  const handleSyncSheets = async () => {
    setSyncingSheets(true);
    setSyncMessage(null);
    try {
      const res = await api.syncSheets(scope);
      setSyncMessage(
        `Sincronizado com Google Sheets às ${formatDateTimePt(res.sincronizado_em)} (${res.total_enviado} registro(s)).`
      );
    } catch (err: unknown) {
      setSyncMessage(
        err instanceof Error ? err.message : 'Erro ao sincronizar com Google Sheets.'
      );
    } finally {
      setSyncingSheets(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Relatórios, Importação e Exportação</h2>
          <p className="text-xs text-slate-600 mt-0.5">
            Exporte relatórios em CSV/XLSX, importe planilhas legadas do Google Sheets e mantenha
            as sequências sincronizadas
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={pacotes.length === 0}
            onClick={() => exportPacotesToCsv(pacotes)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white hover:bg-slate-50 disabled:opacity-40 text-slate-800 border border-slate-300 text-xs font-semibold rounded-lg"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Exportar CSV</span>
          </button>
          <button
            type="button"
            disabled={pacotes.length === 0}
            onClick={() => exportRelatorioToXlsx(pacotes, gaylords)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white text-xs font-semibold rounded-lg"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>Exportar XLSX</span>
          </button>
        </div>
      </div>

      {/* Filtros do relatório */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <div>
          <label className="block text-xs text-slate-500 mb-1">Data inicial</label>
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
          />
        </div>
        <div>
          <label className="block text-xs text-slate-500 mb-1">Data final</label>
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
          />
        </div>
        <div>
          <label className="block text-xs text-slate-500 mb-1">Operador</label>
          <select
            value={operadorId}
            onChange={(e) => setOperadorId(e.target.value)}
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
        <div>
          <label className="block text-xs text-slate-500 mb-1">Gaylord</label>
          <select
            value={gaylordId}
            onChange={(e) => setGaylordId(e.target.value)}
            className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
          >
            <option value="">Todos</option>
            {gaylords.map((g) => (
              <option key={g.id} value={g.id}>
                {g.codigo}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs text-slate-500 mb-1">Status</label>
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value as StatusPacote | '')}
            className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
          >
            <option value="">Todos</option>
            <option value="ARMAZENADO">Armazenado</option>
            <option value="AGUARDANDO">Aguardando</option>
            <option value="CANCELADO">Cancelado</option>
          </select>
        </div>
      </div>

      {/* Prévia da exportação */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between text-xs">
          <span className="font-semibold text-slate-800">
            Prévia dos dados filtrados ({pacotes.length} registro(s))
          </span>
          <span className="text-slate-500">
            Total de itens: {pacotes.reduce((acc, p) => acc + p.quantidade, 0)}
          </span>
        </div>
        <div className="overflow-x-auto max-h-72">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 sticky top-0">
                <th className="py-2 px-4">SEMID</th>
                <th className="py-2 px-4">Produto</th>
                <th className="py-2 px-4">Qtd</th>
                <th className="py-2 px-4">Gaylord</th>
                <th className="py-2 px-4">Operador</th>
                <th className="py-2 px-4">Status</th>
                <th className="py-2 px-4 text-right">Data</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={7} className="py-6 text-center text-slate-500">
                    Carregando relatório...
                  </td>
                </tr>
              ) : pacotes.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-6 text-center text-slate-500">
                    Nenhum dado encontrado.
                  </td>
                </tr>
              ) : (
                pacotes.slice(0, 50).map((p) => (
                  <tr key={p.id}>
                    <td className="py-2 px-4 font-mono font-semibold text-slate-900">{p.semid}</td>
                    <td className="py-2 px-4 text-slate-700">{p.descricao}</td>
                    <td className="py-2 px-4 font-mono tabular-nums">{p.quantidade}</td>
                    <td className="py-2 px-4 font-mono">{p.gaylord_codigo ?? '—'}</td>
                    <td className="py-2 px-4 text-slate-600">{p.criado_por_nome}</td>
                    <td className="py-2 px-4">
                      <PacoteStatusBadge status={p.status} />
                    </td>
                    <td className="py-2 px-4 text-right font-mono text-slate-500 tabular-nums">
                      {formatDateTimePt(p.criado_em)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Importação de planilha + Sincronização Google Sheets */}
      {canImportOrSync && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Importar Planilha CSV / Google Sheets
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Colunas suportadas: <span className="font-mono">SEMID</span>,{' '}
                <span className="font-mono">Descrição</span>,{' '}
                <span className="font-mono">ID do Gaylord</span>. Duplicidades são ignoradas e as
                sequências numéricas avançam automaticamente.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex items-center gap-2 px-3.5 py-2 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg text-xs font-semibold text-slate-800 cursor-pointer">
                <Upload className="w-4 h-4" />
                <span>Selecionar arquivo .CSV</span>
                <input
                  type="file"
                  accept=".csv,text/csv"
                  onChange={handleCsvUpload}
                  className="hidden"
                />
              </label>

              <button
                type="button"
                onClick={() =>
                  mapRawRecordsToImportRows(
                    'SEMID;Descrição;ID do Gaylord\nSEMID_SSP21_5150;Caixa de ferramentas 40 peças;G0330_SSP21\nSEMID_SSP21_5151;Teclado mecânico RGB;G0330_SSP21'
                  )
                }
                className="text-xs text-slate-600 hover:text-slate-900 underline"
              >
                Carregar exemplo de CSV
              </button>
            </div>

            <textarea
              rows={4}
              value={csvRaw}
              onChange={(e) => mapRawRecordsToImportRows(e.target.value)}
              placeholder={'SEMID;Descrição;ID do Gaylord\nSEMID_SSP21_5150;Produto exemplo;G0330_SSP21'}
              className="w-full px-3 py-2 font-mono text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
            />

            {importError && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">
                {importError}
              </div>
            )}

            {importResult && (
              <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-900 space-y-1">
                <div className="font-semibold flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Importação concluída</span>
                </div>
                <div>
                  Importados: {importResult.importados} · Duplicados ignorados:{' '}
                  {importResult.ignorados_duplicados} · Erros: {importResult.erros.length}
                </div>
                <div className="font-mono text-[11px]">
                  Sequência atualizada → SEMID: {importResult.sequencias_atualizadas.semid_atual} ·
                  Gaylord: {importResult.sequencias_atualizadas.gaylord_atual}
                </div>
              </div>
            )}

            {parsedRows.length > 0 && (
              <div className="flex items-center justify-between gap-3 pt-1">
                <span className="text-xs text-slate-600">
                  {parsedRows.length} linha(s) pronta(s) para importação
                </span>
                <button
                  type="button"
                  disabled={importing}
                  onClick={handleConfirmImport}
                  className="px-4 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold rounded-lg"
                >
                  {importing ? 'Importando...' : 'Confirmar Importação'}
                </button>
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Integração Opcional com Google Sheets
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Espelha relatórios operacionais para uma planilha Google sem substituir o banco de
                dados principal do sistema.
              </p>
            </div>

            <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs space-y-1">
              <div className="text-slate-600">
                Webhook configurado:{' '}
                <span className="font-mono text-slate-900">
                  {systemConfig?.sheets_webhook_url || 'Não configurado (configure em Administração)'}
                </span>
              </div>
              <div className="text-slate-500">
                Última sincronização:{' '}
                <span className="font-mono">
                  {formatDateTimePt(systemConfig?.ultima_sincronizacao_sheets)}
                </span>
              </div>
            </div>

            {syncMessage && (
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-800">
                {syncMessage}
              </div>
            )}

            <button
              type="button"
              disabled={syncingSheets || !systemConfig?.sheets_webhook_url}
              onClick={handleSyncSheets}
              className="inline-flex items-center gap-2 px-4 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white text-xs font-semibold rounded-lg"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncingSheets ? 'animate-spin' : ''}`} />
              <span>{syncingSheets ? 'Sincronizando...' : 'Enviar Relatório para Google Sheets'}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
