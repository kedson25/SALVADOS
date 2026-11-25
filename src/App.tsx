import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  Plus,
  Printer,
  RefreshCw,
  Save,
  Settings,
  Trash2,
  X,
} from 'lucide-react';
import { LabelCard, PrintSheetContainer } from './components/LabelPreview.tsx';
import {
  formatDateTimePt,
  GaylordStatusBadge,
  PacoteStatusBadge,
} from './components/StatusText.tsx';
import {
  createGaylordsFirestore,
  createPacoteFirestore,
  deletePacoteFirestore,
  formatFirestoreUiError,
  formatGaylordCode,
  formatSemid,
  parseGaylordNumber,
  parseSemidNumber,
  subscribeGaylords,
  subscribePacotes,
  subscribeSequenceControl,
  updateSequenceControlFirestore,
  type SequenceControlState,
} from './lib/firestoreStore.ts';
import { exportLabelsToPdf, generateQrDataUrl, type LabelData } from './lib/qrAndPdf.ts';
import type { ConfiguracaoEtiqueta, GaylordComContagem, PacoteSemid } from './types/ssp21.ts';

const CATEGORIAS_SUGERIDAS = [
  'Eletrônicos',
  'Casa e Cozinha',
  'Vestuário e Calçados',
  'Alimentos e Bebidas',
  'Ferramentas',
  'Cosméticos e Beleza',
  'Brinquedos',
  'Autopeças',
  'Outros',
];

const FIRESTORE_RULES_SNIPPET = `rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /{document=**} {
      allow read, write: if false;
    }
    match /sequences/control {
      allow read: if true;
      allow create, update: if request.resource.data.keys().hasAll(['semid_atual', 'gaylord_atual', 'atualizado_em'])
        && request.resource.data.keys().hasOnly(['semid_atual', 'gaylord_atual', 'atualizado_em'])
        && request.resource.data.semid_atual is number
        && request.resource.data.gaylord_atual is number;
    }
    match /pacotes/{pacoteId} {
      allow read, delete: if true;
      allow create: if pacoteId.matches('^SEMID_SSP21_[0-9]+$')
        && request.resource.data.descricao is string
        && request.resource.data.descricao.size() >= 1
        && request.resource.data.descricao.size() <= 300;
    }
    match /gaylords/{gaylordId} {
      allow read: if true;
      allow create: if gaylordId.matches('^G[0-9]{4}_SSP21$')
        && request.resource.data.status == 'ABERTO';
      allow update: if gaylordId.matches('^G[0-9]{4}_SSP21$')
        && request.resource.data.diff(resource.data).affectedKeys().hasOnly(['total_pacotes', 'total_itens']);
    }
    match /historico/{historicoId} {
      allow read: if true;
      allow create: if historicoId.size() <= 128;
    }
  }
}`;

