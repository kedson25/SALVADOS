export type PerfilUsuario = 'OPERADOR' | 'SUPERVISOR' | 'ADMINISTRADOR';

export type StatusPacote = 'AGUARDANDO' | 'ARMAZENADO' | 'CANCELADO';

export type StatusGaylord = 'ABERTO' | 'FECHADO' | 'ARQUIVADO';

export type EntidadeHistorico = 'PACOTE' | 'GAYLORD' | 'USUARIO' | 'SISTEMA';

export type AcaoHistorico =
  | 'CRIACAO_PACOTE'
  | 'ALTERACAO_PACOTE'
  | 'CRIACAO_GAYLORD'
  | 'VINCULACAO_SEMID'
  | 'TRANSFERENCIA_GAYLORD'
  | 'FECHAMENTO_GAYLORD'
  | 'REABERTURA_GAYLORD'
  | 'ARQUIVAMENTO_GAYLORD'
  | 'CANCELAMENTO_PACOTE'
  | 'IMPORTACAO_PLANILHA'
  | 'AJUSTE_SEQUENCIA'
  | 'ALTERACAO_USUARIO';

export type EscopoDados = 'todos' | 'real' | 'demo';

export interface Usuario {
  id: string;
  nome: string;
  email: string;
  passwordHash: string;
  perfil: PerfilUsuario;
  ativo: boolean;
  isDemo: boolean;
  criado_em: string;
}

export interface UsuarioPublico {
  id: string;
  nome: string;
  email: string;
  perfil: PerfilUsuario;
  ativo: boolean;
  isDemo: boolean;
  criado_em: string;
}

export interface Gaylord {
  id: string;
  codigo: string;
  status: StatusGaylord;
  criado_por: string;
  criado_por_nome: string;
  criado_em: string;
  fechado_em: string | null;
  observacao: string;
  isDemo: boolean;
}

export interface GaylordComContagem extends Gaylord {
  total_pacotes: number;
  total_itens: number;
}

export interface PacoteSemid {
  id: string;
  semid: string;
  descricao: string;
  categoria: string;
  quantidade: number;
  observacao: string;
  foto_url: string | null;
  gaylord_id: string | null;
  gaylord_codigo: string | null;
  status: StatusPacote;
  criado_por: string;
  criado_por_nome: string;
  criado_em: string;
  atualizado_em: string;
  isDemo: boolean;
}

export interface HistoricoMovimentacao {
  id: string;
  entidade: EntidadeHistorico;
  identificador: string;
  acao: AcaoHistorico;
  dados_anteriores: Record<string, unknown> | null;
  dados_novos: Record<string, unknown> | null;
  operador_id: string;
  operador_nome: string;
  criado_em: string;
  isDemo: boolean;
}

export interface SequenciasControle {
  semid_atual: number;
  gaylord_atual: number;
  prefixo_unidade: string;
}

export interface ConfiguracaoEtiqueta {
  largura_mm: number;
  altura_mm: number;
  modo_impressao: 'termica' | 'a4_grade';
}

export interface ConfiguracaoSistema {
  unidade: string;
  etiqueta_padrao: ConfiguracaoEtiqueta;
  sheets_webhook_url: string;
  ultima_sincronizacao_sheets: string | null;
}

export interface StoreData {
  usuarios: Usuario[];
  gaylords: Gaylord[];
  pacotes: PacoteSemid[];
  historico: HistoricoMovimentacao[];
  sequencias: SequenciasControle;
  configuracao: ConfiguracaoSistema;
  idempotency: Record<string, { pacoteId: string; criado_em: string }>;
}

export interface DashboardResponse {
  kpis: {
    total_pacotes: number;
    pacotes_hoje: number;
    total_gaylords: number;
    gaylords_abertos: number;
    gaylords_fechados: number;
    gaylords_arquivados: number;
    pacotes_aguardando: number;
    pacotes_armazenados: number;
    pacotes_cancelados: number;
  };
  pacotes_por_gaylord: Array<{
    gaylord_id: string;
    codigo: string;
    status: StatusGaylord;
    quantidade_pacotes: number;
    quantidade_itens: number;
    isDemo: boolean;
  }>;
  ultimos_pacotes: PacoteSemid[];
  operadores_ranking: Array<{
    operador_id: string;
    operador_nome: string;
    total_pacotes: number;
    total_hoje: number;
  }>;
  evolucao_diaria: Array<{
    data: string;
    total: number;
  }>;
}

export interface ImportCsvRow {
  semid?: string;
  descricao: string;
  gaylord_codigo?: string;
  categoria?: string;
  quantidade?: number;
  observacao?: string;
}

export interface ImportCsvResult {
  importados: number;
  ignorados_duplicados: number;
  erros: Array<{ linha: number; motivo: string }>;
  gaylords_criados: string[];
  sequencias_atualizadas: SequenciasControle;
}

export type AppSection =
  | 'dashboard'
  | 'registrar'
  | 'consultar'
  | 'gaylords'
  | 'leitor'
  | 'etiquetas'
  | 'relatorios'
  | 'historico'
  | 'administracao';
