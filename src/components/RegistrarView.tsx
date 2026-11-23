import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Eye,
  Plus,
  Printer,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import type { GaylordComContagem, PacoteSemid, UsuarioPublico } from '../types/ssp21.ts';

interface RegistrarViewProps {
  currentUser: UsuarioPublico;
  openGaylords: GaylordComContagem[];
  onCreated: (pacote: PacoteSemid) => void;
  onPrintSingle: (pacote: PacoteSemid) => void;
  onViewPacote: (pacote: PacoteSemid) => void;
  onCreateQuickGaylord: () => Promise<GaylordComContagem | null>;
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

function createClientRequestId(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

async function compressImageToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Falha ao ler imagem.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Arquivo de imagem inválido.'));
      img.onload = () => {
        const maxDim = 1200;
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          if (width >= height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Falha ao processar imagem.'));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', 0.82));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export function RegistrarView({
  currentUser,
  openGaylords,
  onCreated,
  onPrintSingle,
  onViewPacote,
  onCreateQuickGaylord,
}: RegistrarViewProps) {
  const descInputRef = useRef<HTMLInputElement>(null);

  const [descricao, setDescricao] = useState('');
  const [categoria, setCategoria] = useState('');
  const [quantidade, setQuantidade] = useState(1);
  const [observacao, setObservacao] = useState('');
  const [gaylordId, setGaylordId] = useState('');
  const [fotoUrl, setFotoUrl] = useState<string | null>(null);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);

  const [clientRequestId, setClientRequestId] = useState<string>(() => createClientRequestId());
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdPacote, setCreatedPacote] = useState<PacoteSemid | null>(null);
  const [clockText, setClockText] = useState(() =>
    new Date().toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
  );

