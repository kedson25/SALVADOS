import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  AcaoHistorico,
  ConfiguracaoSistema,
  EntidadeHistorico,
  Gaylord,
  HistoricoMovimentacao,
  ImportCsvResult,
  ImportCsvRow,
  PacoteSemid,
  PerfilUsuario,
  SequenciasControle,
  StatusGaylord,
  StatusPacote,
  StoreData,
  Usuario,
} from '../src/types/ssp21.ts';
import { hashPassword, isValidGoogleSheetsWebhookUrl } from './auth.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const UPLOADS_DIR = path.resolve(DATA_DIR, 'uploads');
const STORE_PATH = path.resolve(DATA_DIR, 'ssp21-store.json');

const DEFAULT_CONFIG: ConfiguracaoSistema = {
  unidade: 'SSP21',
  etiqueta_padrao: {
    largura_mm: 100,
    altura_mm: 100,
    modo_impressao: 'termica',
  },
  sheets_webhook_url: '',
  ultima_sincronizacao_sheets: null,
};

const INITIAL_STORE: StoreData = {
  usuarios: [],
  gaylords: [],
  pacotes: [],
  historico: [],
  sequencias: {
    semid_atual: 5135,
    gaylord_atual: 324,
    prefixo_unidade: 'SSP21',
  },
  configuracao: DEFAULT_CONFIG,
  idempotency: {},
};

let cachedStore: StoreData | null = null;
let writeQueue: Promise<unknown> = Promise.resolve();

export function getUploadsDir(): string {
  return UPLOADS_DIR;
}

export function formatSemid(seq: number): string {
  return `SEMID_SSP21_${seq}`;
}

export function formatGaylordCodigo(seq: number): string {
  const padded = String(seq).padStart(4, '0');
  return `G${padded}_SSP21`;
}

export function parseSemidNumber(semid: string): number | null {
  const match = /^SEMID_SSP21_(\d+)$/i.exec(semid.trim());
  if (!match) return null;
  const num = Number.parseInt(match[1], 10);
  return Number.isFinite(num) && num > 0 ? num : null;
}

export function parseGaylordNumber(codigo: string): number | null {
  const match = /^G(\d+)_SSP21$/i.exec(codigo.trim());
  if (!match) return null;
  const num = Number.parseInt(match[1], 10);
  return Number.isFinite(num) && num > 0 ? num : null;
}

async function ensureDirectories(): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.mkdir(UPLOADS_DIR, { recursive: true });
}

async function loadStoreFromDisk(): Promise<StoreData> {
  await ensureDirectories();
  try {
    const raw = await fs.readFile(STORE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<StoreData>;
    return {
      usuarios: Array.isArray(parsed.usuarios) ? parsed.usuarios : [],
      gaylords: Array.isArray(parsed.gaylords) ? parsed.gaylords : [],
      pacotes: Array.isArray(parsed.pacotes) ? parsed.pacotes : [],
      historico: Array.isArray(parsed.historico) ? parsed.historico : [],
      sequencias: {
        semid_atual: parsed.sequencias?.semid_atual ?? 5135,
        gaylord_atual: parsed.sequencias?.gaylord_atual ?? 324,
        prefixo_unidade: parsed.sequencias?.prefixo_unidade ?? 'SSP21',
      },
      configuracao: {
        ...DEFAULT_CONFIG,
        ...(parsed.configuracao ?? {}),
        etiqueta_padrao: {
          ...DEFAULT_CONFIG.etiqueta_padrao,
          ...(parsed.configuracao?.etiqueta_padrao ?? {}),
        },
      },
      idempotency: parsed.idempotency ?? {},
    };
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
      const fresh: StoreData = structuredClone(INITIAL_STORE);
      await persistStoreToDisk(fresh);
      return fresh;
    }
    throw err;
  }
}

async function persistStoreToDisk(data: StoreData): Promise<void> {
  await ensureDirectories();
  const tmpFile = `${STORE_PATH}.${crypto.randomUUID()}.tmp`;
  await fs.writeFile(tmpFile, JSON.stringify(data, null, 2), 'utf8');
  await fs.rename(tmpFile, STORE_PATH);
}

export async function readStore(): Promise<StoreData> {
  if (!cachedStore) {
    cachedStore = await loadStoreFromDisk();
  }
  return cachedStore;
}

/**
 * Serializes all state mutations through an in-process async mutex and persists atomically to disk.
 * Guarantees two concurrent operators never receive the same SEMID or Gaylord ID.
 */
export async function withStoreTransaction<T>(
  mutator: (store: StoreData) => Promise<T> | T
): Promise<T> {
  const task = writeQueue.then(async () => {
    const store = await readStore();
    const snapshot = structuredClone(store);
    try {
      const result = await mutator(store);
      await persistStoreToDisk(store);
      cachedStore = store;
      return result;
    } catch (err) {
      cachedStore = snapshot;
      throw err;
    }
  });
  writeQueue = task.catch(() => undefined);
  return task;
}

