import type {
  ConfiguracaoSistema,
  DashboardResponse,
  EscopoDados,
  Gaylord,
  GaylordComContagem,
  HistoricoMovimentacao,
  ImportCsvResult,
  ImportCsvRow,
  PacoteSemid,
  PerfilUsuario,
  SequenciasControle,
  StatusGaylord,
  StatusPacote,
  UsuarioPublico,
} from '../types/ssp21.ts';

let memoryToken: string | null = null;

export function setAuthToken(token: string | null): void {
  memoryToken = token;
}

export function getAuthToken(): string | null {
  return memoryToken;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (memoryToken) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  let response: Response;
  try {
    response = await fetch(path, { ...init, headers });
  } catch {
    throw new ApiError(
      'Falha de conexão com o servidor. Verifique sua rede e tente novamente.',
      0
    );
  }

  const text = await response.text();
  let parsed: Record<string, unknown> = {};
  if (text) {
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      parsed = { error: text };
    }
  }

  if (!response.ok) {
    const msg =
      typeof parsed.error === 'string'
        ? parsed.error
        : `Erro HTTP ${response.status} ao comunicar com o servidor.`;
    throw new ApiError(msg, response.status);
  }

  return parsed as T;
}

export function subscribeRealtimeEvents(onEvent: (event: string) => void): () => void {
  if (!memoryToken) return () => undefined;
  const controller = new AbortController();

  (async () => {
    try {
      const response = await fetch('/api/events', {
        headers: { Authorization: `Bearer ${memoryToken}` },
        signal: controller.signal,
      });
      if (!response.ok || !response.body) return;
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split('\n\n');
        buffer = parts.pop() ?? '';
        for (const chunk of parts) {
          const eventLine = chunk.split('\n').find((l) => l.startsWith('event:'));
          if (eventLine) {
            const eventName = eventLine.replace('event:', '').trim();
            if (eventName !== 'connected') {
              onEvent(eventName);
            }
          }
        }
      }
    } catch {
      // Ignore abort / reconnect gracefully
    }
  })();

  return () => controller.abort();
}