  useEffect(() => {
    const timer = setInterval(() => {
      setClockText(
        new Date().toLocaleString('pt-BR', {
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        })
      );
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    descInputRef.current?.focus();
  }, []);

  const handlePhotoChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingPhoto(true);
    setError(null);
    try {
      const compressed = await compressImageToDataUrl(file);
      const uploaded = await api.uploadImage(compressed);
      setFotoUrl(uploaded.url);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao enviar foto do produto.');
    } finally {
      setUploadingPhoto(false);
      e.target.value = '';
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!descricao.trim()) {
      setError('Informe a descrição do produto.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await api.createPacote({
        descricao: descricao.trim(),
        categoria: categoria.trim(),
        quantidade: Math.max(1, Number(quantidade) || 1),
        observacao: observacao.trim(),
        foto_url: fotoUrl,
        gaylord_id: gaylordId || null,
        clientRequestId,
        isDemo: false,
      });
      setCreatedPacote(res.pacote);
      onCreated(res.pacote);
    } catch (err: unknown) {
      // Preserve form state & same clientRequestId for safe retry without duplicates!
      setError(
        err instanceof Error
          ? `${err.message} Seus dados preenchidos foram preservados para nova tentativa segura.`
          : 'Erro de comunicação. Tente novamente sem risco de duplicar.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleRegisterNext = () => {
    setCreatedPacote(null);
    setDescricao('');
    setCategoria('');
    setQuantidade(1);
    setObservacao('');
    setFotoUrl(null);
    setError(null);
    setClientRequestId(createClientRequestId());
    // Keeps selected Gaylord for ultra-fast consecutive logging!
    setTimeout(() => {
      descInputRef.current?.focus();
    }, 20);
  };

  const handleQuickCreateGaylord = async () => {
    const g = await onCreateQuickGaylord();
    if (g) {
      setGaylordId(g.id);
    }
  };

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900">Registrar Salvado</h2>
        <p className="text-xs text-slate-600 mt-0.5">
          Geração atômica de identificador SEMID_SSP21 no servidor e vinculação imediata
        </p>
      </div>

      {createdPacote ? (
        <div className="bg-white border border-emerald-300 rounded-xl overflow-hidden">
          <div className="bg-emerald-700 text-white px-6 py-4 flex items-center gap-3">
            <CheckCircle2 className="w-6 h-6 shrink-0" />
            <div>
              <h3 className="text-base font-bold tracking-wide">
                PACOTE REGISTRADO COM SUCESSO
              </h3>
              <p className="text-xs text-emerald-100">
                Identificador gravado permanentemente no banco de dados
              </p>
            </div>
          </div>

          <div className="p-6 space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-slate-50 border border-slate-200 rounded-lg p-4">
              <div>
                <div className="text-xs text-slate-500">Identificação</div>
                <div className="font-mono text-xl font-bold text-slate-900 mt-0.5">
                  {createdPacote.semid}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Gaylord</div>
                <div className="font-mono text-base font-bold text-slate-900 mt-0.5">
                  {createdPacote.gaylord_codigo ?? 'Aguardando armazenamento'}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Produto</div>
                <div className="text-sm font-semibold text-slate-900 mt-0.5">
                  {createdPacote.descricao}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Operador</div>
                <div className="text-sm font-medium text-slate-800 mt-0.5">
                  {createdPacote.criado_por_nome}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => onPrintSingle(createdPacote)}
                className="inline-flex items-center gap-2 px-4 py-2.5 bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold rounded-lg transition-colors"
              >
                <Printer className="w-4 h-4" />
                <span>Imprimir etiqueta</span>
              </button>

              <button
                type="button"
                onClick={handleRegisterNext}
                className="inline-flex items-center gap-2 px-4 py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold rounded-lg transition-colors"
              >
                <Plus className="w-4 h-4" />
                <span>Registrar próximo pacote</span>
              </button>

              <button
                type="button"
                onClick={() => onViewPacote(createdPacote)}
                className="inline-flex items-center gap-2 px-4 py-2.5 bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 text-sm font-semibold rounded-lg transition-colors"
              >
                <Eye className="w-4 h-4" />
                <span>Visualizar pacote</span>
              </button>
            </div>
          </div>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          {error && (
            <div className="p-3.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800 flex items-start justify-between gap-3">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-1 px-2.5 py-1 bg-red-700 text-white rounded font-semibold shrink-0 hover:bg-red-800"
              >
                <RefreshCw className="w-3 h-3" />
                <span>Tentar novamente</span>
              </button>
            </div>
          )}

          {/* Metadados automáticos */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pb-4 border-b border-slate-200 text-xs">
            <div>
              <span className="text-slate-500">Operador responsável:</span>{' '}
              <span className="font-semibold text-slate-900">{currentUser.nome}</span>
            </div>
            <div className="sm:text-right">
              <span className="text-slate-500">Data e horário:</span>{' '}
              <span className="font-mono font-medium text-slate-900 tabular-nums">{clockText}</span>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-800 mb-1.5">
              Descrição do produto *
            </label>
            <input
              ref={descInputRef}
              type="text"
              required
              value={descricao}
              onChange={(e) => setDescricao(e.target.value)}
              placeholder="Ex.: Celular Samsung, 11 latas de água mineral, Fone Bluetooth..."
              className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-800 mb-1.5">
                Categoria (opcional)
              </label>
              <input
                type="text"
                list="categorias-ssp21"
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
              <label className="block text-xs font-semibold text-slate-800 mb-1.5">
                Quantidade de itens
              </label>
              <input
                type="number"
                min={1}
                required
                value={quantidade}
                onChange={(e) => setQuantidade(Math.max(1, Number(e.target.value) || 1))}
                className="w-full px-3 py-2 text-sm tabular-nums border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="block text-xs font-semibold text-slate-800">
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
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-800 mb-1.5">
              Observações
            </label>
            <textarea
              rows={2}
              value={observacao}
              onChange={(e) => setObservacao(e.target.value)}
              placeholder="Avarias, local onde foi encontrado (esteira/doca), embalagem violada..."
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-800 mb-1.5">
              Foto do produto (opcional)
            </label>
            <div className="flex flex-wrap items-center gap-4">
              <label className="inline-flex items-center gap-2 px-3.5 py-2 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg text-xs font-medium text-slate-800 cursor-pointer transition-colors">
                <Camera className="w-4 h-4" />
                <span>{uploadingPhoto ? 'Enviando foto...' : 'Tirar ou anexar foto'}</span>
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  disabled={uploadingPhoto}
                  onChange={handlePhotoChange}
                  className="hidden"
                />
              </label>

              {fotoUrl && (
                <div className="flex items-center gap-3">
                  <img
                    src={fotoUrl}
                    alt="Prévia do salvado"
                    className="w-16 h-16 object-cover rounded-lg border border-slate-200"
                  />
                  <button
                    type="button"
                    onClick={() => setFotoUrl(null)}
                    className="inline-flex items-center gap-1 text-xs text-red-700 hover:underline"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Remover</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="pt-2 flex items-center justify-end gap-3">
            <button
              type="submit"
              disabled={submitting || uploadingPhoto}
              className="px-6 py-2.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-sm font-semibold rounded-lg transition-colors"
            >
              {submitting ? 'Gerando SEMID...' : 'Registrar Salvado e Gerar SEMID'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