function appendAudit(
  store: StoreData,
  params: {
    entidade: EntidadeHistorico;
    identificador: string;
    acao: AcaoHistorico;
    dados_anteriores: Record<string, unknown> | null;
    dados_novos: Record<string, unknown> | null;
    operador: Usuario;
    isDemo?: boolean;
    criado_em?: string;
  }
): HistoricoMovimentacao {
  const entry: HistoricoMovimentacao = {
    id: crypto.randomUUID(),
    entidade: params.entidade,
    identificador: params.identificador,
    acao: params.acao,
    dados_anteriores: params.dados_anteriores,
    dados_novos: params.dados_novos,
    operador_id: params.operador.id,
    operador_nome: params.operador.nome,
    criado_em: params.criado_em ?? new Date().toISOString(),
    isDemo: Boolean(params.isDemo),
  };
  store.historico.unshift(entry);
  return entry;
}

export function syncSequencesToMaxExisting(store: StoreData): void {
  let maxSemid = store.sequencias.semid_atual;
  for (const p of store.pacotes) {
    const num = parseSemidNumber(p.semid);
    if (num !== null && num > maxSemid) {
      maxSemid = num;
    }
  }
  let maxGaylord = store.sequencias.gaylord_atual;
  for (const g of store.gaylords) {
    const num = parseGaylordNumber(g.codigo);
    if (num !== null && num > maxGaylord) {
      maxGaylord = num;
    }
  }
  store.sequencias.semid_atual = maxSemid;
  store.sequencias.gaylord_atual = maxGaylord;
}

