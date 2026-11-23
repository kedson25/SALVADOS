import { jsPDF } from 'jspdf';
import QRCode from 'qrcode';
import * as XLSX from 'xlsx';
import type { ConfiguracaoEtiqueta, Gaylord, PacoteSemid } from '../types/ssp21.ts';

export interface LabelData {
  tipo: 'PACOTE' | 'GAYLORD' | 'HU';
  codigo: string;
  subtitulo?: string;
}

export interface QrOptions {
  withLogo?: boolean;
  customLogoUrl?: string | null;
}

const DEFAULT_LOGO_URL = '/assets/logo-etiqueta.png';
let cachedLogoPromise: Promise<HTMLImageElement | null> | null = null;

function loadLogoForQr(src: string): Promise<HTMLImageElement | null> {
  if (src === DEFAULT_LOGO_URL && cachedLogoPromise) {
    return cachedLogoPromise;
  }
  const p = new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
  if (src === DEFAULT_LOGO_URL) {
    cachedLogoPromise = p;
  }
  return p;
}

function drawRoundedWhiteBox(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
}

export async function generateQrDataUrl(
  value: string,
  width = 360,
  options?: QrOptions
): Promise<string> {
  const withLogo = Boolean(options?.withLogo);
  const baseDataUrl = await QRCode.toDataURL(value, {
    width,
    margin: 1,
    errorCorrectionLevel: withLogo ? 'H' : 'M',
    color: {
      dark: '#000000',
      light: '#FFFFFF',
    },
  });

  if (!withLogo || typeof document === 'undefined') {
    return baseDataUrl;
  }

  try {
    const logoImg = await loadLogoForQr(options?.customLogoUrl || DEFAULT_LOGO_URL);
    if (!logoImg) return baseDataUrl;

    const qrImg = await new Promise<HTMLImageElement | null>((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = baseDataUrl;
    });
    if (!qrImg) return baseDataUrl;

    const canvas = document.createElement('canvas');
    const size = qrImg.naturalWidth || width;
    canvas.width = size;
    canvas.height = qrImg.naturalHeight || width;
    const ctx = canvas.getContext('2d');
    if (!ctx) return baseDataUrl;

    ctx.drawImage(qrImg, 0, 0, canvas.width, canvas.height);

    const aspect = (logoImg.naturalWidth || 1674) / (logoImg.naturalHeight || 1210);
    const maxLogoW = canvas.width * 0.22;
    const maxLogoH = canvas.height * 0.18;
    let drawW = maxLogoW;
    let drawH = drawW / aspect;
    if (drawH > maxLogoH) {
      drawH = maxLogoH;
      drawW = drawH * aspect;
    }

    const padX = Math.max(3, canvas.width * 0.025);
    const padY = Math.max(3, canvas.height * 0.025);
    const boxW = drawW + padX * 2;
    const boxH = drawH + padY * 2;
    const boxX = (canvas.width - boxW) / 2;
    const boxY = (canvas.height - boxH) / 2;

    drawRoundedWhiteBox(ctx, boxX, boxY, boxW, boxH, Math.max(4, canvas.width * 0.025));
    ctx.drawImage(
      logoImg,
      (canvas.width - drawW) / 2,
      (canvas.height - drawH) / 2,
      drawW,
      drawH
    );

    return canvas.toDataURL('image/png');
  } catch {
    return baseDataUrl;
  }
}

async function resolveLogoForPdf(
  customLogoUrl?: string | null
): Promise<{ dataUrl: string; aspect: number } | null> {
  const src = customLogoUrl || DEFAULT_LOGO_URL;
  try {
    return await new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        const w = img.naturalWidth || 320;
        const h = img.naturalHeight || 230;
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, w, h);
          resolve({ dataUrl: canvas.toDataURL('image/png'), aspect: w / h });
        } else {
          resolve(null);
        }
      };
      img.onerror = () => resolve(null);
      img.src = src;
    });
  } catch {
    return null;
  }
}

