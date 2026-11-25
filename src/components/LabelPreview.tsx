import { useEffect, useState } from 'react';
import { generateQrDataUrl, type LabelData } from '../lib/qrAndPdf.ts';

const DEFAULT_LOGO_URL = '/assets/logo-etiqueta.png';

function getHeaderTitle(tipo: LabelData['tipo']): string {
  if (tipo === 'PACOTE') return 'PACOTES SEM ID - SALVADOS';
  if (tipo === 'GAYLORD') return 'ID da GAYLORD - SALVADOS';
  return 'ETIQUETA HU - SALVADOS';
}

interface LabelCardProps {
  label: LabelData;
  widthMm?: number;
  heightMm?: number;
  compact?: boolean;
  customLogoUrl?: string | null;
}

export function LabelCard({
  label,
  widthMm = 100,
  heightMm = 100,
  compact = false,
  customLogoUrl = null,
}: LabelCardProps) {
  const [qrUrl, setQrUrl] = useState<string>('');

  useEffect(() => {
    let active = true;
    generateQrDataUrl(label.codigo, 460, {
      withLogo: label.tipo === 'GAYLORD',
      customLogoUrl,
    }).then((url) => {
      if (active) setQrUrl(url);
    });
    return () => {
      active = false;
    };
  }, [label.codigo, label.tipo, customLogoUrl]);

  const headerTitle = getHeaderTitle(label.tipo);
  const aspectRatio = widthMm / heightMm;
  const maxWidthPx = compact ? 230 : Math.min(340, Math.max(220, widthMm * 3.1));
  const isLowHeight = heightMm < 75;
  const logoSrc = customLogoUrl || DEFAULT_LOGO_URL;

  return (
    <div
      className="bg-white border border-slate-900 flex flex-col overflow-hidden select-none mx-auto"
      style={{
        width: `${maxWidthPx}px`,
        aspectRatio: `${aspectRatio}`,
      }}
    >
      {/* Topo branco com logo à esquerda */}
      <div className={`bg-white px-2.5 flex items-center justify-start shrink-0 ${isLowHeight ? 'py-0.5' : 'py-1.5'}`}>
        <img
          src={logoSrc}
          alt="Logo da etiqueta"
          className={`${isLowHeight ? 'h-4' : 'h-6'} w-auto max-w-[120px] object-contain`}
        />
      </div>

      {/* Primeira faixa preta: título */}
      <div
        className={`bg-black text-white text-center font-bold tracking-wide px-2 leading-tight shrink-0 ${
          isLowHeight ? 'py-1 text-[10px]' : 'py-2 text-xs sm:text-sm'
        }`}
        style={{
          backgroundColor: '#000000',
          color: '#ffffff',
          WebkitPrintColorAdjust: 'exact',
          printColorAdjust: 'exact',
        }}
      >
        {headerTitle}
      </div>

      {/* Pequeno espaçamento branco entre as faixas */}
      <div className={`bg-white shrink-0 ${isLowHeight ? 'h-0.5' : 'h-1.5'}`} />

      {/* Segunda faixa preta: código HU / SEMID */}
      <div
        className={`bg-black text-white text-center font-bold px-2 tracking-wide leading-tight break-all shrink-0 ${
          isLowHeight ? 'py-1 text-xs' : 'py-2 text-sm sm:text-base'
        }`}
        style={{
          backgroundColor: '#000000',
          color: '#ffffff',
          WebkitPrintColorAdjust: 'exact',
          printColorAdjust: 'exact',
        }}
      >
        {label.codigo}
      </div>

      {/* QR Code grande e centralizado com nome do produto junto ao QR */}
      <div
        className={`flex-1 flex flex-col items-center justify-center px-3 min-h-0 bg-white gap-1 ${
          isLowHeight ? 'py-1' : 'py-2'
        }`}
      >
        {qrUrl ? (
          <img
            src={qrUrl}
            alt={`QR Code ${label.codigo}`}
            className="flex-1 min-h-0 max-h-full max-w-full object-contain"
          />
        ) : (
          <div className="w-36 h-36 bg-slate-200 rounded-md animate-pulse" />
        )}
        {label.subtitulo && (
          <div
            className={`w-full text-center font-bold text-slate-950 leading-tight line-clamp-2 shrink-0 px-1 ${
              isLowHeight ? 'text-[9px]' : 'text-xs'
            }`}
          >
            {label.subtitulo}
          </div>
        )}
      </div>
    </div>
  );
}