export function seedDemoRecordsIntoStore(
  store: StoreData,
  adminUser: Usuario,
  demoUsersPassword?: string
): void {
  const existingDemo = store.pacotes.some((p) => p.isDemo) || store.gaylords.some((g) => g.isDemo);
  if (existingDemo) return;

  const now = Date.now();
  const isoAgo = (hours: number) => new Date(now - hours * 3600 * 1000).toISOString();

  // Perfis padrão de demonstração (Operador 1, Operador 2, Supervisor) para operação sem login
  let op1 = store.usuarios.find((u) => u.email === 'operador1.demo@ssp21.local');
  let op2 = store.usuarios.find((u) => u.email === 'operador2.demo@ssp21.local');
  let sup1 = store.usuarios.find((u) => u.email === 'supervisor.demo@ssp21.local');

  const demoHash =
    demoUsersPassword && demoUsersPassword.length >= 6 ? hashPassword(demoUsersPassword) : '';

  if (!op1) {
    op1 = {
      id: crypto.randomUUID(),
      nome: 'Operador 1',
      email: 'operador1.demo@ssp21.local',
      passwordHash: demoHash,
      perfil: 'OPERADOR',
      ativo: true,
      isDemo: true,
      criado_em: isoAgo(72),
    };
    store.usuarios.push(op1);
  }
  if (!op2) {
    op2 = {
      id: crypto.randomUUID(),
      nome: 'Operador 2',
      email: 'operador2.demo@ssp21.local',
      passwordHash: demoHash,
      perfil: 'OPERADOR',
      ativo: true,
      isDemo: true,
      criado_em: isoAgo(72),
    };
    store.usuarios.push(op2);
  }
  if (!sup1) {
    sup1 = {
      id: crypto.randomUUID(),
      nome: 'Supervisor Turno',
      email: 'supervisor.demo@ssp21.local',
      passwordHash: demoHash,
      perfil: 'SUPERVISOR',
      ativo: true,
      isDemo: true,
      criado_em: isoAgo(72),
    };
    store.usuarios.push(sup1);
  }

  const actor1 = op1 ?? adminUser;
  const actor2 = op2 ?? adminUser;
  const supervisor = sup1 ?? adminUser;

  const g325: Gaylord = {
    id: crypto.randomUUID(),
    codigo: 'G0325_SSP21',
    status: 'ABERTO',
    criado_por: actor1.id,
    criado_por_nome: actor1.nome,
    criado_em: isoAgo(48),
    fechado_em: null,
    observacao: 'Gaylord principal de eletrônicos e acessórios (Demonstração)',
    isDemo: true,
  };
  const g326: Gaylord = {
    id: crypto.randomUUID(),
    codigo: 'G0326_SSP21',
    status: 'ABERTO',
    criado_por: actor2.id,
    criado_por_nome: actor2.nome,
    criado_em: isoAgo(26),
    fechado_em: null,
    observacao: 'Volumes diversos corredor B (Demonstração)',
    isDemo: true,
  };
  const g327: Gaylord = {
    id: crypto.randomUUID(),
    codigo: 'G0327_SSP21',
    status: 'FECHADO',
    criado_por: actor1.id,
    criado_por_nome: actor1.nome,
    criado_em: isoAgo(65),
    fechado_em: isoAgo(18),
    observacao: 'Lote consolidado turno noturno (Demonstração)',
    isDemo: true,
  };

  store.gaylords.push(g325, g326, g327);

  const demoPacotesSeed: Array<{
    semid: string;
    descricao: string;
    categoria: string;
    quantidade: number;
    observacao: string;
    gaylord: Gaylord | null;
    status: StatusPacote;
    actor: Usuario;
    hoursAgo: number;
  }> = [
    {
      semid: 'SEMID_SSP21_5136',
      descricao: 'Celular Samsung Galaxy A54 sem caixa',
      categoria: 'Eletrônicos',
      quantidade: 1,
      observacao: 'Encontrado na esteira 03 sem etiqueta de roteamento',
      gaylord: g325,
      status: 'ARMAZENADO',
      actor: actor1,
      hoursAgo: 46,
    },
    {
      semid: 'SEMID_SSP21_5137',
      descricao: '11 latas de água mineral com gás',
      categoria: 'Alimentos e Bebidas',
      quantidade: 11,
      observacao: 'Embalagem plástica violada, itens íntegros',
      gaylord: g325,
      status: 'ARMAZENADO',
      actor: actor2,
      hoursAgo: 42,
    },
    {
      semid: 'SEMID_SSP21_5138',
      descricao: 'Kit ferramentas chave catraca 24 peças',
      categoria: 'Ferramentas',
      quantidade: 1,
      observacao: 'Etiqueta rasgada na descarga da doca 07',
      gaylord: g326,
      status: 'ARMAZENADO',
      actor: actor1,
      hoursAgo: 24,
    },
    {
      semid: 'SEMID_SSP21_5139',
      descricao: 'Tênis esportivo preto tamanho 41',
      categoria: 'Vestuário e Calçados',
      quantidade: 1,
      observacao: 'Caixa avariada, par completo',
      gaylord: g326,
      status: 'ARMAZENADO',
      actor: actor2,
      hoursAgo: 20,
    },
    {
      semid: 'SEMID_SSP21_5140',
      descricao: 'Carregador portátil 20000mAh USB-C',
      categoria: 'Eletrônicos',
      quantidade: 2,
      observacao: 'Lacrado sem nota fiscal externa',
      gaylord: g327,
      status: 'ARMAZENADO',
      actor: actor1,
      hoursAgo: 60,
    },
    {
      semid: 'SEMID_SSP21_5141',
      descricao: 'Cafeteira elétrica inox 110V',
      categoria: 'Casa e Cozinha',
      quantidade: 1,
      observacao: 'Aguardando conferência e alocação em Gaylord',
      gaylord: null,
      status: 'AGUARDANDO',
      actor: actor2,
      hoursAgo: 3,
    },
    {
      semid: 'SEMID_SSP21_5142',
      descricao: 'Fone de ouvido Bluetooth over-ear',
      categoria: 'Eletrônicos',
      quantidade: 1,
      observacao: 'Recolhido na triagem manual hoje',
      gaylord: g325,
      status: 'ARMAZENADO',
      actor: actor1,
      hoursAgo: 1,
    },
    {
      semid: 'SEMID_SSP21_5143',
      descricao: 'Conjunto 4 potes herméticos vidro',
      categoria: 'Casa e Cozinha',
      quantidade: 4,
      observacao: 'Sem avarias aparentes',
      gaylord: null,
      status: 'AGUARDANDO',
      actor: actor2,
      hoursAgo: 0.5,
    },
  ];

  for (const item of demoPacotesSeed) {
    const createdAt = isoAgo(item.hoursAgo);
    const pacote: PacoteSemid = {
      id: crypto.randomUUID(),
      semid: item.semid,
      descricao: item.descricao,
      categoria: item.categoria,
      quantidade: item.quantidade,
      observacao: item.observacao,
      foto_url: null,
      gaylord_id: item.gaylord?.id ?? null,
      gaylord_codigo: item.gaylord?.codigo ?? null,
      status: item.status,
      criado_por: item.actor.id,
      criado_por_nome: item.actor.nome,
      criado_em: createdAt,
      atualizado_em: createdAt,
      isDemo: true,
    };
    store.pacotes.push(pacote);

    appendAudit(store, {
      entidade: 'PACOTE',
      identificador: pacote.semid,
      acao: 'CRIACAO_PACOTE',
      dados_anteriores: null,
      dados_novos: {
        descricao: pacote.descricao,
        status: pacote.status,
        gaylord_codigo: pacote.gaylord_codigo,
      },
      operador: item.actor,
      isDemo: true,
      criado_em: createdAt,
    });
  }

  for (const g of [g325, g326, g327]) {
    appendAudit(store, {
      entidade: 'GAYLORD',
      identificador: g.codigo,
      acao: 'CRIACAO_GAYLORD',
      dados_anteriores: null,
      dados_novos: { status: 'ABERTO', observacao: g.observacao },
      operador: g.criado_por === actor1.id ? actor1 : actor2,
      isDemo: true,
      criado_em: g.criado_em,
    });
  }

  appendAudit(store, {
    entidade: 'GAYLORD',
    identificador: g327.codigo,
    acao: 'FECHAMENTO_GAYLORD',
    dados_anteriores: { status: 'ABERTO' },
    dados_novos: { status: 'FECHADO' },
    operador: supervisor,
    isDemo: true,
    criado_em: g327.fechado_em ?? isoAgo(18),
  });

  syncSequencesToMaxExisting(store);
}