export async function exportLabelsToPdf(
  labels: LabelData[],
  config: ConfiguracaoEtiqueta,
  customLogoUrl?: string | null
): Promise<void> {
  if (labels.length === 0) return;
  const logoInfo = await resolveLogoForPdf(customLogoUrl);

  if (config.modo_impressao === 'termica') {
    const w = Math.max(30, config.largura_mm);
    const h = Math.max(25, config.altura_mm);
    const orientation = w >= h ? 'landscape' : 'portrait';
    const doc = new jsPDF({
      orientation,
      unit: 'mm',
      format: [w, h],
    });

    for (let i = 0; i < labels.length; i++) {
      if (i > 0) doc.addPage([w, h], orientation);
      const item = labels[i];
      const qrDataUrl = await generateQrDataUrl(item.codigo, 460, {
        withLogo: item.tipo === 'GAYLORD',
        customLogoUrl,
      });
      drawSingleLabelOnPdf(doc, item, 0, 0, w, h, qrDataUrl, logoInfo);
    }

    const filename =
      labels.length === 1
        ? `etiqueta-${labels[0].codigo}.pdf`
        : `etiquetas-ssp21-${labels.length}.pdf`;
    doc.save(filename);
    return;
  }

  // Modo A4 em grade
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = 210;
  const pageH = 297;
  const margin = 10;
  const gap = 4;
  const cellW = Math.min(92, Math.max(45, config.largura_mm));
  const cellH = Math.min(130, Math.max(35, config.altura_mm));

  const cols = Math.max(1, Math.floor((pageW - margin * 2 + gap) / (cellW + gap)));
  const rows = Math.max(1, Math.floor((pageH - margin * 2 + gap) / (cellH + gap)));
  const perPage = cols * rows;

  for (let i = 0; i < labels.length; i++) {
    if (i > 0 && i % perPage === 0) doc.addPage('a4', 'portrait');
    const slot = i % perPage;
    const col = slot % cols;
    const row = Math.floor(slot / cols);
    const x = margin + col * (cellW + gap);
    const y = margin + row * (cellH + gap);

    const qrDataUrl = await generateQrDataUrl(labels[i].codigo, 420, {
      withLogo: labels[i].tipo === 'GAYLORD',
      customLogoUrl,
    });
    drawSingleLabelOnPdf(doc, labels[i], x, y, cellW, cellH, qrDataUrl, logoInfo);
  }

  doc.save(`etiquetas-a4-ssp21-${labels.length}.pdf`);
}