export default function App() {
  const descInputRef = useRef<HTMLInputElement>(null);

  const [labelConfig] = useState<ConfiguracaoEtiqueta>({
    largura_mm: 100,
    altura_mm: 100,
    modo_impressao: 'termica',
  });

  // Modo principal: Registrar Pacote SEMID ou Gerar Gaylord HU
  const [modoCadastro, setModoCadastro] = useState<'PACOTE' | 'GAYLORD'>('PACOTE');

  // Campos de Registro de Pacote SEMID
  const [descricaoPacote, setDescricaoPacote] = useState('');
  const [categoria, setCategoria] = useState('');
  const [quantidadeItens, setQuantidadeItens] = useState(1);
  const [gaylordId, setGaylordId] = useState('');
  const [observacao, setObservacao] = useState('');

  // Campos de Geração de Gaylord HU
  const [qtdGaylords, setQtdGaylords] = useState(1);
  const [obsGaylord, setObsGaylord] = useState('');

  // Pacotes SEMID e Gaylords cadastrados no Firestore + miniaturas de QR Code
  const [allPacotes, setAllPacotes] = useState<PacoteSemid[]>([]);
  const [loadingPacotes, setLoadingPacotes] = useState(true);
  const [pacoteQrMap, setPacoteQrMap] = useState<Record<string, string>>({});
  const [allGaylords, setAllGaylords] = useState<GaylordComContagem[]>([]);
  const [loadingGaylords, setLoadingGaylords] = useState(true);
  const [gaylordQrMap, setGaylordQrMap] = useState<Record<string, string>>({});

  // Feedback de ação
  const [submitting, setSubmitting] = useState(false);
  const [erroForm, setErroForm] = useState<string | null>(null);
  const [avisoEtiqueta, setAvisoEtiqueta] = useState<string | null>(null);
  const [rulesCopied, setRulesCopied] = useState(false);
  const [pacotesCopied, setPacotesCopied] = useState(false);
  const [retryTick, setRetryTick] = useState(0);

  // Seleção múltipla e exclusão de SEMIDs
  const [selectedSemids, setSelectedSemids] = useState<string[]>([]);
  const [deletingSemid, setDeletingSemid] = useState<string | null>(null);
  const [deletingBatch, setDeletingBatch] = useState(false);

  // Configuração de sequência (último SEMID e último Gaylord)
  const [sequenceState, setSequenceState] = useState<SequenceControlState>({
    semid_atual: 5135,
    gaylord_atual: 324,
    atualizado_em: '',
  });
  const [configOpen, setConfigOpen] = useState(false);
  const [cfgSemidInput, setCfgSemidInput] = useState('5135');
  const [cfgGaylordInput, setCfgGaylordInput] = useState('324');
  const [savingConfig, setSavingConfig] = useState(false);

  // Etiquetas na pré-visualização (permanecem em branco até começar a digitar ou selecionar)
  const [previewLabels, setPreviewLabels] = useState<LabelData[]>([]);

  // Folha oculta para impressão
  const [printLabels, setPrintLabels] = useState<LabelData[]>([]);

  // Listener da sequência atual no Firestore (sequences/control)
  useEffect(() => {
    const unsubscribe = subscribeSequenceControl((state) => {
      setSequenceState(state);
    });
    return () => unsubscribe();
  }, [retryTick]);

  // Listener em tempo real no Firestore (coleção gaylords)
  useEffect(() => {
    setLoadingGaylords(true);
    const unsubscribe = subscribeGaylords(
      (items) => {
        setAllGaylords(items);
        setLoadingGaylords(false);
        setErroForm((prev) =>
          prev && prev.includes('Permissão negada no Firestore') ? null : prev
        );
      },
      (err) => {
        setLoadingGaylords(false);
        setErroForm(formatFirestoreUiError(err));
      }
    );
    return () => unsubscribe();
  }, [retryTick]);

  // Listener em tempo real no Firestore (coleção pacotes)
  useEffect(() => {
    setLoadingPacotes(true);
    const unsubscribe = subscribePacotes(
      (items) => {
        setAllPacotes(items);
        setLoadingPacotes(false);
        const validSet = new Set(items.map((p) => p.semid));
        setSelectedSemids((prev) => prev.filter((id) => validSet.has(id)));
      },
      (err) => {
        setLoadingPacotes(false);
        setErroForm((prev) => prev ?? formatFirestoreUiError(err));
      }
    );
    return () => unsubscribe();
  }, [retryTick]);

  // Gera os QR Codes atuais dos pacotes SEMID quando estiver na aba SEMID
  useEffect(() => {
    if (modoCadastro !== 'PACOTE' || allPacotes.length === 0) return;
    let active = true;
    Promise.all(
      allPacotes.map(async (p) => ({
        codigo: p.semid,
        url: await generateQrDataUrl(p.semid, 180),
      }))
    ).then((entries) => {
      if (!active) return;
      const map: Record<string, string> = {};
      entries.forEach((e) => {
        map[e.codigo] = e.url;
      });
      setPacoteQrMap(map);
    });
    return () => {
      active = false;
    };
  }, [modoCadastro, allPacotes]);

  // Gera os QR Codes atuais dos Gaylords quando estiver na aba Gaylord
  useEffect(() => {
    if (modoCadastro !== 'GAYLORD' || allGaylords.length === 0) return;
    let active = true;
    Promise.all(
      allGaylords.map(async (g) => ({
        codigo: g.codigo,
        url: await generateQrDataUrl(g.codigo, 180, { withLogo: true }),
      }))
    ).then((entries) => {
      if (!active) return;
      const map: Record<string, string> = {};
      entries.forEach((e) => {
        map[e.codigo] = e.url;
      });
      setGaylordQrMap(map);
    });
    return () => {
      active = false;
    };
  }, [modoCadastro, allGaylords]);

  const openGaylords = allGaylords.filter((g) => g.status === 'ABERTO');

  const parsedCfgSemid = parseSemidNumber(cfgSemidInput);
  const parsedCfgGaylord = parseGaylordNumber(cfgGaylordInput);

  const handleToggleConfig = () => {
    setErroForm(null);
    if (!configOpen) {
      setCfgSemidInput(String(sequenceState.semid_atual));
      setCfgGaylordInput(String(sequenceState.gaylord_atual));
    }
    setConfigOpen((prev) => !prev);
  };

  const handleSaveSequenceConfig = async (e: FormEvent) => {
    e.preventDefault();
    if (parsedCfgSemid === null) {
      setErroForm('Informe um número ou código SEMID válido (ex.: 5136 ou SEMID_SSP21_5136).');
      return;
    }
    if (parsedCfgGaylord === null) {
      setErroForm('Informe um número ou código Gaylord válido (ex.: 324 ou G0324_SSP21).');
      return;
    }

    setSavingConfig(true);
    setErroForm(null);
    setAvisoEtiqueta(null);
    try {
      const updated = await updateSequenceControlFirestore({
        semidAtual: parsedCfgSemid,
        gaylordAtual: parsedCfgGaylord,
      });
      setSequenceState(updated);
      const nextSemid = formatSemid(updated.semid_atual + 1);
      const nextGaylord = formatGaylordCode(updated.gaylord_atual + 1);

      if (modoCadastro === 'PACOTE' && descricaoPacote.trim()) {
        setPreviewLabels([
          {
            tipo: 'PACOTE',
            codigo: nextSemid,
            subtitulo: descricaoPacote.trim(),
          },
        ]);
      }
      if (modoCadastro === 'GAYLORD' && obsGaylord.trim()) {
        setPreviewLabels([{ tipo: 'GAYLORD', codigo: nextGaylord }]);
      }

      setConfigOpen(false);
      setAvisoEtiqueta(
        `Sequência salva. Próximo SEMID: ${nextSemid} | Próximo Gaylord: ${nextGaylord}.`
      );
    } catch (err: unknown) {
      setErroForm(formatFirestoreUiError(err));
    } finally {
      setSavingConfig(false);
    }
  };

  const handleSwitchMode = (nextMode: 'PACOTE' | 'GAYLORD') => {
    setModoCadastro(nextMode);
    setErroForm(null);
    setAvisoEtiqueta(null);
    if (nextMode === 'GAYLORD') {
      setPreviewLabels(
        obsGaylord.trim()
          ? [{ tipo: 'GAYLORD', codigo: formatGaylordCode(sequenceState.gaylord_atual + 1) }]
          : []
      );
    } else {
      setPreviewLabels(
        descricaoPacote.trim()
          ? [
              {
                tipo: 'PACOTE',
                codigo: formatSemid(sequenceState.semid_atual + 1),
                subtitulo: descricaoPacote.trim(),
              },
            ]
          : []
      );
    }
  };

  const handleQuickCreateGaylord = async () => {
    setErroForm(null);
    try {
      const [created] = await createGaylordsFirestore(1);
      if (created) {
        setGaylordId(created.id);
        setPreviewLabels([{ tipo: 'GAYLORD', codigo: created.codigo }]);
        setAvisoEtiqueta(`Gaylord ${created.codigo} criado e selecionado.`);
      }
    } catch (err: unknown) {
      setErroForm(formatFirestoreUiError(err));
    }
  };

  const handleRegistrarPacote = async (e: FormEvent) => {
    e.preventDefault();
    if (!descricaoPacote.trim()) {
      setErroForm('Informe o nome ou descrição do produto para registrar o pacote.');
      descInputRef.current?.focus();
      return;
    }

    setSubmitting(true);
    setErroForm(null);
    setAvisoEtiqueta(null);
    try {
      const pacote = await createPacoteFirestore({
        descricao: descricaoPacote.trim(),
        categoria: categoria.trim(),
        quantidade: Math.max(1, Number(quantidadeItens) || 1),
        observacao: observacao.trim(),
        gaylord_id: gaylordId || null,
      });

      const nextLabel: LabelData = {
        tipo: 'PACOTE',
        codigo: pacote.semid,
        subtitulo: pacote.descricao,
      };
      setPreviewLabels([nextLabel]);
      setAvisoEtiqueta(`Pacote ${pacote.semid} salvo no Firebase.`);

      // Limpa apenas dados do produto, mantendo Gaylord para registros consecutivos
      setDescricaoPacote('');
      setCategoria('');
      setQuantidadeItens(1);
      setObservacao('');
      setTimeout(() => {
        descInputRef.current?.focus();
      }, 30);
    } catch (err: unknown) {
      setErroForm(formatFirestoreUiError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleGerarGaylord = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErroForm(null);
    setAvisoEtiqueta(null);
    try {
      const items = await createGaylordsFirestore(qtdGaylords, obsGaylord);
      const labels: LabelData[] = items.map((item) => ({
        tipo: 'GAYLORD',
        codigo: item.codigo,
      }));
      setPreviewLabels(labels);
      setObsGaylord('');
      setQtdGaylords(1);
      setAvisoEtiqueta(
        labels.length === 1
          ? `Gaylord ${labels[0].codigo} salvo no Firebase.`
          : `${labels.length} Gaylords salvos (${labels[0].codigo} até ${labels[labels.length - 1].codigo}).`
      );
    } catch (err: unknown) {
      setErroForm(formatFirestoreUiError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handlePrint = (labels: LabelData[]) => {
    if (labels.length === 0) return;
    setPrintLabels(labels);
    setTimeout(() => {
      window.print();
    }, 180);
  };

  const handleCopyPacotesSpreadsheet = async () => {
    if (allPacotes.length === 0) return;
    const sanitizeCell = (val: string) => val.replace(/[\t\r\n]+/g, ' ').trim();
    const tsv = [
      'SEMID\tDESCRICAO',
      ...allPacotes.map((p) => `${sanitizeCell(p.semid)}\t${sanitizeCell(p.descricao)}`),
    ].join('\n');

    let copied = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(tsv);
        copied = true;
      }
    } catch {
      copied = false;
    }

    if (!copied) {
      try {
        const textarea = document.createElement('textarea');
        textarea.value = tsv;
        textarea.setAttribute('readonly', '');
        textarea.style.position = 'fixed';
        textarea.style.left = '-9999px';
        document.body.appendChild(textarea);
        textarea.select();
        copied = document.execCommand('copy');
        document.body.removeChild(textarea);
      } catch {
        copied = false;
      }
    }

    if (copied) {
      setPacotesCopied(true);
      setAvisoEtiqueta(
        `${allPacotes.length} produto(s) copiado(s) para planilha (SEMID e DESCRICAO).`
      );
      setTimeout(() => setPacotesCopied(false), 2500);
    } else {
      setErroForm('Não foi possível copiar para a área de transferência.');
    }
  };

  const getSelectedPacoteLabels = (semidList: string[]): LabelData[] => {
    const selectedSet = new Set(semidList);
    return allPacotes
      .filter((p) => selectedSet.has(p.semid))
      .map((p) => ({
        tipo: 'PACOTE' as const,
        codigo: p.semid,
        subtitulo: p.descricao,
      }));
  };

  const handleToggleSelectSemid = (semid: string) => {
    setSelectedSemids((prev) => {
      const next = prev.includes(semid)
        ? prev.filter((id) => id !== semid)
        : [...prev, semid];
      const nextLabels = getSelectedPacoteLabels(next);
      setPreviewLabels(nextLabels);
      return next;
    });
  };

  const handleToggleSelectAllSemids = () => {
    if (allPacotes.length === 0) return;
    if (selectedSemids.length === allPacotes.length) {
      setSelectedSemids([]);
      setPreviewLabels([]);
    } else {
      const allIds = allPacotes.map((p) => p.semid);
      setSelectedSemids(allIds);
      setPreviewLabels(
        allPacotes.map((p) => ({
          tipo: 'PACOTE',
          codigo: p.semid,
          subtitulo: p.descricao,
        }))
      );
    }
  };

  const handleDeleteSemid = async (semid: string) => {
    setDeletingSemid(semid);
    setErroForm(null);
    setAvisoEtiqueta(null);
    try {
      await deletePacoteFirestore(semid);
      setSelectedSemids((prev) => prev.filter((id) => id !== semid));
      setPreviewLabels((prev) => prev.filter((l) => l.codigo !== semid));
      setAvisoEtiqueta(`Pacote ${semid} apagado.`);
    } catch (err: unknown) {
      setErroForm(formatFirestoreUiError(err));
    } finally {
      setDeletingSemid(null);
    }
  };

  const handleDeleteSelectedSemids = async () => {
    if (selectedSemids.length === 0) return;
    setDeletingBatch(true);
    setErroForm(null);
    setAvisoEtiqueta(null);
    const toDelete = [...selectedSemids];
    try {
      for (const semid of toDelete) {
        await deletePacoteFirestore(semid);
      }
      setSelectedSemids([]);
      setPreviewLabels([]);
      setAvisoEtiqueta(`${toDelete.length} pacote(s) SEMID apagado(s).`);
    } catch (err: unknown) {
      setErroForm(formatFirestoreUiError(err));
    } finally {
      setDeletingBatch(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900">

      {/* Conteúdo principal */}
      <main className="max-w-5xl mx-auto px-4 sm:px-6 py-6 print:hidden">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Coluna Esquerda: Registrar Pacote SEMID ou Gerar Gaylord + Lista de Gaylords quando em modo Gaylord */}
          <div className="lg:col-span-6 space-y-5">
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex items-center gap-2">
                <div className="flex-1 flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                  <button
                    type="button"
                    onClick={() => handleSwitchMode('PACOTE')}
                    className={`flex-1 py-2 px-3 text-xs font-semibold rounded-md transition-colors ${
                      modoCadastro === 'PACOTE'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Registrar Pacote (SEMID)
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSwitchMode('GAYLORD')}
                    className={`flex-1 py-2 px-3 text-xs font-semibold rounded-md transition-colors ${
                      modoCadastro === 'GAYLORD'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Gerar Gaylord (HU)
                  </button>
                </div>

                <button
                  type="button"
                  onClick={handleToggleConfig}
                  title="Configurar último SEMID e Gaylord"
                  className={`p-2.5 rounded-lg border text-xs font-semibold transition-colors shrink-0 ${
                    configOpen
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50 hover:text-slate-900'
                  }`}
                >
                  <Settings className="w-4 h-4" />
                </button>
              </div>

              {configOpen && (
                <form
                  onSubmit={handleSaveSequenceConfig}
                  className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
                      Configurar último ID gerado
                    </h3>
                    <button
                      type="button"
                      onClick={() => setConfigOpen(false)}
                      className="p-1 text-slate-500 hover:text-slate-900 rounded"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-800 mb-1">
                        Último SEMID
                      </label>
                      <input
                        type="text"
                        value={cfgSemidInput}
                        onChange={(e) => setCfgSemidInput(e.target.value)}
                        placeholder="Ex.: 5136 ou SEMID_SSP21_5136"
                        className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                      />
                      <p className="mt-1 text-[11px] font-mono text-slate-600">
                        {parsedCfgSemid !== null ? (
                          <>
                            Próximo:{' '}
                            <span className="font-semibold text-slate-900">
                              {formatSemid(parsedCfgSemid + 1)}
                            </span>
                          </>
                        ) : (
                          <span className="text-red-600">Código SEMID inválido</span>
                        )}
                      </p>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-800 mb-1">
                        Último Gaylord
                      </label>
                      <input
                        type="text"
                        value={cfgGaylordInput}
                        onChange={(e) => setCfgGaylordInput(e.target.value)}
                        placeholder="Ex.: 324 ou G0324_SSP21"
                        className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                      />
                      <p className="mt-1 text-[11px] font-mono text-slate-600">
                        {parsedCfgGaylord !== null ? (
                          <>
                            Próximo:{' '}
                            <span className="font-semibold text-slate-900">
                              {formatGaylordCode(parsedCfgGaylord + 1)}
                            </span>
                          </>
                        ) : (
                          <span className="text-red-600">Código Gaylord inválido</span>
                        )}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setConfigOpen(false)}
                      className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      disabled={savingConfig || parsedCfgSemid === null || parsedCfgGaylord === null}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>{savingConfig ? 'Salvando...' : 'Salvar sequência'}</span>
                    </button>
                  </div>
                </form>
              )}

              {erroForm && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-900 space-y-2">
                  <p>{erroForm}</p>
                  {erroForm.includes('Permissão negada') && (
                    <div className="space-y-2 pt-1">
                      <p className="text-[11px] text-red-800">
                        No Console do Firebase (projeto <span className="font-mono font-semibold">destinacao</span> → Firestore Database → Regras), cole as regras abaixo e publique:
                      </p>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await navigator.clipboard.writeText(FIRESTORE_RULES_SNIPPET);
                              setRulesCopied(true);
                              setTimeout(() => setRulesCopied(false), 2500);
                            } catch {
                              // ignore clipboard restrictions
                            }
                          }}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-red-900 text-white rounded font-semibold text-[11px] hover:bg-red-950"
                        >
                          <Copy className="w-3 h-3" />
                          <span>{rulesCopied ? 'Regras copiadas' : 'Copiar Regras do Firestore'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setErroForm(null);
                            setRetryTick((t) => t + 1);
                          }}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-white text-red-900 border border-red-300 rounded font-semibold text-[11px] hover:bg-red-100"
                        >
                          <RefreshCw className="w-3 h-3" />
                          <span>Tentar novamente</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {modoCadastro === 'PACOTE' ? (
                <form onSubmit={handleRegistrarPacote} className="space-y-3.5">
                  <h2 className="text-base font-bold text-slate-900">Registrar Pacote SEMID</h2>

                  <div>
                    <label className="block text-xs font-semibold text-slate-800 mb-1">
                      Nome / Descrição do produto *
                    </label>
                    <input
                      ref={descInputRef}
                      type="text"
                      required
                      maxLength={300}
                      value={descricaoPacote}
                      onChange={(e) => {
                        const val = e.target.value;
                        setDescricaoPacote(val);
                        const clean = val.trim();
                        if (clean) {
                          setPreviewLabels([
                            {
                              tipo: 'PACOTE',
                              codigo: formatSemid(sequenceState.semid_atual + 1),
                              subtitulo: clean,
                            },
                          ]);
                        } else {
                          setPreviewLabels([]);
                        }
                      }}
                      placeholder="Ex.: Celular Samsung, Fone Bluetooth, 6 garrafas..."
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Categoria (opcional)
                      </label>
                      <input
                        type="text"
                        list="categorias-ssp21"
                        maxLength={120}
                        value={categoria}
                        onChange={(e) => setCategoria(e.target.value)}
                        placeholder="Selecione ou digite"
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                      />
                      <datalist id="categorias-ssp21">
                        {CATEGORIAS_SUGERIDAS.map((cat) => (
                          <option key={cat} value={cat} />
                        ))}
                      </datalist>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Qtd de itens
                      </label>
                      <input
                        type="number"
                        min={1}
                        required
                        value={quantidadeItens}
                        onChange={(e) => setQuantidadeItens(Math.max(1, Number(e.target.value) || 1))}
                        className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                      />
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-xs font-medium text-slate-700">
                        Gaylord de armazenamento
                      </label>
                      <button
                        type="button"
                        onClick={handleQuickCreateGaylord}
                        className="text-[11px] font-semibold text-slate-700 hover:text-slate-950 underline"
                      >
                        + Novo Gaylord
                      </button>
                    </div>
                    <select
                      value={gaylordId}
                      onChange={(e) => setGaylordId(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                    >
                      <option value="">Aguardando armazenamento</option>
                      {openGaylords.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.codigo} ({g.total_pacotes} pct)
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Observações (opcional)
                    </label>
                    <input
                      type="text"
                      maxLength={500}
                      value={observacao}
                      onChange={(e) => setObservacao(e.target.value)}
                      placeholder="Local encontrado, embalagem violada, avaria..."
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-sm font-semibold rounded-lg transition-colors"
                  >
                    <Plus className="w-4 h-4" />
                    <span>{submitting ? 'Registrando...' : 'Registrar Pacote e Gerar SEMID'}</span>
                  </button>
                </form>
              ) : (
                <form onSubmit={handleGerarGaylord} className="space-y-4">
                  <h2 className="text-base font-bold text-slate-900">Gerar HU de Gaylord</h2>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Observação / Setor (opcional)
                      </label>
                      <input
                        type="text"
                        maxLength={300}
                        value={obsGaylord}
                        onChange={(e) => {
                          const val = e.target.value;
                          setObsGaylord(val);
                          if (val.trim()) {
                            setPreviewLabels([
                              {
                                tipo: 'GAYLORD',
                                codigo: formatGaylordCode(sequenceState.gaylord_atual + 1),
                              },
                            ]);
                          } else {
                            setPreviewLabels([]);
                          }
                        }}
                        placeholder="Ex.: Corredor B, Doca 02..."
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Quantidade
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={50}
                        value={qtdGaylords}
                        onChange={(e) =>
                          setQtdGaylords(Math.min(50, Math.max(1, Number(e.target.value) || 1)))
                        }
                        className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-sm font-semibold rounded-lg transition-colors"
                  >
                    <Plus className="w-4 h-4" />
                    <span>
                      {submitting
                        ? 'Gerando...'
                        : qtdGaylords > 1
                          ? `Gerar ${qtdGaylords} Gaylords`
                          : 'Gerar Gaylord'}
                    </span>
                  </button>
                </form>
              )}
            </div>

            {/* Lista de Produtos com SEMID exibida no modo Pacote SEMID */}
            {modoCadastro === 'PACOTE' && (
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <input
                        type="checkbox"
                        checked={
                          allPacotes.length > 0 &&
                          selectedSemids.length === allPacotes.length
                        }
                        disabled={loadingPacotes || allPacotes.length === 0}
                        onChange={handleToggleSelectAllSemids}
                        title="Selecionar todos os SEMIDs"
                        className="w-4 h-4 rounded border-slate-300 text-slate-900 focus:ring-slate-900 cursor-pointer"
                      />
                      <h3 className="text-sm font-bold text-slate-900">
                        Lista de Produtos SEMID ({allPacotes.length})
                      </h3>
                    </div>

                    <button
                      type="button"
                      disabled={loadingPacotes || allPacotes.length === 0}
                      onClick={handleCopyPacotesSpreadsheet}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-white hover:bg-slate-50 disabled:opacity-40 text-slate-800 border border-slate-300 text-xs font-semibold rounded-lg transition-colors"
                    >
                      {pacotesCopied ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>{pacotesCopied ? 'Copiado!' : 'Copiar planilha'}</span>
                    </button>
                  </div>

                  {selectedSemids.length > 0 && (
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                      <span className="text-xs font-semibold text-slate-700">
                        {selectedSemids.length} selecionado(s) · 4 por página
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            handlePrint(getSelectedPacoteLabels(selectedSemids))
                          }
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg transition-colors"
                        >
                          <Printer className="w-3.5 h-3.5" />
                          <span>Imprimir ({selectedSemids.length})</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            exportLabelsToPdf(
                              getSelectedPacoteLabels(selectedSemids),
                              labelConfig
                            )
                          }
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 text-xs font-semibold rounded-lg transition-colors"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>PDF (4/pág)</span>
                        </button>
                        <button
                          type="button"
                          disabled={deletingBatch}
                          onClick={handleDeleteSelectedSemids}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-red-50 hover:bg-red-100 disabled:opacity-50 text-red-700 border border-red-200 text-xs font-semibold rounded-lg transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>{deletingBatch ? 'Apagando...' : 'Apagar'}</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                <div className="divide-y divide-slate-100 max-h-[380px] overflow-y-auto">
                  {loadingPacotes ? (
                    Array.from({ length: 4 }).map((_, idx) => (
                      <div key={idx} className="px-4 py-3 flex items-center gap-3.5 animate-pulse">
                        <div className="w-4 h-4 bg-slate-200 rounded shrink-0" />
                        <div className="w-14 h-14 bg-slate-200 rounded-lg shrink-0" />
                        <div className="flex-1 min-w-0 space-y-2">
                          <div className="flex items-center gap-2">
                            <div className="h-3.5 w-32 bg-slate-200 rounded" />
                            <div className="h-3.5 w-16 bg-slate-200 rounded" />
                          </div>
                          <div className="h-3 w-48 bg-slate-200 rounded" />
                          <div className="h-2.5 w-40 bg-slate-100 rounded" />
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <div className="w-8 h-8 bg-slate-200 rounded-lg" />
                          <div className="w-8 h-8 bg-slate-200 rounded-lg" />
                        </div>
                      </div>
                    ))
                  ) : allPacotes.length === 0 ? (
                    <div className="p-6 text-center text-xs text-slate-500">
                      Nenhum produto SEMID registrado ainda.
                    </div>
                  ) : (
                    allPacotes.map((p) => {
                      const labelData: LabelData = {
                        tipo: 'PACOTE',
                        codigo: p.semid,
                        subtitulo: p.descricao,
                      };
                      const isSelected = selectedSemids.includes(p.semid);
                      const isActivePreview = previewLabels.some(
                        (lbl) => lbl.tipo === 'PACOTE' && lbl.codigo === p.semid
                      );
                      return (
                        <div
                          key={p.id}
                          onClick={() => {
                            setPreviewLabels([labelData]);
                            setAvisoEtiqueta(`Etiqueta ${p.semid} selecionada.`);
                          }}
                          className={`px-4 py-3 flex items-center gap-3 cursor-pointer transition-colors ${
                            isSelected || isActivePreview ? 'bg-slate-50' : 'hover:bg-slate-50'
                          }`}
                        >
                          <div
                            onClick={(e) => e.stopPropagation()}
                            className="flex items-center shrink-0"
                          >
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => handleToggleSelectSemid(p.semid)}
                              className="w-4 h-4 rounded border-slate-300 text-slate-900 focus:ring-slate-900 cursor-pointer"
                            />
                          </div>

                          <div className="w-14 h-14 bg-white border border-slate-200 rounded-lg flex items-center justify-center shrink-0 p-1">
                            {pacoteQrMap[p.semid] ? (
                              <img
                                src={pacoteQrMap[p.semid]}
                                alt={`QR ${p.semid}`}
                                className="w-full h-full object-contain"
                              />
                            ) : (
                              <div className="w-full h-full bg-slate-200 rounded animate-pulse" />
                            )}
                          </div>

                          <div className="flex-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono text-sm font-bold text-slate-900">
                                {p.semid}
                              </span>
                              <PacoteStatusBadge status={p.status} />
                            </div>
                            <p className="text-xs font-medium text-slate-800 truncate mt-0.5">
                              {p.descricao}
                            </p>
                            <p className="text-[11px] text-slate-500 font-mono tabular-nums mt-0.5 truncate">
                              {p.quantidade} item(ns) ·{' '}
                              {p.gaylord_codigo ?? 'Aguardando'} ·{' '}
                              {formatDateTimePt(p.criado_em)}
                            </p>
                          </div>

                          <div
                            className="flex items-center gap-1 shrink-0"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              title="Imprimir etiqueta"
                              onClick={() => handlePrint([labelData])}
                              className="p-2 text-slate-700 hover:text-slate-900 hover:bg-slate-200/70 rounded-lg transition-colors"
                            >
                              <Printer className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              title="Baixar PDF"
                              onClick={() => exportLabelsToPdf([labelData], labelConfig)}
                              className="p-2 text-slate-700 hover:text-slate-900 hover:bg-slate-200/70 rounded-lg transition-colors"
                            >
                              <Download className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              title="Apagar SEMID"
                              disabled={deletingSemid === p.semid}
                              onClick={() => handleDeleteSemid(p.semid)}
                              className="p-2 text-red-600 hover:text-red-800 hover:bg-red-50 disabled:opacity-40 rounded-lg transition-colors"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            )}

            {/* Lista de Gaylords com o QR Code atual exibida apenas no modo Gaylord */}
            {modoCadastro === 'GAYLORD' && (
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-slate-900">
                    Lista de Gaylords ({allGaylords.length})
                  </h3>
                </div>

                <div className="divide-y divide-slate-100 max-h-[380px] overflow-y-auto">
                  {loadingGaylords ? (
                    Array.from({ length: 4 }).map((_, idx) => (
                      <div key={idx} className="px-4 py-3 flex items-center gap-3.5 animate-pulse">
                        <div className="w-14 h-14 bg-slate-200 rounded-lg shrink-0" />
                        <div className="flex-1 min-w-0 space-y-2">
                          <div className="flex items-center gap-2">
                            <div className="h-3.5 w-28 bg-slate-200 rounded" />
                            <div className="h-3.5 w-16 bg-slate-200 rounded" />
                          </div>
                          <div className="h-3 w-44 bg-slate-200 rounded" />
                          <div className="h-2.5 w-36 bg-slate-100 rounded" />
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <div className="w-8 h-8 bg-slate-200 rounded-lg" />
                          <div className="w-8 h-8 bg-slate-200 rounded-lg" />
                        </div>
                      </div>
                    ))
                  ) : allGaylords.length === 0 ? (
                    <div className="p-6 text-center text-xs text-slate-500">
                      Nenhum Gaylord cadastrado ainda.
                    </div>
                  ) : (
                    allGaylords.map((g) => {
                      const isActivePreview = previewLabels.some(
                        (lbl) => lbl.tipo === 'GAYLORD' && lbl.codigo === g.codigo
                      );
                      return (
                        <div
                          key={g.id}
                          onClick={() => {
                            setPreviewLabels([{ tipo: 'GAYLORD', codigo: g.codigo }]);
                            setAvisoEtiqueta(`Etiqueta do Gaylord ${g.codigo} selecionada.`);
                          }}
                          className={`px-4 py-3 flex items-center gap-3.5 cursor-pointer transition-colors ${
                            isActivePreview ? 'bg-slate-50' : 'hover:bg-slate-50'
                          }`}
                        >
                          <div className="w-14 h-14 bg-white border border-slate-200 rounded-lg flex items-center justify-center shrink-0 p-1">
                            {gaylordQrMap[g.codigo] ? (
                              <img
                                src={gaylordQrMap[g.codigo]}
                                alt={`QR ${g.codigo}`}
                                className="w-full h-full object-contain"
                              />
                            ) : (
                              <div className="w-full h-full bg-slate-200 rounded animate-pulse" />
                            )}
                          </div>

                          <div className="flex-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono text-sm font-bold text-slate-900">
                                {g.codigo}
                              </span>
                              <GaylordStatusBadge status={g.status} />
                            </div>
                            <p className="text-xs text-slate-600 truncate mt-0.5">
                              {g.observacao || 'Sem observação'}
                            </p>
                            <p className="text-[11px] text-slate-500 font-mono tabular-nums mt-0.5">
                              {g.total_pacotes} pacote(s) · {formatDateTimePt(g.criado_em)}
                            </p>
                          </div>

                          <div
                            className="flex items-center gap-1 shrink-0"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              title="Imprimir etiqueta"
                              onClick={() => handlePrint([{ tipo: 'GAYLORD', codigo: g.codigo }])}
                              className="p-2 text-slate-700 hover:text-slate-900 hover:bg-slate-200/70 rounded-lg transition-colors"
                            >
                              <Printer className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              title="Baixar PDF"
                              onClick={() =>
                                exportLabelsToPdf(
                                  [{ tipo: 'GAYLORD', codigo: g.codigo }],
                                  labelConfig
                                )
                              }
                              className="p-2 text-slate-700 hover:text-slate-900 hover:bg-slate-200/70 rounded-lg transition-colors"
                            >
                              <Download className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Coluna Direita: Etiqueta Pronta + Resumo do Pacote */}
          <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-bold text-slate-900">
                Etiqueta ({previewLabels.length})
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={previewLabels.length === 0}
                  onClick={() => handlePrint(previewLabels)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white text-xs font-semibold rounded-lg"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Imprimir</span>
                </button>
                <button
                  type="button"
                  disabled={previewLabels.length === 0}
                  onClick={() => exportLabelsToPdf(previewLabels, labelConfig)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white hover:bg-slate-50 disabled:opacity-40 text-slate-800 border border-slate-300 text-xs font-semibold rounded-lg"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>PDF</span>
                </button>
              </div>
            </div>

            {avisoEtiqueta && (
              <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-800 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{avisoEtiqueta}</span>
              </div>
            )}

            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 flex flex-col items-center gap-4 max-h-[460px] overflow-y-auto">
              {previewLabels.length === 0 ? (
                <div
                  className="bg-white border border-slate-300 mx-auto"
                  style={{
                    width: `${Math.min(340, Math.max(220, labelConfig.largura_mm * 3.1))}px`,
                    aspectRatio: `${labelConfig.largura_mm / labelConfig.altura_mm}`,
                  }}
                />
              ) : (
                <>
                  {previewLabels.slice(0, 5).map((lbl, idx) => (
                    <LabelCard
                      key={`${lbl.codigo}-${idx}`}
                      label={lbl}
                      widthMm={labelConfig.largura_mm}
                      heightMm={labelConfig.altura_mm}
                    />
                  ))}
                  {previewLabels.length > 5 && (
                    <p className="text-xs text-slate-500">
                      + {previewLabels.length - 5} etiqueta(s) incluída(s) na impressão e PDF
                    </p>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      </main>

      {/* Folha oculta usada exclusivamente na impressão */}
      {printLabels.length > 0 && (
        <PrintSheetContainer
          labels={printLabels}
          widthMm={labelConfig.largura_mm}
          heightMm={labelConfig.altura_mm}
          modo={labelConfig.modo_impressao}
        />
      )}
    </div>
  );
}