export async function bootstrapAdmin(params: {
  nome: string;
  email: string;
  password: string;
  includeDemoData: boolean;
  demoUsersPassword?: string;
}): Promise<Usuario> {
  return withStoreTransaction((store) => {
    const hasAdmin = store.usuarios.some((u) => u.perfil === 'ADMINISTRADOR' && u.ativo);
    if (hasAdmin) {
      throw new Error('ALREADY_INITIALIZED');
    }

    const emailNormalized = params.email.trim().toLowerCase();
    const adminUser: Usuario = {
      id: crypto.randomUUID(),
      nome: params.nome.trim(),
      email: emailNormalized,
      passwordHash: hashPassword(params.password),
      perfil: 'ADMINISTRADOR',
      ativo: true,
      isDemo: false,
      criado_em: new Date().toISOString(),
    };
    store.usuarios.push(adminUser);

    if (params.includeDemoData) {
      seedDemoRecordsIntoStore(store, adminUser, params.demoUsersPassword);
    }

    appendAudit(store, {
      entidade: 'USUARIO',
      identificador: adminUser.email,
      acao: 'ALTERACAO_USUARIO',
      dados_anteriores: null,
      dados_novos: { nome: adminUser.nome, perfil: adminUser.perfil, evento: 'BOOTSTRAP_INICIAL' },
      operador: adminUser,
      isDemo: false,
    });

    return adminUser;
  });
}

export async function createPackageAtomic(params: {
  descricao: string;
  categoria?: string;
  quantidade: number;
  observacao?: string;
  foto_url?: string | null;
  gaylord_id?: string | null;
  operador: Usuario;
  clientRequestId?: string;
  isDemo?: boolean;
}): Promise<{ pacote: PacoteSemid; duplicateRetry: boolean }> {
  return withStoreTransaction((store) => {
    // Idempotency protection for network retry safety
    if (params.clientRequestId) {
      const existingIdemp = store.idempotency[params.clientRequestId];
      if (existingIdemp) {
        const existingPkg = store.pacotes.find((p) => p.id === existingIdemp.pacoteId);
        if (existingPkg) {
          return { pacote: existingPkg, duplicateRetry: true };
        }
      }
    }

    let targetGaylord: Gaylord | null = null;
    if (params.gaylord_id) {
      targetGaylord = store.gaylords.find((g) => g.id === params.gaylord_id) ?? null;
      if (!targetGaylord) {
        throw new Error('GAYLORD_NOT_FOUND');
      }
      if (targetGaylord.status !== 'ABERTO') {
        throw new Error('GAYLORD_NOT_OPEN');
      }
    }

    syncSequencesToMaxExisting(store);
    let nextSeq = store.sequencias.semid_atual + 1;
    let candidateSemid = formatSemid(nextSeq);
    while (store.pacotes.some((p) => p.semid.toUpperCase() === candidateSemid.toUpperCase())) {
      nextSeq += 1;
      candidateSemid = formatSemid(nextSeq);
    }
    store.sequencias.semid_atual = nextSeq;

    const nowIso = new Date().toISOString();
    const status: StatusPacote = targetGaylord ? 'ARMAZENADO' : 'AGUARDANDO';

    const pacote: PacoteSemid = {
      id: crypto.randomUUID(),
      semid: candidateSemid,
      descricao: params.descricao.trim(),
      categoria: (params.categoria ?? '').trim(),
      quantidade: Math.max(1, Math.floor(params.quantidade || 1)),
      observacao: (params.observacao ?? '').trim(),
      foto_url: params.foto_url ?? null,
      gaylord_id: targetGaylord?.id ?? null,
      gaylord_codigo: targetGaylord?.codigo ?? null,
      status,
      criado_por: params.operador.id,
      criado_por_nome: params.operador.nome,
      criado_em: nowIso,
      atualizado_em: nowIso,
      isDemo: Boolean(params.isDemo),
    };

    store.pacotes.push(pacote);

    if (params.clientRequestId) {
      store.idempotency[params.clientRequestId] = {
        pacoteId: pacote.id,
        criado_em: nowIso,
      };
      // Prune idempotency map if it grows above 500 entries
      const keys = Object.keys(store.idempotency);
      if (keys.length > 500) {
        keys
          .sort((a, b) => store.idempotency[a].criado_em.localeCompare(store.idempotency[b].criado_em))
          .slice(0, keys.length - 500)
          .forEach((k) => delete store.idempotency[k]);
      }
    }

    appendAudit(store, {
      entidade: 'PACOTE',
      identificador: pacote.semid,
      acao: 'CRIACAO_PACOTE',
      dados_anteriores: null,
      dados_novos: {
        descricao: pacote.descricao,
        categoria: pacote.categoria,
        quantidade: pacote.quantidade,
        status: pacote.status,
        gaylord_codigo: pacote.gaylord_codigo,
      },
      operador: params.operador,
      isDemo: pacote.isDemo,
      criado_em: nowIso,
    });

    if (targetGaylord) {
      appendAudit(store, {
        entidade: 'GAYLORD',
        identificador: targetGaylord.codigo,
        acao: 'VINCULACAO_SEMID',
        dados_anteriores: null,
        dados_novos: { semid: pacote.semid, descricao: pacote.descricao },
        operador: params.operador,
        isDemo: pacote.isDemo,
        criado_em: nowIso,
      });
    }

    return { pacote, duplicateRetry: false };
  });
}