function drawSingleLabelOnPdf(
  doc: jsPDF,
  item: LabelData,
  x: number,
  y: number,
  w: number,
  h: number,
  qrDataUrl: string,
  logoInfo: { dataUrl: string; aspect: number } | null
): void {
  const headerText =
    item.tipo === 'PACOTE'
      ? 'PACOTES SEM ID - SALVADOS'
      : item.tipo === 'GAYLORD'
        ? 'ID da GAYLORD - SALVADOS'
        : 'ETIQUETA HU - SALVADOS';

  // Fundo branco + borda fina externa
  doc.setFillColor(255, 255, 255);
  doc.rect(x, y, w, h, 'F');
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.35);
  doc.rect(x + 0.5, y + 0.5, w - 1, h - 1, 'S');

  // Faixa superior branca com logo no canto esquerdo
  const topH = Math.max(5.5, Math.min(11, h * 0.11));
  if (logoInfo) {
    const embH = topH * 0.76;
    const embW = Math.min(w * 0.45, embH * logoInfo.aspect);
    const finalH = embW / logoInfo.aspect;
    doc.addImage(logoInfo.dataUrl, 'PNG', x + 2.5, y + (topH - finalH) / 2 + 0.4, embW, finalH);
  }

  // Primeira faixa preta: título
  const band1Y = y + topH + 0.5;
  const band1H = Math.max(6.5, Math.min(12.5, h * 0.135));
  doc.setFillColor(0, 0, 0);
  doc.rect(x + 0.5, band1Y, w - 1, band1H, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  const headerFontSize = Math.max(6.5, Math.min(11.5, w * 0.1));
  doc.setFontSize(headerFontSize);
  doc.text(headerText, x + w / 2, band1Y + band1H * 0.66, {
    align: 'center',
    maxWidth: w - 4,
  });

  // Pequeno espaçamento branco entre faixas
  const gapH = Math.max(1.2, h * 0.025);

  // Segunda faixa preta: código SEMID / HU
  const band2Y = band1Y + band1H + gapH;
  const band2H = Math.max(7, Math.min(13.5, h * 0.145));
  doc.setFillColor(0, 0, 0);
  doc.rect(x + 0.5, band2Y, w - 1, band2H, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  const codeFontSize = Math.max(8, Math.min(14, w * 0.12));
  doc.setFontSize(codeFontSize);
  doc.text(item.codigo, x + w / 2, band2Y + band2H * 0.67, {
    align: 'center',
    maxWidth: w - 4,
  });

  // QR Code grande e centralizado na área restante (+ nome do produto junto ao QR)
  const qrTop = band2Y + band2H + 1.5;
  const productName = item.subtitulo?.trim() ?? '';
  const nameFontSize = Math.max(6, Math.min(9.5, w * 0.085));
  const nameLines: string[] = productName
    ? (doc.splitTextToSize(productName, w - 6) as string[]).slice(0, 2)
    : [];
  const lineHeightMm = nameFontSize * 0.42;
  const nameAreaH = nameLines.length > 0 ? nameLines.length * lineHeightMm + 1.8 : 0;

  const availH = Math.max(10, y + h - qrTop - 2 - nameAreaH);
  const availW = w - 6;
  const qrSize = Math.max(11, Math.min(availH, availW));
  const qrX = x + (w - qrSize) / 2;
  const qrY = qrTop + Math.max(0, (availH - qrSize) / 2);

  doc.addImage(qrDataUrl, 'PNG', qrX, qrY, qrSize, qrSize);

  if (nameLines.length > 0) {
    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(nameFontSize);
    const textStartY = qrY + qrSize + lineHeightMm + 0.6;
    doc.text(nameLines, x + w / 2, textStartY, { align: 'center' });
  }
}

export function exportPacotesToCsv(pacotes: PacoteSemid[], filename = 'salvados-ssp21.csv'): void {
  const headers = [
    'SEMID',
    'Descricao',
    'Categoria',
    'Quantidade',
    'ID_Gaylord',
    'Status',
    'Operador',
    'Criado_Em',
    'Observacao',
    'Origem',
  ];

  const escapeCsv = (val: unknown) => {
    const str = String(val ?? '');
    if (/[";,\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const lines = [
    headers.join(';'),
    ...pacotes.map((p) =>
      [
        p.semid,
        p.descricao,
        p.categoria,
        p.quantidade,
        p.gaylord_codigo ?? '',
        p.status,
        p.criado_por_nome,
        p.criado_em,
        p.observacao,
        p.isDemo ? 'DEMO' : 'REAL',
      ]
        .map(escapeCsv)
        .join(';')
    ),
  ];

  const bom = '\uFEFF';
  const blob = new Blob([bom + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  triggerDownload(blob, filename);
}

export function exportRelatorioToXlsx(
  pacotes: PacoteSemid[],
  gaylords: Gaylord[],
  filename = 'relatorio-salvados-ssp21.xlsx'
): void {
  const wb = XLSX.utils.book_new();

  const pacotesSheet = XLSX.utils.json_to_sheet(
    pacotes.map((p) => ({
      SEMID: p.semid,
      Descricao: p.descricao,
      Categoria: p.categoria || '-',
      Quantidade: p.quantidade,
      'ID do Gaylord': p.gaylord_codigo || 'AGUARDANDO',
      Status: p.status,
      Operador: p.criado_por_nome,
      'Criado Em': new Date(p.criado_em).toLocaleString('pt-BR'),
      Observacoes: p.observacao || '',
      Origem: p.isDemo ? 'DEMO' : 'REAL',
    }))
  );
  XLSX.utils.book_append_sheet(wb, pacotesSheet, 'Pacotes SEMID');

  const gaylordsSheet = XLSX.utils.json_to_sheet(
    gaylords.map((g) => ({
      'ID do Gaylord': g.codigo,
      Status: g.status,
      Operador: g.criado_por_nome,
      'Criado Em': new Date(g.criado_em).toLocaleString('pt-BR'),
      'Fechado Em': g.fechado_em ? new Date(g.fechado_em).toLocaleString('pt-BR') : '-',
      Observacao: g.observacao || '',
      Origem: g.isDemo ? 'DEMO' : 'REAL',
    }))
  );
  XLSX.utils.book_append_sheet(wb, gaylordsSheet, 'Gaylords');

  const buffer = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  triggerDownload(blob, filename);
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function playScannerBeep(kind: 'success' | 'warning' | 'error'): void {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);

    if (kind === 'success') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1046, ctx.currentTime);
      gain.gain.setValueAtTime(0.12, ctx.currentTime);
      osc.start();
      osc.stop(ctx.currentTime + 0.11);
    } else if (kind === 'warning') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(520, ctx.currentTime);
      gain.gain.setValueAtTime(0.14, ctx.currentTime);
      osc.start();
      osc.stop(ctx.currentTime + 0.22);
    } else {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(240, ctx.currentTime);
      gain.gain.setValueAtTime(0.14, ctx.currentTime);
      osc.start();
      osc.stop(ctx.currentTime + 0.28);
    }
  } catch {
    // Ignore audio context restrictions
  }
}

export function parseCsvText(rawText: string): Array<Record<string, string>> {
  const lines = rawText
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length < 2) return [];

  const firstLine = lines[0];
  const delimiter =
    (firstLine.match(/;/g)?.length ?? 0) >= (firstLine.match(/,/g)?.length ?? 0) ? ';' : ',';

  const splitLine = (line: string): string[] => {
    const cells: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === delimiter && !inQuotes) {
        cells.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    cells.push(current.trim());
    return cells;
  };

  const headers = splitLine(lines[0]).map((h) => h.toLowerCase());
  const rows: Array<Record<string, string>> = [];

  for (let i = 1; i < lines.length; i++) {
    const vals = splitLine(lines[i]);
    const row: Record<string, string> = {};
    headers.forEach((h, idx) => {
      row[h] = vals[idx] ?? '';
    });
    rows.push(row);
  }
  return rows;
}
