import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import jsQR from 'jsqr';
import {
  AlertTriangle,
  Camera,
  CameraOff,
  CheckCircle2,
  Eye,
  PackagePlus,
  QrCode,
  ScanLine,
  X,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import { playScannerBeep } from '../lib/qrAndPdf.ts';
import type { Gaylord, GaylordComContagem, PacoteSemid } from '../types/ssp21.ts';
import { formatDateTimePt, GaylordStatusBadge, PacoteStatusBadge } from './StatusText.tsx';

interface LeitorViewProps {
  openGaylords: GaylordComContagem[];
  onSelectPacote: (pacote: PacoteSemid) => void;
  onChanged: () => void;
}

interface ScanLogItem {
  id: string;
  codigo: string;
  status: 'ok' | 'warn' | 'err';
  mensagem: string;
  hora: string;
}

export function LeitorView({ openGaylords, onSelectPacote, onChanged }: LeitorViewProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastCameraScanRef = useRef<{ code: string; at: number }>({ code: '', at: 0 });

  const [mode, setMode] = useState<'consulta' | 'adicionar'>('consulta');
  const [codeInput, setCodeInput] = useState('');
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [processing, setProcessing] = useState(false);

  // Modo Consulta result
  const [lookupResult, setLookupResult] = useState<
    | { tipo: 'PACOTE'; pacote: PacoteSemid }
    | { tipo: 'GAYLORD'; gaylord: Gaylord; pacotes: PacoteSemid[] }
    | null
  >(null);
  const [lookupError, setLookupError] = useState<string | null>(null);

  // Modo Adicionar ao Gaylord state
  const [activeGaylord, setActiveGaylord] = useState<Gaylord | null>(null);
  const [activeGaylordCount, setActiveGaylordCount] = useState(0);
  const [scanLogs, setScanLogs] = useState<ScanLogItem[]>([]);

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
    inputRef.current?.focus();
  }, [mode, activeGaylord]);

  const handleScanValue = useCallback(
    async (rawCode: string) => {
      const code = rawCode.trim().toUpperCase();
      if (!code || processing) return;

      setProcessing(true);
      setLookupError(null);

      try {
        if (mode === 'consulta') {
          const res = await api.scanCode(code);
          setLookupResult(res);
          playScannerBeep('success');
          setCodeInput('');
          return;
        }

        // Modo Adicionar ao Gaylord
        if (!activeGaylord || /^G\d+_SSP21$/i.test(code)) {
          const res = await api.scanCode(code);
          if (res.tipo !== 'GAYLORD') {
            playScannerBeep('warning');
            setScanLogs((prev) => [
              {
                id: `${Date.now()}`,
                codigo: code,
                status: 'warn',
                mensagem: 'Bipe primeiro o QR Code de um Gaylord ABERTO.',
                hora: new Date().toLocaleTimeString('pt-BR'),
              },
              ...prev,
            ]);
            setCodeInput('');
            return;
          }
          if (res.gaylord.status !== 'ABERTO') {
            playScannerBeep('error');
            setScanLogs((prev) => [
              {
                id: `${Date.now()}`,
                codigo: res.gaylord.codigo,
                status: 'err',
                mensagem: `Gaylord ${res.gaylord.codigo} está ${res.gaylord.status} e não aceita novos pacotes.`,
                hora: new Date().toLocaleTimeString('pt-BR'),
              },
              ...prev,
            ]);
            setCodeInput('');
            return;
          }

          setActiveGaylord(res.gaylord);
          setActiveGaylordCount(res.pacotes.length);
          playScannerBeep('success');
          setScanLogs((prev) => [
            {
              id: `${Date.now()}`,
              codigo: res.gaylord.codigo,
              status: 'ok',
              mensagem: `Gaylord selecionado (${res.pacotes.length} pacotes). Agora bipe os SEMIDs.`,
              hora: new Date().toLocaleTimeString('pt-BR'),
            },
            ...prev,
          ]);
          setCodeInput('');
          return;
        }

        // Vincula SEMID ao Gaylord ativo
        const linkRes = await api.vincularPacoteGaylord(activeGaylord.id, code);
        if (linkRes.alreadyLinkedSame) {
          playScannerBeep('warning');
          setScanLogs((prev) => [
            {
              id: `${Date.now()}`,
              codigo: linkRes.pacote.semid,
              status: 'warn',
              mensagem: `Alerta: ${linkRes.pacote.semid} já estava vinculado a este Gaylord (sem duplicidade).`,
              hora: new Date().toLocaleTimeString('pt-BR'),
            },
            ...prev,
          ]);
        } else {
          playScannerBeep('success');
          setActiveGaylordCount((c) => c + 1);
          setScanLogs((prev) => [
            {
              id: `${Date.now()}`,
              codigo: linkRes.pacote.semid,
              status: 'ok',
              mensagem: `Vinculado: ${linkRes.pacote.descricao}`,
              hora: new Date().toLocaleTimeString('pt-BR'),
            },
            ...prev,
          ]);
          onChanged();
        }
        setCodeInput('');
      } catch (err: unknown) {
        playScannerBeep('error');
        const msg = err instanceof Error ? err.message : 'Código não reconhecido.';
        if (mode === 'consulta') {
          setLookupResult(null);
          setLookupError(msg);
        } else {
          setScanLogs((prev) => [
            {
              id: `${Date.now()}`,
              codigo: code,
              status: 'err',
              mensagem: msg,
              hora: new Date().toLocaleTimeString('pt-BR'),
            },
            ...prev,
          ]);
        }
        setCodeInput('');
      } finally {
        setProcessing(false);
        inputRef.current?.focus();
      }
    },
    [mode, activeGaylord, processing, onChanged]
  );

  const startCamera = async () => {
    setCameraError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('Navegador sem suporte à câmera. Utilize leitor USB/Bluetooth ou digitação.');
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
                  handleScanValue(val);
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
        'Não foi possível acessar a câmera. Verifique as permissões do navegador ou use leitor USB/Bluetooth.'
      );
      stopCamera();
    }
  };

  const handleManualSubmit = (e: FormEvent) => {
    e.preventDefault();
    handleScanValue(codeInput);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Leitor QR Code</h2>
          <p className="text-xs text-slate-600 mt-0.5">
            Compatível com leitor USB, Bluetooth, câmera do celular e digitação manual
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
          <button
            type="button"
            onClick={() => setMode('consulta')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors ${
              mode === 'consulta'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Consulta Imediata
          </button>
          <button
            type="button"
            onClick={() => setMode('adicionar')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors ${
              mode === 'adicionar'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Adicionar ao Gaylord
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Área de entrada (Scanner USB/Bluetooth + Câmera) */}
        <div className="lg:col-span-5 space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-2 text-xs font-bold text-slate-900">
                <ScanLine className="w-4 h-4" />
                <span>Leitor USB / Bluetooth / Manual</span>
              </span>
              {!cameraActive ? (
                <button
                  type="button"
                  onClick={startCamera}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold rounded-lg"
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span>Abrir Câmera</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={stopCamera}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-semibold rounded-lg"
                >
                  <CameraOff className="w-3.5 h-3.5" />
                  <span>Parar Câmera</span>
                </button>
              )}
            </div>

            <form onSubmit={handleManualSubmit} className="space-y-3">
              <input
                ref={inputRef}
                type="text"
                autoFocus
                value={codeInput}
                onChange={(e) => setCodeInput(e.target.value)}
                placeholder={
                  mode === 'adicionar' && !activeGaylord
                    ? 'Bipe ou digite o Gaylord (ex.: G0325_SSP21)'
                    : 'Bipe ou digite SEMID_SSP21_... ou G..._SSP21'
                }
                className="w-full px-3.5 py-3 font-mono text-sm border-2 border-slate-900 rounded-lg focus:outline-none"
              />
              <button
                type="submit"
                disabled={processing || !codeInput.trim()}
                className="w-full py-2.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white text-xs font-semibold rounded-lg transition-colors"
              >
                {processing
                  ? 'Processando...'
                  : mode === 'consulta'
                    ? 'Consultar Código'
                    : activeGaylord
                      ? `Vincular ao ${activeGaylord.codigo}`
                      : 'Selecionar Gaylord'}
              </button>
            </form>

            {mode === 'adicionar' && openGaylords.length > 0 && (
              <div className="pt-2 border-t border-slate-200">
                <label className="block text-xs text-slate-500 mb-1">
                  Ou selecione um Gaylord aberto manualmente:
                </label>
                <select
                  value={activeGaylord?.id ?? ''}
                  onChange={(e) => {
                    const g = openGaylords.find((item) => item.id === e.target.value);
                    if (g) {
                      setActiveGaylord(g);
                      setActiveGaylordCount(g.total_pacotes);
                      inputRef.current?.focus();
                    }
                  }}
                  className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                >
                  <option value="">Escolha o Gaylord destino...</option>
                  {openGaylords.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.codigo} ({g.total_pacotes} pacotes)
                    </option>
                  ))}
                </select>
              </div>
            )}

            {cameraError && (
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-800">
                {cameraError}
              </div>
            )}

            {cameraActive && (
              <div className="relative rounded-lg overflow-hidden border border-slate-300 bg-black aspect-video">
                <video ref={videoRef} playsInline muted className="w-full h-full object-cover" />
                <canvas ref={canvasRef} className="hidden" />
                <div className="absolute inset-0 pointer-events-none flex items-center justify-center">
                  <div className="w-44 h-44 border-2 border-emerald-400/90 rounded-lg" />
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Painel de resultado ou bipagem contínua */}
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5">
          {mode === 'consulta' ? (
            <div className="space-y-4">
              <h3 className="text-sm font-bold text-slate-900">Resultado da Leitura</h3>

              {lookupError && (
                <div className="p-4 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{lookupError}</span>
                </div>
              )}

              {!lookupResult && !lookupError && (
                <div className="py-16 text-center text-xs text-slate-500">
                  <QrCode className="w-10 h-10 mx-auto text-slate-300 mb-3" />
                  Aguardando leitura de QR Code de pacote SEMID ou Gaylord.
                </div>
              )}

              {lookupResult?.tipo === 'PACOTE' && (
                <div className="border border-slate-200 rounded-xl p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-xl font-bold text-slate-900">
                      {lookupResult.pacote.semid}
                    </span>
                    <PacoteStatusBadge status={lookupResult.pacote.status} />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div>
                      <span className="text-slate-500">Descrição:</span>
                      <div className="font-semibold text-slate-900 mt-0.5">
                        {lookupResult.pacote.descricao}
                      </div>
                    </div>
                    <div>
                      <span className="text-slate-500">Gaylord vinculado:</span>
                      <div className="font-mono font-semibold text-slate-900 mt-0.5">
                        {lookupResult.pacote.gaylord_codigo ?? 'Aguardando armazenamento'}
                      </div>
                    </div>
                    <div>
                      <span className="text-slate-500">Data de cadastro:</span>
                      <div className="font-mono text-slate-800 mt-0.5 tabular-nums">
                        {formatDateTimePt(lookupResult.pacote.criado_em)}
                      </div>
                    </div>
                    <div>
                      <span className="text-slate-500">Operador:</span>
                      <div className="text-slate-800 mt-0.5">
                        {lookupResult.pacote.criado_por_nome}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onSelectPacote(lookupResult.pacote)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-900 text-white text-xs font-semibold rounded-lg"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>Abrir Painel Completo do Pacote</span>
                  </button>
                </div>
              )}

              {lookupResult?.tipo === 'GAYLORD' && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200">
                    <div>
                      <span className="font-mono text-xl font-bold text-slate-900">
                        {lookupResult.gaylord.codigo}
                      </span>
                      <div className="text-xs text-slate-500 mt-0.5">
                        {lookupResult.pacotes.length} pacote(s) armazenado(s)
                      </div>
                    </div>
                    <GaylordStatusBadge status={lookupResult.gaylord.status} />
                  </div>

                  {lookupResult.pacotes.length === 0 ? (
                    <p className="text-xs text-slate-500 py-6 text-center">
                      Nenhum pacote armazenado neste Gaylord.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg max-h-80 overflow-y-auto">
                      {lookupResult.pacotes.map((p) => (
                        <div
                          key={p.id}
                          onClick={() => onSelectPacote(p)}
                          className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs hover:bg-slate-50 cursor-pointer"
                        >
                          <div className="min-w-0">
                            <span className="font-mono font-bold text-slate-900 mr-2">
                              {p.semid}
                            </span>
                            <span className="text-slate-700">{p.descricao}</span>
                          </div>
                          <span className="font-mono text-slate-500 shrink-0 tabular-nums">
                            {p.quantidade} un
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                    <PackagePlus className="w-4 h-4" />
                    <span>Operação: Adicionar ao Gaylord</span>
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    1. Bipe um Gaylord aberto · 2. Bipe os pacotes SEMID em sequência
                  </p>
                </div>

                {activeGaylord && (
                  <div className="flex items-center gap-3 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                    <div>
                      <div className="text-[11px] text-emerald-700">Gaylord ativo</div>
                      <div className="font-mono text-sm font-bold text-emerald-950">
                        {activeGaylord.codigo} ·{' '}
                        <span className="tabular-nums">{activeGaylordCount} pct</span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveGaylord(null);
                        setActiveGaylordCount(0);
                      }}
                      className="p-1 text-emerald-700 hover:text-emerald-950"
                      title="Trocar Gaylord"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                )}
              </div>

              {scanLogs.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-500">
                  {activeGaylord
                    ? `Bipe os pacotes SEMID para vincular imediatamente ao ${activeGaylord.codigo}.`
                    : 'Aguardando leitura do QR Code de um Gaylord aberto para iniciar a bipagem.'}
                </div>
              ) : (
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg max-h-96 overflow-y-auto">
                  {scanLogs.map((log) => (
                    <div
                      key={log.id}
                      className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        {log.status === 'ok' ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                        ) : log.status === 'warn' ? (
                          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                        ) : (
                          <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
                        )}
                        <div className="min-w-0">
                          <span className="font-mono font-bold text-slate-900 mr-2">
                            {log.codigo}
                          </span>
                          <span className="text-slate-700">{log.mensagem}</span>
                        </div>
                      </div>
                      <span className="font-mono text-[11px] text-slate-400 tabular-nums shrink-0">
                        {log.hora}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