export async function updatePackage(params: {
  id: string;
  descricao?: string;
  categoria?: string;
  quantidade?: number;
  observacao?: string;
  gaylord_id?: string | null;
  status?: StatusPacote;
  operador: Usuario;
}): Promise<PacoteSemid> {
  return withStoreTransaction((store) => {
    const idx = store.pacotes.findIndex((p) => p.id === params.id);
    if (idx === -1) throw new Error('PACOTE_NOT_FOUND');

    const current = store.pacotes[idx];
    const anterior = {
      descricao: current.descricao,
      categoria: current.categoria,
      quantidade: current.quantidade,
      observacao: current.observacao,
      gaylord_codigo: current.gaylord_codigo,
      status: current.status,
    };

    const next = { ...current };
    if (typeof params.descricao === 'string' && params.descricao.trim()) {
      next.descricao = params.descricao.trim();
    }
    if (typeof params.categoria === 'string') {
      next.categoria = params.categoria.trim();
    }
    if (typeof params.quantidade === 'number' && params.quantidade >= 1) {
      next.quantidade = Math.floor(params.quantidade);
    }
    if (typeof params.observacao === 'string') {
      next.observacao = params.observacao.trim();
    }

    if (params.status === 'CANCELADO') {
      next.status = 'CANCELADO';
      next.gaylord_id = null;
      next.gaylord_codigo = null;
    } else if (params.gaylord_id !== undefined) {
      if (params.gaylord_id === null || params.gaylord_id === '') {
        next.gaylord_id = null;
        next.gaylord_codigo = null;
        if (next.status !== 'CANCELADO') next.status = 'AGUARDANDO';
      } else {
        const g = store.gaylords.find((item) => item.id === params.gaylord_id);
        if (!g) throw new Error('GAYLORD_NOT_FOUND');
        if (g.status !== 'ABERTO') throw new Error('GAYLORD_NOT_OPEN');
        next.gaylord_id = g.id;
        next.gaylord_codigo = g.codigo;
        next.status = 'ARMAZENADO';
      }
    }

    next.atualizado_em = new Date().toISOString();
    store.pacotes[idx] = next;

    const acao: AcaoHistorico =
      next.status === 'CANCELADO' && current.status !== 'CANCELADO'
        ? 'CANCELAMENTO_PACOTE'
        : current.gaylord_id && next.gaylord_id && current.gaylord_id !== next.gaylord_id
          ? 'TRANSFERENCIA_GAYLORD'
          : 'ALTERACAO_PACOTE';

    appendAudit(store, {
      entidade: 'PACOTE',
      identificador: next.semid,
      acao,
      dados_anteriores: anterior,
      dados_novos: {
        descricao: next.descricao,
        categoria: next.categoria,
        quantidade: next.quantidade,
        observacao: next.observacao,
        gaylord_codigo: next.gaylord_codigo,
        status: next.status,
      },
      operador: params.operador,
      isDemo: next.isDemo,
      criado_em: next.atualizado_em,
    });

    return next;
  });
}

export async function createGaylordAtomic(params: {
  observacao?: string;
  operador: Usuario;
  isDemo?: boolean;
}): Promise<Gaylord> {
  return withStoreTransaction((store) => {
    syncSequencesToMaxExisting(store);
    let nextSeq = store.sequencias.gaylord_atual + 1;
    let codigo = formatGaylordCodigo(nextSeq);
    while (store.gaylords.some((g) => g.codigo.toUpperCase() === codigo.toUpperCase())) {
      nextSeq += 1;
      codigo = formatGaylordCodigo(nextSeq);
    }
    store.sequencias.gaylord_atual = nextSeq;

    const nowIso = new Date().toISOString();
    const gaylord: Gaylord = {
      id: crypto.randomUUID(),
      codigo,
      status: 'ABERTO',
      criado_por: params.operador.id,
      criado_por_nome: params.operador.nome,
      criado_em: nowIso,
      fechado_em: null,
      observacao: (params.observacao ?? '').trim(),
      isDemo: Boolean(params.isDemo),
    };
    store.gaylords.push(gaylord);

    appendAudit(store, {
      entidade: 'GAYLORD',
      identificador: gaylord.codigo,
      acao: 'CRIACAO_GAYLORD',
      dados_anteriores: null,
      dados_novos: { status: gaylord.status, observacao: gaylord.observacao },
      operador: params.operador,
      isDemo: gaylord.isDemo,
      criado_em: nowIso,
    });

    return gaylord;
  });
}

