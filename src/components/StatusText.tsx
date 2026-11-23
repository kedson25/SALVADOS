import {
  Archive,
  CheckCircle2,
  Clock,
  Lock,
  LockOpen,
  XCircle,
} from 'lucide-react';
import type { AcaoHistorico, StatusGaylord, StatusPacote } from '../types/ssp21.ts';

export function PacoteStatusBadge({ status }: { status: StatusPacote }) {
  if (status === 'ARMAZENADO') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 whitespace-nowrap">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
        <span>Armazenado</span>
      </span>
    );
  }
  if (status === 'AGUARDANDO') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 whitespace-nowrap">
        <Clock className="w-3.5 h-3.5 shrink-0" />
        <span>Aguardando</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700 whitespace-nowrap">
      <XCircle className="w-3.5 h-3.5 shrink-0" />
      <span>Cancelado</span>
    </span>
  );
}

export function GaylordStatusBadge({ status }: { status: StatusGaylord }) {
  if (status === 'ABERTO') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 whitespace-nowrap">
        <LockOpen className="w-3.5 h-3.5 shrink-0" />
        <span>Aberto</span>
      </span>
    );
  }
  if (status === 'FECHADO') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 whitespace-nowrap">
        <Lock className="w-3.5 h-3.5 shrink-0" />
        <span>Fechado</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 whitespace-nowrap">
      <Archive className="w-3.5 h-3.5 shrink-0" />
      <span>Arquivado</span>
    </span>
  );
}

export function formatDateTimePt(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

const ACTION_LABELS: Record<AcaoHistorico, string> = {
  CRIACAO_PACOTE: 'Criação de pacote',
  ALTERACAO_PACOTE: 'Alteração de cadastro',
  CRIACAO_GAYLORD: 'Criação de Gaylord',
  VINCULACAO_SEMID: 'Vinculação de SEMID',
  TRANSFERENCIA_GAYLORD: 'Transferência de Gaylord',
  FECHAMENTO_GAYLORD: 'Fechamento de Gaylord',
  REABERTURA_GAYLORD: 'Reabertura de Gaylord',
  ARQUIVAMENTO_GAYLORD: 'Arquivamento de Gaylord',
  CANCELAMENTO_PACOTE: 'Cancelamento de cadastro',
  IMPORTACAO_PLANILHA: 'Importação de planilha',
  AJUSTE_SEQUENCIA: 'Ajuste administrativo',
  ALTERACAO_USUARIO: 'Gestão de usuário',
};

export function formatActionLabel(acao: AcaoHistorico): string {
  return ACTION_LABELS[acao] ?? acao;
}
