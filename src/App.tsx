import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import jsQR from 'jsqr';
import {
  Camera,
  CameraOff,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Lock,
  Plus,
  Printer,
  RefreshCw,
  Save,
  ScanLine,
  Settings,
  Trash2,
  Unlock,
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
  deleteGaylordFirestore,
  deletePacoteFirestore,
  formatFirestoreUiError,
  formatGaylordCode,
  formatSemid,
  getPacoteBySemidFirestore,
  parseGaylordNumber,
  parseSemidNumber,
  subscribeGaylords,
  subscribePacotes,
  subscribeSequenceControl,
  updateSequenceControlFirestore,
  type SequenceControlState,
} from './lib/firestoreStore.ts';
import {
  exportLabelsToPdf,
  generateQrDataUrl,
  playScannerBeep,
  type LabelData,
} from './lib/qrAndPdf.ts';
import type { ConfiguracaoEtiqueta, GaylordComContagem, PacoteSemid } from './types/ssp21.ts';

interface BipadoItem {
  semid: string;
  descricao: string;
  gaylord_codigo: string | null;
  quantidade: number;
  status: PacoteSemid['status'];
  bipado_em: string;
}

const BIPADOS_STORAGE_KEY = 'ssp21_bipados_v1';

function extractSemidFromScan(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const embedded = trimmed.match(/SEMID[_\-\s]*SSP21[_\-\s]*(\d+)/i);
  if (embedded) {
    const val = Number.parseInt(embedded[1], 10);
    return Number.isSafeInteger(val) && val >= 0 ? formatSemid(val) : null;
  }
  const num = parseSemidNumber(trimmed);
  return num !== null ? formatSemid(num) : null;
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback below
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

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
      allow read, update, delete: if true;
      allow create: if pacoteId.matches('^SEMID_SSP21_[0-9]+$')
        && request.resource.data.descricao is string
        && request.resource.data.descricao.size() >= 1
        && request.resource.data.descricao.size() <= 300;
    }
    match /gaylords/{gaylordId} {
      allow read, delete: if true;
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
  const biparInputRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastCameraScanRef = useRef<{ code: string; at: number }>({ code: '', at: 0 });

  const [labelConfig] = useState<ConfiguracaoEtiqueta>({
    largura_mm: 100,
    altura_mm: 100,
    modo_impressao: 'termica',
  });

  // Modo principal: Registrar Pacote SEMID, Gerar Gaylord HU ou Bipar Pacotes
  const [modoCadastro, setModoCadastro] = useState<'PACOTE' | 'GAYLORD' | 'BIPAR'>('PACOTE');

  // Campos de Registro de Pacote SEMID
  const [descricaoPacote, setDescricaoPacote] = useState('');
  const [categoria, setCategoria] = useState('');
  const [quantidadeItens, setQuantidadeItens] = useState(1);
  const [gaylordId, setGaylordId] = useState('');
  const [observacao, setObservacao] = useState('');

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

  // Seleção múltipla e exclusão de SEMIDs e Gaylords
  const [selectedSemids, setSelectedSemids] = useState<string[]>([]);
  const [deletingSemid, setDeletingSemid] = useState<string | null>(null);
  const [deletingBatch, setDeletingBatch] = useState(false);
  const [selectedGaylords, setSelectedGaylords] = useState<string[]>([]);
  const [deletingGaylord, setDeletingGaylord] = useState<string | null>(null);
  const [deletingGaylordBatch, setDeletingGaylordBatch] = useState(false);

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

  // Folha oculta para impressão e popup pós-registro
  const [printLabels, setPrintLabels] = useState<LabelData[]>([]);
  const [printPopupLabels, setPrintPopupLabels] = useState<LabelData[] | null>(null);

  // Estado do modo Bipar Pacotes (leitor USB/Bluetooth, câmera ou digitação)
  const [biparInput, setBiparInput] = useState('');
  const biparLatestRef = useRef('');
  const [travarBip, setTravarBip] = useState(true);
  const travarBipRef = useRef(true);
  travarBipRef.current = travarBip;
  const [biparProcessing, setBiparProcessing] = useState(false);
  const [biparFeedback, setBiparFeedback] = useState<{
    kind: 'ok' | 'warn' | 'err';
    text: string;
  } | null>(null);
  const [bipadosList, setBipadosList] = useState<BipadoItem[]>(() => {
    try {
      const raw = localStorage.getItem(BIPADOS_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const [bipadosCopied, setBipadosCopied] = useState(false);
  const [copiedSingleSemid, setCopiedSingleSemid] = useState<string | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);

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
        const validCodes = new Set(items.map((g) => g.codigo));
        setSelectedGaylords((prev) => prev.filter((id) => validCodes.has(id)));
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

  // Persiste lista de pacotes bipados no navegador para usar e copiar depois
  useEffect(() => {
    try {
      localStorage.setItem(BIPADOS_STORAGE_KEY, JSON.stringify(bipadosList));
    } catch {
      // ignore storage errors
    }
  }, [bipadosList]);

  // Atualiza descrições/status dos bipados quando houver dados mais recentes no Firestore
  useEffect(() => {
    if (allPacotes.length === 0 || bipadosList.length === 0) return;
    const bySemid = new Map(allPacotes.map((p) => [p.semid, p]));
    let changed = false;
    const synced = bipadosList.map((item) => {
      const fresh = bySemid.get(item.semid);
      if (!fresh) return item;
      if (
        fresh.descricao !== item.descricao ||
        fresh.gaylord_codigo !== item.gaylord_codigo ||
        fresh.status !== item.status ||
        fresh.quantidade !== item.quantidade
      ) {
        changed = true;
        return {
          ...item,
          descricao: fresh.descricao,
          gaylord_codigo: fresh.gaylord_codigo,
          status: fresh.status,
          quantidade: fresh.quantidade,
        };
      }
      return item;
    });
    if (changed) {
      setBipadosList(synced);
    }
  }, [allPacotes, bipadosList]);

  // Gera os QR Codes atuais dos pacotes SEMID nas abas PACOTE e BIPAR
  useEffect(() => {
    if (modoCadastro === 'GAYLORD') return;
    const codigos =
      modoCadastro === 'PACOTE'
        ? allPacotes.map((p) => p.semid)
        : Array.from(new Set(bipadosList.map((b) => b.semid)));
    if (codigos.length === 0) return;

    let active = true;
    Promise.all(
      codigos.map(async (codigo) => ({
        codigo,
        url: await generateQrDataUrl(codigo, 180),
      }))
    ).then((entries) => {
      if (!active) return;
      setPacoteQrMap((prev) => {
        const next = { ...prev };
        entries.forEach((e) => {
          next[e.codigo] = e.url;
        });
        return next;
      });
    });
    return () => {
      active = false;
    };
  }, [modoCadastro, allPacotes, bipadosList]);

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

  const stopCamera = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  }, []);

  useEffect(() => {
    return () => stopCamera();
  }, [stopCamera]);

  useEffect(() => {
    if (modoCadastro !== 'BIPAR') {
      stopCamera();
    } else {
      setTimeout(() => biparInputRef.current?.focus(), 40);
    }
  }, [modoCadastro, stopCamera]);

  const handleBiparValue = useCallback(
    async (rawCode: string) => {
      if (biparProcessing) return;
      const semid = extractSemidFromScan(rawCode);
      if (!semid) {
        playScannerBeep('error');
        setBiparFeedback({
          kind: 'err',
          text: 'QR Code inválido. Bipe um pacote SEMID_SSP21_XXXX.',
        });
        biparLatestRef.current = '';
        setBiparInput('');
        biparInputRef.current?.focus({ preventScroll: true });
        return;
      }

      setBiparProcessing(true);
      setBiparFeedback(null);
      try {
        let found = allPacotes.find((p) => p.semid === semid) ?? null;
        if (!found) {
          found = await getPacoteBySemidFirestore(semid);
        }

        if (!found) {
          playScannerBeep('error');
          setBiparFeedback({
            kind: 'err',
            text: `${semid} não encontrado no sistema.`,
          });
          biparLatestRef.current = '';
          setBiparInput('');
          return;
        }

        setPreviewLabels([
          {
            tipo: 'PACOTE',
            codigo: found.semid,
            subtitulo: found.descricao,
          },
        ]);

        const alreadyExists = bipadosList.some((item) => item.semid === found.semid);
        if (alreadyExists) {
          playScannerBeep('warning');
          setBiparFeedback({
            kind: 'warn',
            text: `${found.semid} já está na lista — ${found.descricao}`,
          });
        } else {
          playScannerBeep('success');
          const entry: BipadoItem = {
            semid: found.semid,
            descricao: found.descricao,
            gaylord_codigo: found.gaylord_codigo,
            quantidade: found.quantidade,
            status: found.status,
            bipado_em: new Date().toISOString(),
          };
          setBipadosList((prev) => [entry, ...prev]);
          setBiparFeedback({
            kind: 'ok',
            text: `${found.semid} — ${found.descricao}`,
          });
        }
        biparLatestRef.current = '';
        setBiparInput('');
      } catch (err: unknown) {
        playScannerBeep('error');
        setBiparFeedback({
          kind: 'err',
          text: formatFirestoreUiError(err),
        });
      } finally {
        setBiparProcessing(false);
        setTimeout(() => biparInputRef.current?.focus({ preventScroll: true }), 20);
      }
    },
    [allPacotes, bipadosList, biparProcessing]
  );

  const handleBiparSubmit = (e: FormEvent) => {
    e.preventDefault();
    const val = (biparLatestRef.current || biparInput).trim();
    if (!val) return;
    handleBiparValue(val);
  };

  // Trava foco no campo do bip e captura leituras mesmo se clicar em outros lugares da página
  useEffect(() => {
    if (modoCadastro !== 'BIPAR' || !travarBip || configOpen || printPopupLabels) {
      return;
    }

    const focusScannerInput = () => {
      if (!travarBipRef.current) return;
      const el = biparInputRef.current;
      if (!el) return;
      const active = document.activeElement as HTMLElement | null;
      if (
        active &&
        active !== el &&
        (active.tagName === 'INPUT' ||
          active.tagName === 'TEXTAREA' ||
          active.tagName === 'SELECT')
      ) {
        return;
      }
      el.focus({ preventScroll: true });
    };

    const handlePointerOrClick = () => {
      setTimeout(() => {
        const selected = window.getSelection()?.toString();
        if (selected) return;
        focusScannerInput();
      }, 25);
    };

    const handleWindowFocus = () => {
      setTimeout(focusScannerInput, 25);
    };

    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const el = biparInputRef.current;
      if (!el) return;
      const active = document.activeElement as HTMLElement | null;
      if (active === el) return;
      if (
        active &&
        (active.tagName === 'INPUT' ||
          active.tagName === 'TEXTAREA' ||
          active.tagName === 'SELECT')
      ) {
        return;
      }

      if (e.key === 'Enter') {
        const buffered = biparLatestRef.current.trim();
        if (buffered) {
          e.preventDefault();
          el.focus({ preventScroll: true });
          handleBiparValue(buffered);
        }
        return;
      }

      if (e.key === 'Backspace') {
        e.preventDefault();
        el.focus({ preventScroll: true });
        const next = biparLatestRef.current.slice(0, -1);
        biparLatestRef.current = next;
        setBiparInput(next);
        return;
      }

      if (e.key.length === 1) {
        e.preventDefault();
        el.focus({ preventScroll: true });
        const next = biparLatestRef.current + e.key;
        biparLatestRef.current = next;
        setBiparInput(next);
      }
    };

    focusScannerInput();
    document.addEventListener('click', handlePointerOrClick, true);
    window.addEventListener('focus', handleWindowFocus);
    window.addEventListener('keydown', handleGlobalKeyDown, true);

    return () => {
      document.removeEventListener('click', handlePointerOrClick, true);
      window.removeEventListener('focus', handleWindowFocus);
      window.removeEventListener('keydown', handleGlobalKeyDown, true);
    };
  }, [modoCadastro, travarBip, configOpen, printPopupLabels, handleBiparValue]);

  const startCamera = async () => {
    setCameraError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('Navegador sem suporte à câmera. Use leitor USB/Bluetooth ou digite o SEMID.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
      });
      streamRef.current = stream;
      setCameraActive(true);

      setTimeout(() => {
        if (!videoRef.current) return;
        videoRef.current.srcObject = stream;
        videoRef.current.play().catch(() => undefined);

        const tick = () => {
          const video = videoRef.current;
          const canvas = canvasRef.current;
          if (!video || !canvas || !streamRef.current) return;

          if (video.readyState === video.HAVE_ENOUGH_DATA) {
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;
            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
              const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
              const decoded = jsQR(imgData.data, imgData.width, imgData.height, {
                inversionAttempts: 'dontInvert',
              });
              if (decoded?.data) {
                const now = Date.now();
                const val = decoded.data.trim().toUpperCase();
                if (
                  val !== lastCameraScanRef.current.code ||
                  now - lastCameraScanRef.current.at > 2200
                ) {
                  lastCameraScanRef.current = { code: val, at: now };
                  handleBiparValue(val);
                }
              }
            }
          }
          rafRef.current = requestAnimationFrame(tick);
        };
        rafRef.current = requestAnimationFrame(tick);
      }, 60);
    } catch {
      setCameraError(
        'Não foi possível acessar a câmera. Verifique as permissões ou use leitor USB/Bluetooth.'
      );
      stopCamera();
    }
  };

  const handleSwitchMode = (nextMode: 'PACOTE' | 'GAYLORD' | 'BIPAR') => {
    setModoCadastro(nextMode);
    setErroForm(null);
    setAvisoEtiqueta(null);
    if (nextMode === 'GAYLORD') {
      setPreviewLabels([]);
    } else if (nextMode === 'PACOTE') {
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
    } else {
      setPreviewLabels([]);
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
      setPrintLabels([nextLabel]);
      setPrintPopupLabels([nextLabel]);
      setAvisoEtiqueta(`Pacote ${pacote.semid} salvo no Firebase.`);

      // Limpa apenas dados do produto, mantendo Gaylord para registros consecutivos
      setDescricaoPacote('');
      setCategoria('');
      setQuantidadeItens(1);
      setObservacao('');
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
      const items = await createGaylordsFirestore(1);
      const labels: LabelData[] = items.map((item) => ({
        tipo: 'GAYLORD',
        codigo: item.codigo,
      }));
      setPreviewLabels(labels);
      if (labels[0]) {
        setAvisoEtiqueta(`Gaylord ${labels[0].codigo} salvo no Firebase.`);
      }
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

  const compareSemidAsc = (a: { semid: string }, b: { semid: string }) => {
    const numA = parseSemidNumber(a.semid);
    const numB = parseSemidNumber(b.semid);
    if (numA !== null && numB !== null && numA !== numB) {
      return numA - numB;
    }
    return a.semid.localeCompare(b.semid);
  };

  const handleCopyPacotesSpreadsheet = async () => {
    if (allPacotes.length === 0) return;
    const sanitizeCell = (val: string) => val.replace(/[\t\r\n]+/g, ' ').trim();
    const sorted = [...allPacotes].sort(compareSemidAsc);
    const tsv = [
      'SEMID\tDESCRICAO',
      ...sorted.map((p) => `${sanitizeCell(p.semid)}\t${sanitizeCell(p.descricao)}`),
    ].join('\n');

    const copied = await copyTextToClipboard(tsv);
    if (copied) {
      setPacotesCopied(true);
      setAvisoEtiqueta(
        `${sorted.length} produto(s) copiado(s) em ordem de SEMID (SEMID e DESCRICAO).`
      );
      setTimeout(() => setPacotesCopied(false), 2500);
    } else {
      setErroForm('Não foi possível copiar para a área de transferência.');
    }
  };

  const handleCopyBipadosSpreadsheet = async () => {
    if (bipadosList.length === 0) return;
    const sanitizeCell = (val: string) => val.replace(/[\t\r\n]+/g, ' ').trim();
    const sorted = [...bipadosList].sort(compareSemidAsc);
    const tsv = [
      'SEMID\tDESCRICAO',
      ...sorted.map((p) => `${sanitizeCell(p.semid)}\t${sanitizeCell(p.descricao)}`),
    ].join('\n');

    const copied = await copyTextToClipboard(tsv);
    if (copied) {
      setBipadosCopied(true);
      setAvisoEtiqueta(
        `${sorted.length} pacote(s) bipado(s) copiado(s) em ordem de SEMID (SEMID e DESCRICAO).`
      );
      setTimeout(() => setBipadosCopied(false), 2500);
    } else {
      setErroForm('Não foi possível copiar para a área de transferência.');
    }
  };

  const handleCopySingleBipado = async (item: BipadoItem) => {
    const sanitizeCell = (val: string) => val.replace(/[\t\r\n]+/g, ' ').trim();
    const copied = await copyTextToClipboard(
      `${sanitizeCell(item.semid)}\t${sanitizeCell(item.descricao)}`
    );
    if (copied) {
      setCopiedSingleSemid(item.semid);
      setAvisoEtiqueta(`${item.semid} copiado (SEMID e DESCRICAO).`);
      setTimeout(() => setCopiedSingleSemid((prev) => (prev === item.semid ? null : prev)), 2000);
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

  const getSelectedGaylordLabels = (codes: string[]): LabelData[] => {
    const selectedSet = new Set(codes);
    return allGaylords
      .filter((g) => selectedSet.has(g.codigo))
      .map((g) => ({
        tipo: 'GAYLORD' as const,
        codigo: g.codigo,
      }));
  };

  const handleToggleSelectGaylord = (codigo: string) => {
    setSelectedGaylords((prev) => {
      const next = prev.includes(codigo)
        ? prev.filter((id) => id !== codigo)
        : [...prev, codigo];
      setPreviewLabels(getSelectedGaylordLabels(next));
      return next;
    });
  };

  const handleToggleSelectAllGaylords = () => {
    if (allGaylords.length === 0) return;
    if (selectedGaylords.length === allGaylords.length) {
      setSelectedGaylords([]);
      setPreviewLabels([]);
    } else {
      const allCodes = allGaylords.map((g) => g.codigo);
      setSelectedGaylords(allCodes);
      setPreviewLabels(allCodes.map((codigo) => ({ tipo: 'GAYLORD', codigo })));
    }
  };

  const handleDeleteGaylord = async (codigo: string) => {
    setDeletingGaylord(codigo);
    setErroForm(null);
    setAvisoEtiqueta(null);
    try {
      await deleteGaylordFirestore(codigo);
      if (gaylordId === codigo) {
        setGaylordId('');
      }
      setSelectedGaylords((prev) => prev.filter((id) => id !== codigo));
      setPreviewLabels((prev) => prev.filter((l) => l.codigo !== codigo));
      setAvisoEtiqueta(`Gaylord ${codigo} apagado.`);
    } catch (err: unknown) {
      setErroForm(formatFirestoreUiError(err));
    } finally {
      setDeletingGaylord(null);
    }
  };

  const handleDeleteSelectedGaylords = async () => {
    if (selectedGaylords.length === 0) return;
    setDeletingGaylordBatch(true);
    setErroForm(null);
    setAvisoEtiqueta(null);
    const toDelete = [...selectedGaylords];
    try {
      for (const codigo of toDelete) {
        await deleteGaylordFirestore(codigo);
        if (gaylordId === codigo) {
          setGaylordId('');
        }
      }
      setSelectedGaylords([]);
      setPreviewLabels([]);
      setAvisoEtiqueta(`${toDelete.length} Gaylord(s) apagado(s).`);
    } catch (err: unknown) {
      setErroForm(formatFirestoreUiError(err));
    } finally {
      setDeletingGaylordBatch(false);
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
                    className={`flex-1 py-2 px-2.5 text-xs font-semibold rounded-md transition-colors ${
                      modoCadastro === 'PACOTE'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Registrar Pacote
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSwitchMode('GAYLORD')}
                    className={`flex-1 py-2 px-2.5 text-xs font-semibold rounded-md transition-colors ${
                      modoCadastro === 'GAYLORD'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Gerar Gaylord
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSwitchMode('BIPAR')}
                    className={`flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-2.5 text-xs font-semibold rounded-md transition-colors ${
                      modoCadastro === 'BIPAR'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <ScanLine className="w-3.5 h-3.5" />
                    <span>Bipar ({bipadosList.length})</span>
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
              ) : modoCadastro === 'GAYLORD' ? (
                <form onSubmit={handleGerarGaylord} className="space-y-4">
                  <h2 className="text-base font-bold text-slate-900">Gerar HU de Gaylord</h2>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-sm font-semibold rounded-lg transition-colors"
                  >
                    <Plus className="w-4 h-4" />
                    <span>{submitting ? 'Gerando...' : 'Gerar Gaylord'}</span>
                  </button>
                </form>
              ) : (
                <div className="space-y-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-base font-bold text-slate-900">Bipar QR do Pacote</h2>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setTravarBip((prev) => !prev)}
                        title={
                          travarBip
                            ? 'Foco travado no bip (clique para destravar)'
                            : 'Foco livre (clique para travar no bip)'
                        }
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${
                          travarBip
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-300 hover:bg-emerald-100'
                            : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        {travarBip ? (
                          <>
                            <Lock className="w-3.5 h-3.5" />
                            <span>Bip travado</span>
                          </>
                        ) : (
                          <>
                            <Unlock className="w-3.5 h-3.5" />
                            <span>Destravado</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => (cameraActive ? stopCamera() : startCamera())}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${
                          cameraActive
                            ? 'bg-red-50 text-red-700 border-red-200 hover:bg-red-100'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        {cameraActive ? (
                          <>
                            <CameraOff className="w-3.5 h-3.5" />
                            <span>Fechar câmera</span>
                          </>
                        ) : (
                          <>
                            <Camera className="w-3.5 h-3.5" />
                            <span>Câmera</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  <form onSubmit={handleBiparSubmit} className="flex items-center gap-2">
                    <input
                      ref={biparInputRef}
                      type="text"
                      value={biparInput}
                      onChange={(e) => {
                        biparLatestRef.current = e.target.value;
                        setBiparInput(e.target.value);
                      }}
                      onBlur={() => {
                        if (!travarBip || modoCadastro !== 'BIPAR' || configOpen || printPopupLabels) {
                          return;
                        }
                        setTimeout(() => {
                          if (!travarBipRef.current) return;
                          if (window.getSelection()?.toString()) return;
                          const active = document.activeElement as HTMLElement | null;
                          if (
                            active &&
                            (active.tagName === 'INPUT' ||
                              active.tagName === 'TEXTAREA' ||
                              active.tagName === 'SELECT')
                          ) {
                            return;
                          }
                          biparInputRef.current?.focus({ preventScroll: true });
                        }, 30);
                      }}
                      placeholder="Bipe o QR ou digite SEMID_SSP21_XXXX / número"
                      className={`flex-1 px-3 py-2 text-sm font-mono border rounded-lg focus:outline-none focus:ring-2 ${
                        travarBip
                          ? 'border-emerald-500 ring-1 ring-emerald-500/30 focus:ring-emerald-600'
                          : 'border-slate-300 focus:ring-slate-900'
                      }`}
                    />
                    <button
                      type="submit"
                      disabled={biparProcessing || !biparInput.trim()}
                      className="inline-flex items-center gap-1.5 px-4 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-sm font-semibold rounded-lg transition-colors shrink-0"
                    >
                      <ScanLine className="w-4 h-4" />
                      <span>{biparProcessing ? 'Buscando...' : 'Bipar'}</span>
                    </button>
                  </form>

                  {cameraError && (
                    <div className="p-2.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">
                      {cameraError}
                    </div>
                  )}

                  {cameraActive && (
                    <div className="relative bg-black rounded-xl overflow-hidden border border-slate-300">
                      <video
                        ref={videoRef}
                        playsInline
                        muted
                        className="w-full max-h-56 object-cover"
                      />
                      <canvas ref={canvasRef} className="hidden" />
                    </div>
                  )}

                  {biparFeedback && (
                    <div
                      className={`p-2.5 rounded-lg border text-xs font-medium flex items-center gap-2 ${
                        biparFeedback.kind === 'ok'
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                          : biparFeedback.kind === 'warn'
                            ? 'bg-amber-50 border-amber-200 text-amber-900'
                            : 'bg-red-50 border-red-200 text-red-900'
                      }`}
                    >
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      <span className="truncate">{biparFeedback.text}</span>
                    </div>
                  )}
                </div>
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
                <div className="px-4 py-3 border-b border-slate-200 space-y-2.5">
                  <div className="flex items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={
                        allGaylords.length > 0 &&
                        selectedGaylords.length === allGaylords.length
                      }
                      disabled={loadingGaylords || allGaylords.length === 0}
                      onChange={handleToggleSelectAllGaylords}
                      title="Selecionar todos os Gaylords"
                      className="w-4 h-4 rounded border-slate-300 text-slate-900 focus:ring-slate-900 cursor-pointer"
                    />
                    <h3 className="text-sm font-bold text-slate-900">
                      Lista de Gaylords ({allGaylords.length})
                    </h3>
                  </div>

                  {selectedGaylords.length > 0 && (
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                      <span className="text-xs font-semibold text-slate-700">
                        {selectedGaylords.length} selecionado(s) · 4 por página
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            handlePrint(getSelectedGaylordLabels(selectedGaylords))
                          }
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg transition-colors"
                        >
                          <Printer className="w-3.5 h-3.5" />
                          <span>Imprimir ({selectedGaylords.length})</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            exportLabelsToPdf(
                              getSelectedGaylordLabels(selectedGaylords),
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
                          disabled={deletingGaylordBatch}
                          onClick={handleDeleteSelectedGaylords}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-red-50 hover:bg-red-100 disabled:opacity-50 text-red-700 border border-red-200 text-xs font-semibold rounded-lg transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>{deletingGaylordBatch ? 'Apagando...' : 'Apagar'}</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                <div className="divide-y divide-slate-100 max-h-[380px] overflow-y-auto">
                  {loadingGaylords ? (
                    Array.from({ length: 4 }).map((_, idx) => (
                      <div key={idx} className="px-4 py-3 flex items-center gap-3.5 animate-pulse">
                        <div className="w-4 h-4 bg-slate-200 rounded shrink-0" />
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
                      const isSelected = selectedGaylords.includes(g.codigo);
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
                              onChange={() => handleToggleSelectGaylord(g.codigo)}
                              className="w-4 h-4 rounded border-slate-300 text-slate-900 focus:ring-slate-900 cursor-pointer"
                            />
                          </div>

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
                            <button
                              type="button"
                              title="Apagar Gaylord"
                              disabled={deletingGaylord === g.codigo}
                              onClick={() => handleDeleteGaylord(g.codigo)}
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
            {/* Lista de Pacotes Bipados exibida no modo Bipar Pacotes */}
            {modoCadastro === 'BIPAR' && (
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-slate-900">
                    Pacotes Bipados ({bipadosList.length})
                  </h3>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={bipadosList.length === 0}
                      onClick={handleCopyBipadosSpreadsheet}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white text-xs font-semibold rounded-lg transition-colors"
                    >
                      {bipadosCopied ? (
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>{bipadosCopied ? 'Copiado!' : 'Copiar planilha'}</span>
                    </button>
                    {bipadosList.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setBipadosList([]);
                          setPreviewLabels([]);
                          setBiparFeedback(null);
                          setAvisoEtiqueta('Lista de pacotes bipados limpa.');
                          setTimeout(() => biparInputRef.current?.focus(), 20);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 text-xs font-semibold rounded-lg transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Limpar</span>
                      </button>
                    )}
                  </div>
                </div>

                <div className="divide-y divide-slate-100 max-h-[380px] overflow-y-auto">
                  {bipadosList.length === 0 ? (
                    <div className="p-6 text-center text-xs text-slate-500">
                      Nenhum pacote bipado ainda. Bipe o QR Code de um pacote para listar SEMID e descrição aqui.
                    </div>
                  ) : (
                    bipadosList.map((item) => {
                      const labelData: LabelData = {
                        tipo: 'PACOTE',
                        codigo: item.semid,
                        subtitulo: item.descricao,
                      };
                      const isActivePreview = previewLabels.some(
                        (lbl) => lbl.tipo === 'PACOTE' && lbl.codigo === item.semid
                      );
                      return (
                        <div
                          key={item.semid}
                          onClick={() => {
                            setPreviewLabels([labelData]);
                            setAvisoEtiqueta(`Etiqueta ${item.semid} selecionada.`);
                          }}
                          className={`px-4 py-3 flex items-center gap-3 cursor-pointer transition-colors ${
                            isActivePreview ? 'bg-slate-50' : 'hover:bg-slate-50'
                          }`}
                        >
                          <div className="w-12 h-12 bg-white border border-slate-200 rounded-lg flex items-center justify-center shrink-0 p-1">
                            {pacoteQrMap[item.semid] ? (
                              <img
                                src={pacoteQrMap[item.semid]}
                                alt={`QR ${item.semid}`}
                                className="w-full h-full object-contain"
                              />
                            ) : (
                              <div className="w-full h-full bg-slate-200 rounded animate-pulse" />
                            )}
                          </div>

                          <div className="flex-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono text-sm font-bold text-slate-900">
                                {item.semid}
                              </span>
                              <PacoteStatusBadge status={item.status} />
                            </div>
                            <p className="text-xs font-semibold text-slate-800 truncate mt-0.5">
                              {item.descricao}
                            </p>
                            <p className="text-[11px] text-slate-500 font-mono tabular-nums mt-0.5 truncate">
                              {item.quantidade} item(ns) · {item.gaylord_codigo ?? 'Aguardando'} · Bipado{' '}
                              {formatDateTimePt(item.bipado_em)}
                            </p>
                          </div>

                          <div
                            className="flex items-center gap-1 shrink-0"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              title="Copiar SEMID e descrição"
                              onClick={() => handleCopySingleBipado(item)}
                              className="p-2 text-slate-700 hover:text-slate-900 hover:bg-slate-200/70 rounded-lg transition-colors"
                            >
                              {copiedSingleSemid === item.semid ? (
                                <Check className="w-4 h-4 text-emerald-600" />
                              ) : (
                                <Copy className="w-4 h-4" />
                              )}
                            </button>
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
                              title="Remover da lista"
                              onClick={() => {
                                setBipadosList((prev) => prev.filter((b) => b.semid !== item.semid));
                                setPreviewLabels((prev) =>
                                  prev.filter((lbl) => lbl.codigo !== item.semid)
                                );
                              }}
                              className="p-2 text-slate-500 hover:text-red-700 hover:bg-red-50 rounded-lg transition-colors"
                            >
                              <X className="w-4 h-4" />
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

      {/* Popup automático para imprimir após registrar pacote */}
      {printPopupLabels && printPopupLabels.length > 0 && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4 print:hidden"
          onClick={() => {
            setPrintPopupLabels(null);
            setTimeout(() => descInputRef.current?.focus(), 30);
          }}
        >
          <div
            className="bg-white border border-slate-200 rounded-2xl shadow-2xl w-full max-w-md p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                <h3 className="text-base font-bold text-slate-900">
                  Etiqueta pronta para impressão
                </h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  setPrintPopupLabels(null);
                  setTimeout(() => descInputRef.current?.focus(), 30);
                }}
                className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors"
                title="Fechar"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 flex justify-center">
              <LabelCard
                label={printPopupLabels[0]}
                widthMm={labelConfig.largura_mm}
                heightMm={labelConfig.altura_mm}
              />
            </div>

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => handlePrint(printPopupLabels)}
                className="flex-1 inline-flex items-center justify-center gap-2 py-2.5 px-4 bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold rounded-lg transition-colors"
              >
                <Printer className="w-4 h-4" />
                <span>Imprimir</span>
              </button>
              <button
                type="button"
                onClick={() => exportLabelsToPdf(printPopupLabels, labelConfig)}
                className="inline-flex items-center justify-center gap-2 py-2.5 px-4 bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 text-sm font-semibold rounded-lg transition-colors"
              >
                <Download className="w-4 h-4" />
                <span>PDF</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setPrintPopupLabels(null);
                  setTimeout(() => descInputRef.current?.focus(), 30);
                }}
                className="py-2.5 px-3.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-sm font-semibold rounded-lg transition-colors"
              >
                Fechar
              </button>
            </div>
          </div>
        </div>
      )}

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