export async function linkPackageToGaylord(params: {
  gaylordId: string;
  semidOrId: string;
  operador: Usuario;
}): Promise<{
  pacote: PacoteSemid;
  gaylord: Gaylord;
  alreadyLinkedSame: boolean;
  previousGaylordCodigo: string | null;
}> {
  return withStoreTransaction((store) => {
    const gaylord = store.gaylords.find(
      (g) => g.id === params.gaylordId || g.codigo.toUpperCase() === params.gaylordId.toUpperCase()
    );
    if (!gaylord) throw new Error('GAYLORD_NOT_FOUND');
    if (gaylord.status !== 'ABERTO') throw new Error('GAYLORD_NOT_OPEN');

    const needle = params.semidOrId.trim().toUpperCase();
    const pkgIdx = store.pacotes.findIndex(
      (p) => p.id.toUpperCase() === needle || p.semid.toUpperCase() === needle
    );
    if (pkgIdx === -1) throw new Error('PACOTE_NOT_FOUND');

    const pkg = store.pacotes[pkgIdx];
    if (pkg.status === 'CANCELADO') throw new Error('PACOTE_CANCELADO');

    if (pkg.gaylord_id === gaylord.id) {
      return {
        pacote: pkg,
        gaylord,
        alreadyLinkedSame: true,
        previousGaylordCodigo: gaylord.codigo,
      };
    }

    // Check if currently inside a CLOSED/ARCHIVED Gaylord (only Supervisor/Admin can move out via transfer)
    if (pkg.gaylord_id) {
      const prevGaylord = store.gaylords.find((g) => g.id === pkg.gaylord_id);
      if (prevGaylord && prevGaylord.status !== 'ABERTO' && params.operador.perfil === 'OPERADOR') {
        throw new Error('PREVIOUS_GAYLORD_LOCKED');
      }
    }

    const previousGaylordCodigo = pkg.gaylord_codigo;
    const nowIso = new Date().toISOString();
    const updated: PacoteSemid = {
      ...pkg,
      gaylord_id: gaylord.id,
      gaylord_codigo: gaylord.codigo,
      status: 'ARMAZENADO',
      atualizado_em: nowIso,
    };
    store.pacotes[pkgIdx] = updated;

    appendAudit(store, {
      entidade: 'PACOTE',
      identificador: updated.semid,
      acao: previousGaylordCodigo ? 'TRANSFERENCIA_GAYLORD' : 'VINCULACAO_SEMID',
      dados_anteriores: { gaylord_codigo: previousGaylordCodigo, status: pkg.status },
      dados_novos: { gaylord_codigo: gaylord.codigo, status: 'ARMAZENADO' },
      operador: params.operador,
      isDemo: updated.isDemo,
      criado_em: nowIso,
    });

    return {
      pacote: updated,
      gaylord,
      alreadyLinkedSame: false,
      previousGaylordCodigo,
    };
  });
}

export async function changeGaylordStatus(params: {
  gaylordId: string;
  targetStatus: StatusGaylord;
  motivo?: string;
  operador: Usuario;
}): Promise<Gaylord> {
  return withStoreTransaction((store) => {
    const idx = store.gaylords.findIndex((g) => g.id === params.gaylordId);
    if (idx === -1) throw new Error('GAYLORD_NOT_FOUND');

    const current = store.gaylords[idx];
    if (current.status === params.targetStatus) return current;

    if (current.status === 'ARQUIVADO' && params.operador.perfil !== 'ADMINISTRADOR') {
      throw new Error('ARCHIVED_LOCKED');
    }

    const nowIso = new Date().toISOString();
    const updated: Gaylord = {
      ...current,
      status: params.targetStatus,
      fechado_em: params.targetStatus === 'ABERTO' ? null : (current.fechado_em ?? nowIso),
    };
    store.gaylords[idx] = updated;

    const acao: AcaoHistorico =
      params.targetStatus === 'FECHADO'
        ? 'FECHAMENTO_GAYLORD'
        : params.targetStatus === 'ABERTO'
          ? 'REABERTURA_GAYLORD'
          : 'ARQUIVAMENTO_GAYLORD';

    appendAudit(store, {
      entidade: 'GAYLORD',
      identificador: updated.codigo,
      acao,
      dados_anteriores: { status: current.status },
      dados_novos: { status: updated.status, motivo: params.motivo?.trim() || null },
      operador: params.operador,
      isDemo: updated.isDemo,
      criado_em: nowIso,
    });

    return updated;
  });
}