export const api = {
  authStatus: () =>
    request<{
      initialized: boolean;
      token: string | null;
      user: UsuarioPublico | null;
      profiles: UsuarioPublico[];
      hasDemoAccounts: boolean;
    }>('/api/auth/status'),

  switchProfile: (userId: string) =>
    request<{ token: string; user: UsuarioPublico }>('/api/auth/switch', {
      method: 'POST',
      body: JSON.stringify({ userId }),
    }),

  gerarHUs: (payload: { tipo: 'PACOTE' | 'GAYLORD'; quantidade: number; descricao?: string }) =>
    request<{
      items: Array<{
        tipo: 'PACOTE' | 'GAYLORD';
        codigo: string;
        descricao: string;
        criado_em: string;
      }>;
    }>('/api/hu/gerar', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  bootstrap: (payload: {
    nome: string;
    email: string;
    password: string;
    includeDemoData: boolean;
    demoUsersPassword?: string;
  }) =>
    request<{ token: string; user: UsuarioPublico }>('/api/auth/bootstrap', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  login: (email: string, password: string) =>
    request<{ token: string; user: UsuarioPublico }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),

  me: () => request<{ user: UsuarioPublico }>('/api/auth/me'),

  getConfig: () =>
    request<{ configuracao: ConfiguracaoSistema; sequencias: SequenciasControle }>('/api/config'),

  getOperadores: () =>
    request<{
      operadores: Array<{
        id: string;
        nome: string;
        perfil: PerfilUsuario;
        ativo: boolean;
        isDemo: boolean;
      }>;
    }>('/api/operadores'),

  getDashboard: (params: {
    scope?: EscopoDados;
    dateFrom?: string;
    dateTo?: string;
    operadorId?: string;
    gaylordId?: string;
    status?: string;
  }) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v) qs.set(k, v);
    });
    return request<DashboardResponse>(`/api/dashboard?${qs.toString()}`);
  },

  uploadImage: (dataUrl: string) =>
    request<{ url: string }>('/api/uploads', {
      method: 'POST',
      body: JSON.stringify({ dataUrl }),
    }),

  getPacotes: (params: {
    q?: string;
    semid?: string;
    gaylordId?: string;
    operadorId?: string;
    status?: StatusPacote | '';
    dateFrom?: string;
    dateTo?: string;
    scope?: EscopoDados;
    page?: number;
    pageSize?: number;
  }) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== '') qs.set(k, String(v));
    });
    return request<{
      items: PacoteSemid[];
      total: number;
      page: number;
      pageSize: number;
      totalPages: number;
    }>(`/api/pacotes?${qs.toString()}`);
  },

  createPacote: (payload: {
    descricao: string;
    categoria?: string;
    quantidade: number;
    observacao?: string;
    foto_url?: string | null;
    gaylord_id?: string | null;
    clientRequestId: string;
    isDemo?: boolean;
  }) =>
    request<{ pacote: PacoteSemid; duplicateRetry: boolean }>('/api/pacotes', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updatePacote: (
    id: string,
    payload: {
      descricao?: string;
      categoria?: string;
      quantidade?: number;
      observacao?: string;
      gaylord_id?: string | null;
      status?: StatusPacote;
    }
  ) =>
    request<{ pacote: PacoteSemid }>(`/api/pacotes/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  transferirPacotes: (pacoteIds: string[], targetGaylordId: string) =>
    request<{ transferidos: number; pacotes: PacoteSemid[] }>('/api/pacotes/transferir', {
      method: 'POST',
      body: JSON.stringify({ pacoteIds, targetGaylordId }),
    }),

  getGaylords: (params: { status?: StatusGaylord | ''; q?: string; scope?: EscopoDados } = {}) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v) qs.set(k, v);
    });
    return request<{ items: GaylordComContagem[] }>(`/api/gaylords?${qs.toString()}`);
  },

  getGaylordDetail: (id: string) =>
    request<{
      gaylord: Gaylord;
      pacotes: PacoteSemid[];
      historico: HistoricoMovimentacao[];
    }>(`/api/gaylords/${encodeURIComponent(id)}`),

  createGaylord: (payload: { observacao?: string; isDemo?: boolean } = {}) =>
    request<{ gaylord: Gaylord }>('/api/gaylords', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  vincularPacoteGaylord: (gaylordId: string, semid: string) =>
    request<{
      pacote: PacoteSemid;
      gaylord: Gaylord;
      alreadyLinkedSame: boolean;
      previousGaylordCodigo: string | null;
    }>(`/api/gaylords/${encodeURIComponent(gaylordId)}/vincular`, {
      method: 'POST',
      body: JSON.stringify({ semid }),
    }),

  changeGaylordStatus: (id: string, status: StatusGaylord, motivo?: string) =>
    request<{ gaylord: Gaylord }>(`/api/gaylords/${encodeURIComponent(id)}/status`, {
      method: 'POST',
      body: JSON.stringify({ status, motivo }),
    }),

  scanCode: (code: string) =>
    request<
      | { tipo: 'PACOTE'; pacote: PacoteSemid }
      | { tipo: 'GAYLORD'; gaylord: Gaylord; pacotes: PacoteSemid[] }
    >(`/api/scan/${encodeURIComponent(code)}`),

  getHistorico: (params: {
    entidade?: string;
    acao?: string;
    identificador?: string;
    operadorId?: string;
    dateFrom?: string;
    dateTo?: string;
    scope?: EscopoDados;
    page?: number;
    pageSize?: number;
  }) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== '') qs.set(k, String(v));
    });
    return request<{
      items: HistoricoMovimentacao[];
      total: number;
      page: number;
      totalPages: number;
    }>(`/api/historico?${qs.toString()}`);
  },

  importCsv: (rows: ImportCsvRow[], isDemo = false) =>
    request<ImportCsvResult>('/api/import/csv', {
      method: 'POST',
      body: JSON.stringify({ rows, isDemo }),
    }),

  syncSheets: (scope: EscopoDados) =>
    request<{ ok: boolean; sincronizado_em: string; total_enviado: number }>('/api/sheets/sync', {
      method: 'POST',
      body: JSON.stringify({ scope }),
    }),

  adminGetUsers: () => request<{ users: UsuarioPublico[] }>('/api/admin/users'),

  adminCreateUser: (payload: {
    nome: string;
    email: string;
    password: string;
    perfil: PerfilUsuario;
    ativo: boolean;
  }) =>
    request<{ user: UsuarioPublico }>('/api/admin/users', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  adminUpdateUser: (
    id: string,
    payload: {
      nome?: string;
      perfil?: PerfilUsuario;
      ativo?: boolean;
      password?: string;
    }
  ) =>
    request<{ user: UsuarioPublico }>(`/api/admin/users/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  adminUpdateSequences: (payload: { semid_atual?: number; gaylord_atual?: number }) =>
    request<{ sequencias: SequenciasControle }>('/api/admin/sequences', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  adminUpdateConfig: (payload: {
    etiqueta_padrao?: ConfiguracaoSistema['etiqueta_padrao'];
    sheets_webhook_url?: string;
  }) =>
    request<{ configuracao: ConfiguracaoSistema }>('/api/admin/config', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  adminClearDemo: () =>
    request<{ ok: boolean }>('/api/admin/demo/clear', {
      method: 'POST',
    }),

  adminSeedDemo: (demoUsersPassword?: string) =>
    request<{ ok: boolean }>('/api/admin/demo/seed', {
      method: 'POST',
      body: JSON.stringify({ demoUsersPassword }),
    }),
};