interface PrintSheetPortalProps {
  labels: LabelData[];
  widthMm: number;
  heightMm: number;
  modo: 'termica' | 'a4_grade';
  customLogoUrl?: string | null;
}

export function PrintSheetContainer({
  labels,
  widthMm,
  heightMm,
  modo,
  customLogoUrl = null,
}: PrintSheetPortalProps) {
  const [qrMap, setQrMap] = useState<Record<string, string>>({});

  useEffect(() => {
    let active = true;
    Promise.all(
      labels.map(async (l) => ({
        codigo: l.codigo,
        url: await generateQrDataUrl(l.codigo, 460, {
          withLogo: l.tipo === 'GAYLORD',
          customLogoUrl,
        }),
      }))
    ).then((entries) => {
      if (!active) return;
      const next: Record<string, string> = {};
      entries.forEach((e) => {
        next[e.codigo] = e.url;
      });
      setQrMap(next);
    });
    return () => {
      active = false;
    };
  }, [labels, customLogoUrl]);

  if (labels.length === 0) return null;
  const useFourPerPage = modo === 'a4_grade' || labels.length > 1;
  const cardWidthMm = useFourPerPage ? 90 : widthMm;
  const cardHeightMm = useFourPerPage ? 90 : heightMm;
  const isLowHeight = cardHeightMm < 75;
  const logoSrc = customLogoUrl || DEFAULT_LOGO_URL;

  const pages: LabelData[][] = [];
  if (useFourPerPage) {
    for (let i = 0; i < labels.length; i += 4) {
      pages.push(labels.slice(i, i + 4));
    }
  } else {
    labels.forEach((lbl) => pages.push([lbl]));
  }

  return (
    <div id="print-label-sheet" className="hidden print:block bg-white">
      {pages.map((pageLabels, pageIdx) => (
        <div
          key={`page-${pageIdx}`}
          className={`${
            useFourPerPage
              ? 'grid grid-cols-2 gap-4 p-2 place-items-center'
              : 'flex flex-col items-start'
          } ${pageIdx < pages.length - 1 ? 'print-break-after' : ''}`}
        >
          {pageLabels.map((label, idx) => (
            <div
              key={`${label.codigo}-${pageIdx}-${idx}`}
              className="border border-black bg-white flex flex-col overflow-hidden"
              style={{
                width: `${cardWidthMm}mm`,
                height: `${cardHeightMm}mm`,
              }}
            >
              <div
                className={`bg-white px-2 flex items-center justify-start shrink-0 ${
                  isLowHeight ? 'py-0.5' : 'py-1'
                }`}
              >
                <img
                  src={logoSrc}
                  alt="Logo da etiqueta"
                  className={`${
                    isLowHeight ? 'h-4' : 'h-6'
                  } w-auto max-w-[120px] object-contain`}
                />
              </div>

              <div
                className={`bg-black text-white text-center font-bold px-2 leading-tight shrink-0 ${
                  isLowHeight ? 'py-0.5 text-[10px]' : 'py-1.5 text-xs'
                }`}
                style={{
                  backgroundColor: '#000000',
                  color: '#ffffff',
                  WebkitPrintColorAdjust: 'exact',
                  printColorAdjust: 'exact',
                }}
              >
                {getHeaderTitle(label.tipo)}
              </div>

              <div className={`bg-white shrink-0 ${isLowHeight ? 'h-0.5' : 'h-1'}`} />

              <div
                className={`bg-black text-white text-center font-bold px-2 leading-tight shrink-0 ${
                  isLowHeight ? 'py-0.5 text-xs' : 'py-1.5 text-sm'
                }`}
                style={{
                  backgroundColor: '#000000',
                  color: '#ffffff',
                  WebkitPrintColorAdjust: 'exact',
                  printColorAdjust: 'exact',
                }}
              >
                {label.codigo}
              </div>

              <div
                className={`flex-1 flex flex-col items-center justify-center px-2 min-h-0 bg-white gap-0.5 ${
                  isLowHeight ? 'py-1' : 'py-1.5'
                }`}
              >
                {qrMap[label.codigo] && (
                  <img
                    src={qrMap[label.codigo]}
                    alt={`QR ${label.codigo}`}
                    className="flex-1 min-h-0 max-h-full max-w-full object-contain"
                  />
                )}
                {label.subtitulo && (
                  <div
                    className={`w-full text-center font-bold text-black leading-tight line-clamp-2 shrink-0 px-1 ${
                      isLowHeight ? 'text-[8px]' : 'text-[11px]'
                    }`}
                  >
                    {label.subtitulo}
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