export async function importRowsAtomic(params: {
  rows: ImportCsvRow[];
  operador: Usuario;
  isDemo?: boolean;
}): Promise<ImportCsvResult> {
  return withStoreTransaction((store) => {
    let importados = 0;
    let ignorados_duplicados = 0;
    const erros: Array<{ linha: number; motivo: string }> = [];
    const gaylordsCriadosSet = new Set<string>();
    const nowIso = new Date().toISOString();

    syncSequencesToMaxExisting(store);

    params.rows.forEach((rawRow, index) => {
      const linha = index + 1;
      const descricao = (rawRow.descricao ?? '').trim();
      if (!descricao) {
        erros.push({ linha, motivo: 'Descrição do produto vazia' });
        return;
      }

      let semid = (rawRow.semid ?? '').trim().toUpperCase();
      if (semid) {
        if (!/^SEMID_SSP21_\d+$/.test(semid)) {
          erros.push({ linha, motivo: `Formato de SEMID inválido: ${semid}` });
          return;
        }
        const exists = store.pacotes.some((p) => p.semid.toUpperCase() === semid);
        if (exists) {
          ignorados_duplicados += 1;
          return;
        }
      } else {
        let nextSeq = store.sequencias.semid_atual + 1;
        semid = formatSemid(nextSeq);
        while (store.pacotes.some((p) => p.semid.toUpperCase() === semid)) {
          nextSeq += 1;
          semid = formatSemid(nextSeq);
        }
        store.sequencias.semid_atual = nextSeq;
      }

      let gaylord: Gaylord | null = null;
      const gCode = (rawRow.gaylord_codigo ?? '').trim().toUpperCase();
      if (gCode) {
        gaylord = store.gaylords.find((g) => g.codigo.toUpperCase() === gCode) ?? null;
        if (!gaylord) {
          gaylord = {
            id: crypto.randomUUID(),
            codigo: gCode,
            status: 'ABERTO',
            criado_por: params.operador.id,
            criado_por_nome: params.operador.nome,
            criado_em: nowIso,
            fechado_em: null,
            observacao: 'Criado automaticamente via importação de planilha',
            isDemo: Boolean(params.isDemo),
          };
          store.gaylords.push(gaylord);
          gaylordsCriadosSet.add(gaylord.codigo);
        }
      }

      const pacote: PacoteSemid = {
        id: crypto.randomUUID(),
        semid,
        descricao,
        categoria: (rawRow.categoria ?? '').trim(),
        quantidade: Math.max(1, Math.floor(Number(rawRow.quantidade) || 1)),
        observacao: (rawRow.observacao ?? '').trim(),
        foto_url: null,
        gaylord_id: gaylord?.id ?? null,
        gaylord_codigo: gaylord?.codigo ?? null,
        status: gaylord ? 'ARMAZENADO' : 'AGUARDANDO',
        criado_por: params.operador.id,
        criado_por_nome: params.operador.nome,
        criado_em: nowIso,
        atualizado_em: nowIso,
        isDemo: Boolean(params.isDemo),
      };

      store.pacotes.push(pacote);
      importados += 1;
    });

    syncSequencesToMaxExisting(store);

    appendAudit(store, {
      entidade: 'SISTEMA',
      identificador: 'IMPORTACAO_PLANILHA',
      acao: 'IMPORTACAO_PLANILHA',
      dados_anteriores: null,
      dados_novos: {
        importados,
        ignorados_duplicados,
        erros: erros.length,
        semid_atual: store.sequencias.semid_atual,
        gaylord_atual: store.sequencias.gaylord_atual,
      },
      operador: params.operador,
      isDemo: Boolean(params.isDemo),
      criado_em: nowIso,
    });

    return {
      importados,
      ignorados_duplicados,
      erros,
      gaylords_criados: Array.from(gaylordsCriadosSet),
      sequencias_atualizadas: { ...store.sequencias },
    };
  });
}

export async function updateSequencesAuthorized(params: {
  semid_atual?: number;
  gaylord_atual?: number;
  operador: Usuario;
}): Promise<SequenciasControle> {
  return withStoreTransaction((store) => {
    syncSequencesToMaxExisting(store);
    const prev = { ...store.sequencias };

    let maxExistingSemid = 0;
    for (const p of store.pacotes) {
      const n = parseSemidNumber(p.semid);
      if (n !== null && n > maxExistingSemid) maxExistingSemid = n;
    }

    let maxExistingGaylord = 0;
    for (const g of store.gaylords) {
      const n = parseGaylordNumber(g.codigo);
      if (n !== null && n > maxExistingGaylord) maxExistingGaylord = n;
    }

    if (typeof params.semid_atual === 'number' && Number.isFinite(params.semid_atual)) {
      const val = Math.floor(params.semid_atual);
      if (val < maxExistingSemid || val < store.sequencias.semid_atual) {
        throw new Error(`SEMID_SEQUENCE_TOO_LOW:${Math.max(maxExistingSemid, store.sequencias.semid_atual)}`);
      }
      store.sequencias.semid_atual = val;
    }

    if (typeof params.gaylord_atual === 'number' && Number.isFinite(params.gaylord_atual)) {
      const val = Math.floor(params.gaylord_atual);
      if (val < maxExistingGaylord || val < store.sequencias.gaylord_atual) {
        throw new Error(`GAYLORD_SEQUENCE_TOO_LOW:${Math.max(maxExistingGaylord, store.sequencias.gaylord_atual)}`);
      }
      store.sequencias.gaylord_atual = val;
    }

    appendAudit(store, {
      entidade: 'SISTEMA',
      identificador: 'SEQUENCIAS_SSP21',
      acao: 'AJUSTE_SEQUENCIA',
      dados_anteriores: prev as unknown as Record<string, unknown>,
      dados_novos: store.sequencias as unknown as Record<string, unknown>,
      operador: params.operador,
      isDemo: false,
    });

    return { ...store.sequencias };
  });
}

