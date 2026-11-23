import { useEffect, useState } from 'react';
import { CheckSquare, Download, Printer, Search, Square } from 'lucide-react';
import { api } from '../lib/api.ts';
import { exportLabelsToPdf, type LabelData } from '../lib/qrAndPdf.ts';
import type {
  ConfiguracaoEtiqueta,
  EscopoDados,
  GaylordComContagem,
  PacoteSemid,
} from '../types/ssp21.ts';
import { LabelCard } from './LabelPreview.tsx';

interface EtiquetasViewProps {
  scope: EscopoDados;
  refreshTick: number;
  gaylords: GaylordComContagem[];
  defaultConfig: ConfiguracaoEtiqueta;
  onTriggerPrint: (labels: LabelData[], config: ConfiguracaoEtiqueta) => void;
}

const PRESETS = [
  { label: '100 × 100 mm (Padrão logística)', w: 100, h: 100 },
  { label: '100 × 50 mm (Térmica retangular)', w: 100, h: 50 },
  { label: '80 × 50 mm (Compacta)', w: 80, h: 50 },
  { label: '60 × 40 mm (Pequena)', w: 60, h: 40 },
];

export function EtiquetasView({
  scope,
  refreshTick,
  gaylords,
  defaultConfig,
  onTriggerPrint,
}: EtiquetasViewProps) {
  const [tab, setTab] = useState<'pacotes' | 'gaylords'>('pacotes');
  const [search, setSearch] = useState('');
  const [pacotes, setPacotes] = useState<PacoteSemid[]>([]);
  const [selectedCodes, setSelectedCodes] = useState<string[]>([]);
  const [config, setConfig] = useState<ConfiguracaoEtiqueta>(defaultConfig);
  const [exportingPdf, setExportingPdf] = useState(false);

  useEffect(() => {
    setConfig(defaultConfig);
  }, [defaultConfig]);

  useEffect(() => {
    let active = true;
    api
      .getPacotes({ q: search.trim() || undefined, scope, pageSize: 120 })
      .then((res) => {
        if (active) setPacotes(res.items);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [search, scope, refreshTick]);

  const filteredGaylords = gaylords.filter((g) =>
    !search.trim() ? true : g.codigo.toLowerCase().includes(search.trim().toLowerCase())
  );

  const visibleCodes =
    tab === 'pacotes' ? pacotes.map((p) => p.semid) : filteredGaylords.map((g) => g.codigo);

  const toggleCode = (code: string) => {
    setSelectedCodes((prev) =>
      prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]
    );
  };

  const toggleAllVisible = () => {
    const allSelected =
      visibleCodes.length > 0 && visibleCodes.every((c) => selectedCodes.includes(c));
    if (allSelected) {
      setSelectedCodes((prev) => prev.filter((c) => !visibleCodes.includes(c)));
    } else {
      setSelectedCodes((prev) => Array.from(new Set([...prev, ...visibleCodes])));
    }
  };

  const selectedLabels: LabelData[] = selectedCodes.map((code) => ({
    tipo: code.startsWith('G') ? 'GAYLORD' : 'PACOTE',
    codigo: code,
  }));

  const handlePdf = async () => {
    if (selectedLabels.length === 0) return;
    setExportingPdf(true);
    try {
      await exportLabelsToPdf(selectedLabels, config);
    } finally {
      setExportingPdf(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Etiquetas e QR Code</h2>
          <p className="text-xs text-slate-600 mt-0.5">
            Gere, configure dimensões, reimprima etiquetas antigas ou exporte lotes em PDF
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={selectedLabels.length === 0}
            onClick={() => onTriggerPrint(selectedLabels, config)}
            className="inline-flex items-center gap-2 px-4 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white text-xs font-semibold rounded-lg"
          >
            <Printer className="w-4 h-4" />
            <span>Imprimir ({selectedLabels.length})</span>
          </button>
          <button
            type="button"
            disabled={selectedLabels.length === 0 || exportingPdf}
            onClick={handlePdf}
            className="inline-flex items-center gap-2 px-4 py-2 bg-white hover:bg-slate-50 disabled:opacity-40 text-slate-800 border border-slate-300 text-xs font-semibold rounded-lg"
          >
            <Download className="w-4 h-4" />
            <span>{exportingPdf ? 'Gerando PDF...' : 'Baixar PDF'}</span>
          </button>
        </div>
      </div>

      {/* Configuração de dimensões */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
        <div className="lg:col-span-2">
          <label className="block text-xs text-slate-500 mb-1">Formato pré-definido</label>
          <select
            value={`${config.largura_mm}x${config.altura_mm}`}
            onChange={(e) => {
              const [w, h] = e.target.value.split('x').map(Number);
              if (w && h) setConfig((c) => ({ ...c, largura_mm: w, altura_mm: h }));
            }}
            className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
          >
            {PRESETS.map((p) => (
              <option key={p.label} value={`${p.w}x${p.h}`}>
                {p.label}
              </option>
            ))}
            <option value={`${config.largura_mm}x${config.altura_mm}`}>
              Personalizado ({config.largura_mm} × {config.altura_mm} mm)
            </option>
          </select>
        </div>
        <div>
          <label className="block text-xs text-slate-500 mb-1">Largura (mm)</label>
          <input
            type="number"
            min={30}
            max={210}
            value={config.largura_mm}
            onChange={(e) =>
              setConfig((c) => ({ ...c, largura_mm: Number(e.target.value) || 100 }))
            }
            className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums border border-slate-300 rounded-lg"
          />
        </div>
        <div>
          <label className="block text-xs text-slate-500 mb-1">Altura (mm)</label>
          <input
            type="number"
            min={25}
            max={297}
            value={config.altura_mm}
            onChange={(e) =>
              setConfig((c) => ({ ...c, altura_mm: Number(e.target.value) || 100 }))
            }
            className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums border border-slate-300 rounded-lg"
          />
        </div>
        <div>
          <label className="block text-xs text-slate-500 mb-1">Layout de saída</label>
          <select
            value={config.modo_impressao}
            onChange={(e) =>
              setConfig((c) => ({
                ...c,
                modo_impressao: e.target.value === 'a4_grade' ? 'a4_grade' : 'termica',
              }))
            }
            className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
          >
            <option value="termica">Térmica (1 por página)</option>
            <option value="a4_grade">Folha A4 (Múltiplas em grade)</option>
          </select>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Lista de seleção */}
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setTab('pacotes')}
                className={`px-3 py-1 text-xs font-semibold rounded-md ${
                  tab === 'pacotes' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                Pacotes SEMID ({pacotes.length})
              </button>
              <button
                type="button"
                onClick={() => setTab('gaylords')}
                className={`px-3 py-1 text-xs font-semibold rounded-md ${
                  tab === 'gaylords' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                Gaylords ({filteredGaylords.length})
              </button>
            </div>

            <div className="flex items-center gap-2 flex-1 min-w-[200px]">
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filtrar por código ou descrição..."
                  className="w-full pl-8 pr-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                />
              </div>
              <button
                type="button"
                onClick={toggleAllVisible}
                className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap"
              >
                Marcar visíveis
              </button>
            </div>
          </div>

          <div className="divide-y divide-slate-100 max-h-[500px] overflow-y-auto">
            {tab === 'pacotes' ? (
              pacotes.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  Nenhum pacote disponível.
                </div>
              ) : (
                pacotes.map((p) => {
                  const checked = selectedCodes.includes(p.semid);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => toggleCode(p.semid)}
                      className={`w-full text-left px-4 py-2.5 flex items-center justify-between gap-3 text-xs hover:bg-slate-50 ${
                        checked ? 'bg-slate-50' : ''
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        {checked ? (
                          <CheckSquare className="w-4 h-4 text-slate-900 shrink-0" />
                        ) : (
                          <Square className="w-4 h-4 text-slate-400 shrink-0" />
                        )}
                        <div className="min-w-0">
                          <div className="font-mono font-bold text-slate-900">{p.semid}</div>
                          <div className="text-slate-600 truncate">{p.descricao}</div>
                        </div>
                      </div>
                      <span className="font-mono text-slate-500 shrink-0">
                        {p.gaylord_codigo ?? 'Aguardando'}
                      </span>
                    </button>
                  );
                })
              )
            ) : filteredGaylords.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                Nenhum Gaylord disponível.
              </div>
            ) : (
              filteredGaylords.map((g) => {
                const checked = selectedCodes.includes(g.codigo);
                return (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => toggleCode(g.codigo)}
                    className={`w-full text-left px-4 py-2.5 flex items-center justify-between gap-3 text-xs hover:bg-slate-50 ${
                      checked ? 'bg-slate-50' : ''
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      {checked ? (
                        <CheckSquare className="w-4 h-4 text-slate-900 shrink-0" />
                      ) : (
                        <Square className="w-4 h-4 text-slate-400 shrink-0" />
                      )}
                      <div>
                        <div className="font-mono font-bold text-slate-900">{g.codigo}</div>
                        <div className="text-slate-500">{g.total_pacotes} pacote(s)</div>
                      </div>
                    </div>
                    <span className="text-slate-600">{g.status}</span>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Pré-visualização das etiquetas selecionadas */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900">
              Pré-visualização ({selectedLabels.length})
            </h3>
            {selectedLabels.length > 0 && (
              <button
                type="button"
                onClick={() => setSelectedCodes([])}
                className="text-xs text-slate-500 hover:text-slate-900"
              >
                Limpar seleção
              </button>
            )}
          </div>

          {selectedLabels.length === 0 ? (
            <div className="py-12 text-center space-y-4">
              <p className="text-xs text-slate-500">
                Selecione pacotes ou Gaylords à esquerda para visualizar e imprimir.
              </p>
              <LabelCard
                label={{
                  tipo: tab === 'pacotes' ? 'PACOTE' : 'GAYLORD',
                  codigo: tab === 'pacotes' ? 'SEMID_SSP21_5138' : 'G0325_SSP21',
                }}
                widthMm={config.largura_mm}
                heightMm={config.altura_mm}
                compact
              />
              <div className="text-[11px] text-slate-400">Modelo de referência</div>
            </div>
          ) : (
            <div className="space-y-4 max-h-[500px] overflow-y-auto pr-1">
              {selectedLabels.slice(0, 6).map((lbl) => (
                <LabelCard
                  key={lbl.codigo}
                  label={lbl}
                  widthMm={config.largura_mm}
                  heightMm={config.altura_mm}
                  compact
                />
              ))}
              {selectedLabels.length > 6 && (
                <p className="text-center text-xs text-slate-500">
                  + {selectedLabels.length - 6} etiqueta(s) incluída(s) na impressão e PDF
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