export async function updateSystemConfig(params: {
  etiqueta_padrao?: ConfiguracaoSistema['etiqueta_padrao'];
  sheets_webhook_url?: string;
  operador: Usuario;
}): Promise<ConfiguracaoSistema> {
  return withStoreTransaction((store) => {
    if (params.sheets_webhook_url !== undefined) {
      if (!isValidGoogleSheetsWebhookUrl(params.sheets_webhook_url)) {
        throw new Error('INVALID_SHEETS_WEBHOOK_URL');
      }
      store.configuracao.sheets_webhook_url = params.sheets_webhook_url.trim();
    }
    if (params.etiqueta_padrao) {
      store.configuracao.etiqueta_padrao = {
        largura_mm: Math.min(210, Math.max(30, Number(params.etiqueta_padrao.largura_mm) || 100)),
        altura_mm: Math.min(297, Math.max(25, Number(params.etiqueta_padrao.altura_mm) || 100)),
        modo_impressao: params.etiqueta_padrao.modo_impressao === 'a4_grade' ? 'a4_grade' : 'termica',
      };
    }
    return structuredClone(store.configuracao);
  });
}

export async function createOrUpdateUser(params: {
  id?: string;
  nome?: string;
  email?: string;
  password?: string;
  perfil?: PerfilUsuario;
  ativo?: boolean;
  operador: Usuario;
}): Promise<Usuario> {
  return withStoreTransaction((store) => {
    if (!params.id) {
      const emailNorm = (params.email ?? '').trim().toLowerCase();
      if (!emailNorm || !params.nome?.trim()) {
        throw new Error('INVALID_USER_PAYLOAD');
      }
      if (store.usuarios.some((u) => u.email.toLowerCase() === emailNorm)) {
        throw new Error('EMAIL_ALREADY_EXISTS');
      }
      const created: Usuario = {
        id: crypto.randomUUID(),
        nome: params.nome.trim(),
        email: emailNorm,
        passwordHash: params.password && params.password.length >= 6 ? hashPassword(params.password) : '',
        perfil: params.perfil ?? 'OPERADOR',
        ativo: params.ativo ?? true,
        isDemo: false,
        criado_em: new Date().toISOString(),
      };
      store.usuarios.push(created);

      appendAudit(store, {
        entidade: 'USUARIO',
        identificador: created.email,
        acao: 'ALTERACAO_USUARIO',
        dados_anteriores: null,
        dados_novos: { nome: created.nome, perfil: created.perfil, ativo: created.ativo },
        operador: params.operador,
      });

      return created;
    }

    const idx = store.usuarios.findIndex((u) => u.id === params.id);
    if (idx === -1) throw new Error('USER_NOT_FOUND');

    const current = store.usuarios[idx];
    const next = { ...current };
    const anterior = { nome: current.nome, perfil: current.perfil, ativo: current.ativo };

    if (params.nome?.trim()) next.nome = params.nome.trim();
    if (params.perfil) next.perfil = params.perfil;
    if (typeof params.ativo === 'boolean') {
      // Prevent deactivating the last active administrator
      if (current.perfil === 'ADMINISTRADOR' && !params.ativo) {
        const otherActiveAdmins = store.usuarios.filter(
          (u) => u.id !== current.id && u.perfil === 'ADMINISTRADOR' && u.ativo
        );
        if (otherActiveAdmins.length === 0) {
          throw new Error('LAST_ADMIN_CANNOT_BE_DISABLED');
        }
      }
      next.ativo = params.ativo;
    }
    if (params.password && params.password.length >= 6) {
      next.passwordHash = hashPassword(params.password);
    }

    store.usuarios[idx] = next;

    appendAudit(store, {
      entidade: 'USUARIO',
      identificador: next.email,
      acao: 'ALTERACAO_USUARIO',
      dados_anteriores: anterior,
      dados_novos: { nome: next.nome, perfil: next.perfil, ativo: next.ativo },
      operador: params.operador,
    });

    return next;
  });
}

export async function clearDemoData(operador: Usuario): Promise<void> {
  return withStoreTransaction((store) => {
    store.pacotes = store.pacotes.filter((p) => !p.isDemo);
    store.gaylords = store.gaylords.filter((g) => !g.isDemo);
    store.historico = store.historico.filter((h) => !h.isDemo);
    store.usuarios = store.usuarios.filter((u) => !u.isDemo || u.id === operador.id);
    appendAudit(store, {
      entidade: 'SISTEMA',
      identificador: 'DADOS_DEMO',
      acao: 'AJUSTE_SEQUENCIA',
      dados_anteriores: null,
      dados_novos: { acao: 'LIMPEZA_DADOS_DEMONSTRACAO' },
      operador,
      isDemo: false,
    });
  });
}

export async function reseedDemoData(operador: Usuario, demoUsersPassword?: string): Promise<void> {
  return withStoreTransaction((store) => {
    seedDemoRecordsIntoStore(store, operador, demoUsersPassword);
  });
}

export async function ensureDefaultWorkspaceInitialized(): Promise<StoreData> {
  const current = await readStore();
  if (current.usuarios.some((u) => u.ativo)) {
    return current;
  }

  return withStoreTransaction((store) => {
    if (!store.usuarios.some((u) => u.ativo)) {
      const defaultAdmin: Usuario = {
        id: crypto.randomUUID(),
        nome: 'Administrador SSP21',
        email: 'admin@ssp21.local',
        passwordHash: '',
        perfil: 'ADMINISTRADOR',
        ativo: true,
        isDemo: false,
        criado_em: new Date().toISOString(),
      };
      store.usuarios.push(defaultAdmin);
      seedDemoRecordsIntoStore(store, defaultAdmin);
    }
    return store;
  });
}
