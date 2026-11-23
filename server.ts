import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import {
  isValidGoogleSheetsWebhookUrl,
  signSessionToken,
  toPublicUser,
  verifyPassword,
  verifySessionToken,
} from './server/auth.ts';
import {
  bootstrapAdmin,
  changeGaylordStatus,
  clearDemoData,
  createGaylordAtomic,
  createOrUpdateUser,
  createPackageAtomic,
  ensureDefaultWorkspaceInitialized,
  getUploadsDir,
  importRowsAtomic,
  linkPackageToGaylord,
  readStore,
  reseedDemoData,
  updatePackage,
  updateSequencesAuthorized,
  updateSystemConfig,
  withStoreTransaction,
} from './server/store.ts';
import type {
  DashboardResponse,
  EscopoDados,
  GaylordComContagem,
  ImportCsvRow,
  PerfilUsuario,
  StatusGaylord,
  StatusPacote,
  Usuario,
} from './src/types/ssp21.ts';

dotenv.config();

interface AuthedRequest extends Request {
  currentUser?: Usuario;
}

const sseClients = new Set<Response>();

function broadcastUpdate(event: string, payload: Record<string, unknown> = {}): void {
  const message = `event: ${event}\ndata: ${JSON.stringify({ ...payload, ts: Date.now() })}\n\n`;
  for (const client of sseClients) {
    try {
      client.write(message);
    } catch {
      sseClients.delete(client);
    }
  }
}

async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): Promise<void> {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Sessão não autenticada. Faça login para continuar.' });
    return;
  }
  const token = header.slice('Bearer '.length).trim();
  const payload = verifySessionToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Sessão expirada ou inválida. Faça login novamente.' });
    return;
  }
  const store = await readStore();
  const user = store.usuarios.find((u) => u.id === payload.sub);
  if (!user || !user.ativo) {
    res.status(401).json({ error: 'Usuário inativo ou não encontrado.' });
    return;
  }
  req.currentUser = user;
  next();
}

function requireRole(allowed: PerfilUsuario[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    const user = req.currentUser;
    if (!user) {
      res.status(401).json({ error: 'Sessão não autenticada.' });
      return;
    }
    if (!allowed.includes(user.perfil)) {
      res.status(403).json({
        error: `Permissão negada. Ação restrita ao(s) perfil(is): ${allowed.join(', ')}.`,
      });
      return;
    }
    next();
  };
}

function filterByScope<T extends { isDemo: boolean }>(items: T[], scope: string | undefined): T[] {
  const normalized = (scope ?? 'todos').toLowerCase() as EscopoDados;
  if (normalized === 'real') return items.filter((i) => !i.isDemo);
  if (normalized === 'demo') return items.filter((i) => i.isDemo);
  return items;
}

function toLocalDateKey(iso: string): string {
  return iso.slice(0, 10);
}

const app = express();
app.use(express.json({ limit: '6mb' }));

// Health check
app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

// Auth status & seamless auto-session (no login wall required)
app.get('/api/auth/status', async (req: AuthedRequest, res) => {
  const store = await ensureDefaultWorkspaceInitialized();
  const activeUsers = store.usuarios.filter((u) => u.ativo);

  let activeUser: Usuario | undefined;
  const header = req.headers.authorization;
  if (header && header.startsWith('Bearer ')) {
    const payload = verifySessionToken(header.slice('Bearer '.length).trim());
    if (payload) {
      activeUser = activeUsers.find((u) => u.id === payload.sub);
    }
  }

  if (!activeUser) {
    activeUser =
      activeUsers.find((u) => u.perfil === 'ADMINISTRADOR') ?? activeUsers[0];
  }

  const token = activeUser ? signSessionToken(activeUser) : null;

  res.json({
    initialized: true,
    token,
    user: activeUser ? toPublicUser(activeUser) : null,
    profiles: activeUsers.map(toPublicUser),
    hasDemoAccounts: activeUsers.some((u) => u.isDemo),
  });
});

app.post('/api/auth/switch', async (req, res) => {
  const { userId } = req.body as { userId?: string };
  if (!userId) {
    res.status(400).json({ error: 'Selecione um operador válido.' });
    return;
  }
  const store = await ensureDefaultWorkspaceInitialized();
  const target = store.usuarios.find((u) => u.id === userId && u.ativo);
  if (!target) {
    res.status(404).json({ error: 'Operador não encontrado ou inativo.' });
    return;
  }
  const token = signSessionToken(target);
  res.json({ token, user: toPublicUser(target) });
});

app.post('/api/auth/bootstrap', async (req, res) => {
  try {
    const { nome, email, password, includeDemoData, demoUsersPassword } = req.body as {
      nome?: string;
      email?: string;
      password?: string;
      includeDemoData?: boolean;
      demoUsersPassword?: string;
    };

    if (!nome?.trim() || !email?.trim() || !password || password.length < 6) {
      res.status(400).json({
        error: 'Informe nome completo, e-mail válido e senha com no mínimo 6 caracteres.',
      });
      return;
    }

    if (includeDemoData && demoUsersPassword && demoUsersPassword.length < 6) {
      res.status(400).json({
        error: 'A senha dos perfis de demonstração deve ter pelo menos 6 caracteres.',
      });
      return;
    }

    const admin = await bootstrapAdmin({
      nome,
      email,
      password,
      includeDemoData: Boolean(includeDemoData),
      demoUsersPassword: demoUsersPassword || password,
    });

    const token = signSessionToken(admin);
    broadcastUpdate('system_initialized');
    res.status(201).json({ token, user: toPublicUser(admin) });
  } catch (err: unknown) {
    if (err instanceof Error && err.message === 'ALREADY_INITIALIZED') {
      res.status(409).json({ error: 'O sistema já possui um administrador configurado.' });
      return;
    }
    res.status(500).json({ error: 'Falha ao inicializar configuração do sistema.' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  const { email, password } = req.body as { email?: string; password?: string };
  if (!email?.trim() || !password) {
    res.status(400).json({ error: 'Informe e-mail e senha.' });
    return;
  }

  const store = await readStore();
  const user = store.usuarios.find((u) => u.email.toLowerCase() === email.trim().toLowerCase());
  if (!user || !verifyPassword(password, user.passwordHash)) {
    res.status(401).json({ error: 'E-mail ou senha inválidos.' });
    return;
  }
  if (!user.ativo) {
    res.status(403).json({ error: 'Conta desativada pelo administrador.' });
    return;
  }

  const token = signSessionToken(user);
  res.json({ token, user: toPublicUser(user) });
});

app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
  res.json({ user: toPublicUser(req.currentUser!) });
});

// Real-time SSE stream authenticated via Bearer header
app.get('/api/events', requireAuth, (req: AuthedRequest, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  res.write(`event: connected\ndata: ${JSON.stringify({ userId: req.currentUser!.id })}\n\n`);
  sseClients.add(res);

  const keepAlive = setInterval(() => {
    try {
      res.write(': ping\n\n');
    } catch {
      clearInterval(keepAlive);
      sseClients.delete(res);
    }
  }, 25000);

  req.on('close', () => {
    clearInterval(keepAlive);
    sseClients.delete(res);
  });
});

// Secure image upload for package photos
app.post('/api/uploads', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const { dataUrl } = req.body as { dataUrl?: string };
    if (!dataUrl || typeof dataUrl !== 'string') {
      res.status(400).json({ error: 'Imagem inválida.' });
      return;
    }

    const match = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/i.exec(dataUrl);
    if (!match) {
      res.status(400).json({ error: 'Formato de imagem não suportado. Use JPEG, PNG ou WebP.' });
      return;
    }

    const mime = match[1].toLowerCase();
    const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
    const buffer = Buffer.from(match[2], 'base64');
    if (buffer.length > 3 * 1024 * 1024) {
      res.status(400).json({ error: 'Imagem excede o limite máximo de 3 MB.' });
      return;
    }

    const uploadsDir = getUploadsDir();
    await fs.mkdir(uploadsDir, { recursive: true });
    const filename = `${crypto.randomUUID()}.${ext}`;
    const targetPath = path.resolve(uploadsDir, filename);
    if (!targetPath.startsWith(uploadsDir + path.sep)) {
      res.status(400).json({ error: 'Caminho de arquivo inválido.' });
      return;
    }
    await fs.writeFile(targetPath, buffer);
    res.status(201).json({ url: `/api/uploads/${filename}` });
  } catch {
    res.status(500).json({ error: 'Erro ao salvar foto do produto.' });
  }
});

app.get('/api/uploads/:filename', async (req, res) => {
  const raw = req.params.filename;
  if (!/^[a-f0-9-]+\.(jpg|png|webp)$/i.test(raw)) {
    res.status(400).json({ error: 'Nome de arquivo inválido.' });
    return;
  }
  const uploadsDir = getUploadsDir();
  const resolved = path.resolve(uploadsDir, raw);
  if (!resolved.startsWith(uploadsDir + path.sep)) {
    res.status(403).json({ error: 'Acesso negado.' });
    return;
  }
  try {
    await fs.access(resolved);
    res.sendFile(resolved);
  } catch {
    res.status(404).json({ error: 'Foto não encontrada.' });
  }
});

// Operators list (public display names for filters)
app.get('/api/operadores', requireAuth, async (_req, res) => {
  const store = await readStore();
  const list = store.usuarios.map((u) => ({
    id: u.id,
    nome: u.nome,
    perfil: u.perfil,
    ativo: u.ativo,
    isDemo: u.isDemo,
  }));
  res.json({ operadores: list });
});

// System config (read for all authenticated users for label dimensions & sequences preview)
app.get('/api/config', requireAuth, async (_req, res) => {
  const store = await readStore();
  res.json({
    configuracao: store.configuracao,
    sequencias: store.sequencias,
  });
});

// Dashboard KPIs & charts
app.get('/api/dashboard', requireAuth, async (req, res) => {
  const { scope, dateFrom, dateTo, operadorId, gaylordId, status } = req.query as Record<
    string,
    string | undefined
  >;

  const store = await readStore();
  const todayKey = new Date().toISOString().slice(0, 10);

  let pacotes = filterByScope(store.pacotes, scope);
  const gaylords = filterByScope(store.gaylords, scope);

  if (dateFrom) {
    pacotes = pacotes.filter((p) => toLocalDateKey(p.criado_em) >= dateFrom);
  }
  if (dateTo) {
    pacotes = pacotes.filter((p) => toLocalDateKey(p.criado_em) <= dateTo);
  }
  if (operadorId) {
    pacotes = pacotes.filter((p) => p.criado_por === operadorId);
  }
  if (gaylordId) {
    pacotes = pacotes.filter((p) => p.gaylord_id === gaylordId);
  }
  if (status) {
    pacotes = pacotes.filter((p) => p.status === status);
  }

  const ativosSemCancelar = pacotes.filter((p) => p.status !== 'CANCELADO');
  const pacotesHoje = ativosSemCancelar.filter((p) => toLocalDateKey(p.criado_em) === todayKey);

  const gaylordMap = new Map<
    string,
    {
      gaylord_id: string;
      codigo: string;
      status: StatusGaylord;
      quantidade_pacotes: number;
      quantidade_itens: number;
      isDemo: boolean;
    }
  >();

  for (const g of gaylords) {
    if (gaylordId && g.id !== gaylordId) continue;
    gaylordMap.set(g.id, {
      gaylord_id: g.id,
      codigo: g.codigo,
      status: g.status,
      quantidade_pacotes: 0,
      quantidade_itens: 0,
      isDemo: g.isDemo,
    });
  }

  for (const p of ativosSemCancelar) {
    if (p.gaylord_id && gaylordMap.has(p.gaylord_id)) {
      const entry = gaylordMap.get(p.gaylord_id)!;
      entry.quantidade_pacotes += 1;
      entry.quantidade_itens += p.quantidade;
    }
  }

  const opMap = new Map<
    string,
    { operador_id: string; operador_nome: string; total_pacotes: number; total_hoje: number }
  >();
  for (const p of ativosSemCancelar) {
    const existing = opMap.get(p.criado_por) ?? {
      operador_id: p.criado_por,
      operador_nome: p.criado_por_nome,
      total_pacotes: 0,
      total_hoje: 0,
    };
    existing.total_pacotes += 1;
    if (toLocalDateKey(p.criado_em) === todayKey) {
      existing.total_hoje += 1;
    }
    opMap.set(p.criado_por, existing);
  }

  const dailyMap = new Map<string, number>();
  for (const p of ativosSemCancelar) {
    const day = toLocalDateKey(p.criado_em);
    dailyMap.set(day, (dailyMap.get(day) ?? 0) + 1);
  }
  const evolucao_diaria = Array.from(dailyMap.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .slice(-14)
    .map(([data, total]) => ({ data, total }));

  const ultimos_pacotes = [...pacotes]
    .sort((a, b) => b.criado_em.localeCompare(a.criado_em))
    .slice(0, 10);

  const response: DashboardResponse = {
    kpis: {
      total_pacotes: ativosSemCancelar.length,
      pacotes_hoje: pacotesHoje.length,
      total_gaylords: gaylords.length,
      gaylords_abertos: gaylords.filter((g) => g.status === 'ABERTO').length,
      gaylords_fechados: gaylords.filter((g) => g.status === 'FECHADO').length,
      gaylords_arquivados: gaylords.filter((g) => g.status === 'ARQUIVADO').length,
      pacotes_aguardando: pacotes.filter((p) => p.status === 'AGUARDANDO').length,
      pacotes_armazenados: pacotes.filter((p) => p.status === 'ARMAZENADO').length,
      pacotes_cancelados: pacotes.filter((p) => p.status === 'CANCELADO').length,
    },
    pacotes_por_gaylord: Array.from(gaylordMap.values()).sort((a, b) =>
      b.codigo.localeCompare(a.codigo)
    ),
    ultimos_pacotes,
    operadores_ranking: Array.from(opMap.values()).sort(
      (a, b) => b.total_pacotes - a.total_pacotes
    ),
    evolucao_diaria,
  };

  res.json(response);
});

// Pacotes CRUD & Consulta
app.get('/api/pacotes', requireAuth, async (req, res) => {
  const {
    q,
    semid,
    gaylordId,
    operadorId,
    status,
    dateFrom,
    dateTo,
    scope,
    page = '1',
    pageSize = '25',
  } = req.query as Record<string, string | undefined>;

  const store = await readStore();
  let items = filterByScope(store.pacotes, scope);

  if (semid?.trim()) {
    const needle = semid.trim().toUpperCase();
    items = items.filter((p) => p.semid.toUpperCase().includes(needle));
  }
  if (q?.trim()) {
    const needle = q.trim().toLowerCase();
    items = items.filter(
      (p) =>
        p.semid.toLowerCase().includes(needle) ||
        p.descricao.toLowerCase().includes(needle) ||
        p.categoria.toLowerCase().includes(needle) ||
        (p.gaylord_codigo ?? '').toLowerCase().includes(needle) ||
        p.criado_por_nome.toLowerCase().includes(needle) ||
        p.observacao.toLowerCase().includes(needle)
    );
  }
  if (gaylordId === 'SEM_GAYLORD') {
    items = items.filter((p) => !p.gaylord_id);
  } else if (gaylordId) {
    items = items.filter((p) => p.gaylord_id === gaylordId || p.gaylord_codigo === gaylordId);
  }
  if (operadorId) {
    items = items.filter((p) => p.criado_por === operadorId);
  }
  if (status) {
    items = items.filter((p) => p.status === (status as StatusPacote));
  }
  if (dateFrom) {
    items = items.filter((p) => toLocalDateKey(p.criado_em) >= dateFrom);
  }
  if (dateTo) {
    items = items.filter((p) => toLocalDateKey(p.criado_em) <= dateTo);
  }

  items.sort((a, b) => b.criado_em.localeCompare(a.criado_em));

  const pageNum = Math.max(1, Number.parseInt(page, 10) || 1);
  const sizeNum = Math.min(500, Math.max(1, Number.parseInt(pageSize, 10) || 25));
  const total = items.length;
  const start = (pageNum - 1) * sizeNum;
  const paged = items.slice(start, start + sizeNum);

  res.json({
    items: paged,
    total,
    page: pageNum,
    pageSize: sizeNum,
    totalPages: Math.max(1, Math.ceil(total / sizeNum)),
  });
});

app.post('/api/hu/gerar', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const { tipo, quantidade = 1, descricao } = req.body as {
      tipo?: 'PACOTE' | 'GAYLORD';
      quantidade?: number;
      descricao?: string;
    };

    const count = Math.min(50, Math.max(1, Math.floor(Number(quantidade) || 1)));
    const mode = tipo === 'GAYLORD' ? 'GAYLORD' : 'PACOTE';
    const generated: Array<{ tipo: 'PACOTE' | 'GAYLORD'; codigo: string; descricao: string; criado_em: string }> = [];

    if (mode === 'GAYLORD') {
      for (let i = 0; i < count; i++) {
        const g = await createGaylordAtomic({
          observacao: (descricao ?? '').trim() || 'HU Gaylord gerada',
          operador: req.currentUser!,
          isDemo: false,
        });
        generated.push({
          tipo: 'GAYLORD',
          codigo: g.codigo,
          descricao: g.observacao || 'Gaylord SSP21',
          criado_em: g.criado_em,
        });
      }
    } else {
      for (let i = 0; i < count; i++) {
        const p = await createPackageAtomic({
          descricao: (descricao ?? '').trim() || 'Pacote sem identificação',
          quantidade: 1,
          operador: req.currentUser!,
          isDemo: false,
        });
        generated.push({
          tipo: 'PACOTE',
          codigo: p.pacote.semid,
          descricao: p.pacote.descricao,
          criado_em: p.pacote.criado_em,
        });
      }
    }

    broadcastUpdate('hu_gerada', { tipo: mode, count: generated.length });
    res.status(201).json({ items: generated });
  } catch {
    res.status(500).json({ error: 'Falha ao gerar HU no servidor.' });
  }
});

app.post('/api/pacotes', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const { descricao, categoria, quantidade, observacao, foto_url, gaylord_id, clientRequestId, isDemo } =
      req.body as {
        descricao?: string;
        categoria?: string;
        quantidade?: number;
        observacao?: string;
        foto_url?: string | null;
        gaylord_id?: string | null;
        clientRequestId?: string;
        isDemo?: boolean;
      };

    if (!descricao || !descricao.trim()) {
      res.status(400).json({ error: 'A descrição do produto é obrigatória.' });
      return;
    }

    const result = await createPackageAtomic({
      descricao,
      categoria,
      quantidade: Number(quantidade) || 1,
      observacao,
      foto_url: foto_url || null,
      gaylord_id: gaylord_id || null,
      operador: req.currentUser!,
      clientRequestId,
      isDemo: Boolean(isDemo),
    });

    broadcastUpdate('pacote_criado', { semid: result.pacote.semid });
    res.status(result.duplicateRetry ? 200 : 201).json(result);
  } catch (err: unknown) {
    const code = err instanceof Error ? err.message : '';
    if (code === 'GAYLORD_NOT_FOUND') {
      res.status(404).json({ error: 'Gaylord selecionado não foi encontrado.' });
      return;
    }
    if (code === 'GAYLORD_NOT_OPEN') {
      res.status(400).json({ error: 'O Gaylord selecionado está fechado ou arquivado.' });
      return;
    }
    res.status(500).json({ error: 'Falha ao registrar pacote no servidor.' });
  }
});

app.patch(
  '/api/pacotes/:id',
  requireAuth,
  requireRole(['SUPERVISOR', 'ADMINISTRADOR']),
  async (req: AuthedRequest, res) => {
    try {
      const { descricao, categoria, quantidade, observacao, gaylord_id, status } = req.body as {
        descricao?: string;
        categoria?: string;
        quantidade?: number;
        observacao?: string;
        gaylord_id?: string | null;
        status?: StatusPacote;
      };

      const updated = await updatePackage({
        id: req.params.id,
        descricao,
        categoria,
        quantidade,
        observacao,
        gaylord_id,
        status,
        operador: req.currentUser!,
      });

      broadcastUpdate('pacote_atualizado', { semid: updated.semid });
      res.json({ pacote: updated });
    } catch (err: unknown) {
      const code = err instanceof Error ? err.message : '';
      if (code === 'PACOTE_NOT_FOUND') {
        res.status(404).json({ error: 'Pacote não encontrado.' });
        return;
      }
      if (code === 'GAYLORD_NOT_FOUND') {
        res.status(404).json({ error: 'Gaylord de destino não encontrado.' });
        return;
      }
      if (code === 'GAYLORD_NOT_OPEN') {
        res.status(400).json({ error: 'Gaylord de destino não está ABERTO.' });
        return;
      }
      res.status(500).json({ error: 'Erro ao atualizar pacote.' });
    }
  }
);

// Gaylords endpoints
app.get('/api/gaylords', requireAuth, async (req, res) => {
  const { status, q, scope } = req.query as Record<string, string | undefined>;
  const store = await readStore();
  let gaylords = filterByScope(store.gaylords, scope);
  const pacotes = filterByScope(store.pacotes, scope).filter((p) => p.status !== 'CANCELADO');

  if (status) {
    gaylords = gaylords.filter((g) => g.status === status);
  }
  if (q?.trim()) {
    const needle = q.trim().toLowerCase();
    gaylords = gaylords.filter(
      (g) =>
        g.codigo.toLowerCase().includes(needle) ||
        g.criado_por_nome.toLowerCase().includes(needle) ||
        g.observacao.toLowerCase().includes(needle)
    );
  }

  const result: GaylordComContagem[] = gaylords
    .map((g) => {
      const linked = pacotes.filter((p) => p.gaylord_id === g.id);
      return {
        ...g,
        total_pacotes: linked.length,
        total_itens: linked.reduce((acc, item) => acc + item.quantidade, 0),
      };
    })
    .sort((a, b) => b.criado_em.localeCompare(a.criado_em));

  res.json({ items: result });
});

app.get('/api/gaylords/:id', requireAuth, async (req, res) => {
  const store = await readStore();
  const gaylord = store.gaylords.find(
    (g) => g.id === req.params.id || g.codigo.toUpperCase() === req.params.id.toUpperCase()
  );
  if (!gaylord) {
    res.status(404).json({ error: 'Gaylord não encontrado.' });
    return;
  }

  const pacotes = store.pacotes
    .filter((p) => p.gaylord_id === gaylord.id && p.status !== 'CANCELADO')
    .sort((a, b) => b.atualizado_em.localeCompare(a.atualizado_em));

  const historico = store.historico
    .filter(
      (h) =>
        h.identificador.toUpperCase() === gaylord.codigo.toUpperCase() ||
        (h.dados_novos?.gaylord_codigo as string | undefined)?.toUpperCase() ===
          gaylord.codigo.toUpperCase()
    )
    .slice(0, 100);

  res.json({ gaylord, pacotes, historico });
});

app.post('/api/gaylords', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const { observacao, isDemo } = req.body as { observacao?: string; isDemo?: boolean };
    const gaylord = await createGaylordAtomic({
      observacao,
      operador: req.currentUser!,
      isDemo: Boolean(isDemo),
    });
    broadcastUpdate('gaylord_criado', { codigo: gaylord.codigo });
    res.status(201).json({ gaylord });
  } catch {
    res.status(500).json({ error: 'Falha ao criar novo Gaylord.' });
  }
});

app.post('/api/gaylords/:id/vincular', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const { semid } = req.body as { semid?: string };
    if (!semid?.trim()) {
      res.status(400).json({ error: 'Informe ou bipe um identificador SEMID válido.' });
      return;
    }

    const result = await linkPackageToGaylord({
      gaylordId: req.params.id,
      semidOrId: semid,
      operador: req.currentUser!,
    });

    broadcastUpdate('pacote_vinculado', {
      semid: result.pacote.semid,
      gaylord: result.gaylord.codigo,
    });
    res.json(result);
  } catch (err: unknown) {
    const code = err instanceof Error ? err.message : '';
    if (code === 'GAYLORD_NOT_FOUND') {
      res.status(404).json({ error: 'Gaylord não encontrado.' });
      return;
    }
    if (code === 'GAYLORD_NOT_OPEN') {
      res.status(400).json({ error: 'Gaylord não está ABERTO para movimentações.' });
      return;
    }
    if (code === 'PACOTE_NOT_FOUND') {
      res.status(404).json({ error: 'Pacote SEMID não encontrado no sistema.' });
      return;
    }
    if (code === 'PACOTE_CANCELADO') {
      res.status(400).json({ error: 'Este pacote foi cancelado e não pode ser vinculado.' });
      return;
    }
    if (code === 'PREVIOUS_GAYLORD_LOCKED') {
      res.status(403).json({
        error: 'Pacote está em um Gaylord fechado. Apenas Supervisor ou Administrador pode transferir.',
      });
      return;
    }
    res.status(500).json({ error: 'Erro ao vincular pacote ao Gaylord.' });
  }
});

app.post(
  '/api/gaylords/:id/status',
  requireAuth,
  requireRole(['SUPERVISOR', 'ADMINISTRADOR']),
  async (req: AuthedRequest, res) => {
    try {
      const { status, motivo } = req.body as { status?: StatusGaylord; motivo?: string };
      if (!status || !['ABERTO', 'FECHADO', 'ARQUIVADO'].includes(status)) {
        res.status(400).json({ error: 'Status inválido para Gaylord.' });
        return;
      }
      const updated = await changeGaylordStatus({
        gaylordId: req.params.id,
        targetStatus: status,
        motivo,
        operador: req.currentUser!,
      });
      broadcastUpdate('gaylord_status', { codigo: updated.codigo, status: updated.status });
      res.json({ gaylord: updated });
    } catch (err: unknown) {
      const code = err instanceof Error ? err.message : '';
      if (code === 'GAYLORD_NOT_FOUND') {
        res.status(404).json({ error: 'Gaylord não encontrado.' });
        return;
      }
      if (code === 'ARCHIVED_LOCKED') {
        res.status(403).json({ error: 'Apenas Administrador pode alterar um Gaylord arquivado.' });
        return;
      }
      res.status(500).json({ error: 'Erro ao atualizar status do Gaylord.' });
    }
  }
);

app.post(
  '/api/pacotes/transferir',
  requireAuth,
  requireRole(['SUPERVISOR', 'ADMINISTRADOR']),
  async (req: AuthedRequest, res) => {
    try {
      const { pacoteIds, targetGaylordId } = req.body as {
        pacoteIds?: string[];
        targetGaylordId?: string;
      };
      if (!Array.isArray(pacoteIds) || pacoteIds.length === 0 || !targetGaylordId) {
        res.status(400).json({ error: 'Selecione os pacotes e o Gaylord de destino.' });
        return;
      }

      const results = [];
      for (const pid of pacoteIds) {
        const resLink = await linkPackageToGaylord({
          gaylordId: targetGaylordId,
          semidOrId: pid,
          operador: req.currentUser!,
        });
        results.push(resLink.pacote);
      }

      broadcastUpdate('pacotes_transferidos', { count: results.length });
      res.json({ transferidos: results.length, pacotes: results });
    } catch (err: unknown) {
      const code = err instanceof Error ? err.message : '';
      if (code === 'GAYLORD_NOT_OPEN') {
        res.status(400).json({ error: 'O Gaylord de destino deve estar ABERTO.' });
        return;
      }
      res.status(500).json({ error: 'Erro ao transferir pacotes.' });
    }
  }
);

// Universal QR / Barcode lookup
app.get('/api/scan/:code', requireAuth, async (req, res) => {
  const code = decodeURIComponent(req.params.code).trim().toUpperCase();
  const store = await readStore();

  const pacote = store.pacotes.find((p) => p.semid.toUpperCase() === code);
  if (pacote) {
    res.json({ tipo: 'PACOTE', pacote });
    return;
  }

  const gaylord = store.gaylords.find((g) => g.codigo.toUpperCase() === code);
  if (gaylord) {
    const pacotes = store.pacotes.filter(
      (p) => p.gaylord_id === gaylord.id && p.status !== 'CANCELADO'
    );
    res.json({ tipo: 'GAYLORD', gaylord, pacotes });
    return;
  }

  res.status(404).json({ error: `Código "${code}" não encontrado no sistema.` });
});

// Audit History (read-only)
app.get('/api/historico', requireAuth, async (req, res) => {
  const {
    entidade,
    acao,
    identificador,
    operadorId,
    dateFrom,
    dateTo,
    scope,
    page = '1',
    pageSize = '40',
  } = req.query as Record<string, string | undefined>;

  const store = await readStore();
  let items = filterByScope(store.historico, scope);

  if (entidade) items = items.filter((h) => h.entidade === entidade);
  if (acao) items = items.filter((h) => h.acao === acao);
  if (operadorId) items = items.filter((h) => h.operador_id === operadorId);
  if (identificador?.trim()) {
    const needle = identificador.trim().toUpperCase();
    items = items.filter((h) => h.identificador.toUpperCase().includes(needle));
  }
  if (dateFrom) items = items.filter((h) => toLocalDateKey(h.criado_em) >= dateFrom);
  if (dateTo) items = items.filter((h) => toLocalDateKey(h.criado_em) <= dateTo);

  const pageNum = Math.max(1, Number.parseInt(page, 10) || 1);
  const sizeNum = Math.min(200, Math.max(1, Number.parseInt(pageSize, 10) || 40));
  const total = items.length;
  const start = (pageNum - 1) * sizeNum;

  res.json({
    items: items.slice(start, start + sizeNum),
    total,
    page: pageNum,
    totalPages: Math.max(1, Math.ceil(total / sizeNum)),
  });
});

// Import CSV / Sheets rows
app.post(
  '/api/import/csv',
  requireAuth,
  requireRole(['SUPERVISOR', 'ADMINISTRADOR']),
  async (req: AuthedRequest, res) => {
    try {
      const { rows, isDemo } = req.body as { rows?: ImportCsvRow[]; isDemo?: boolean };
      if (!Array.isArray(rows) || rows.length === 0) {
        res.status(400).json({ error: 'Nenhuma linha válida enviada para importação.' });
        return;
      }
      if (rows.length > 5000) {
        res.status(400).json({ error: 'Limite de 5.000 linhas por importação.' });
        return;
      }

      const result = await importRowsAtomic({
        rows,
        operador: req.currentUser!,
        isDemo: Boolean(isDemo),
      });

      broadcastUpdate('importacao_concluida', { importados: result.importados });
      res.json(result);
    } catch {
      res.status(500).json({ error: 'Falha ao processar importação de planilha.' });
    }
  }
);

// Optional Google Sheets Webhook sync (SSRF-guarded)
app.post(
  '/api/sheets/sync',
  requireAuth,
  requireRole(['SUPERVISOR', 'ADMINISTRADOR']),
  async (req: AuthedRequest, res) => {
    try {
      const store = await readStore();
      const webhookUrl = store.configuracao.sheets_webhook_url;
      if (!webhookUrl) {
        res.status(400).json({
          error: 'Nenhuma URL de integração Google Apps Script configurada em Administração.',
        });
        return;
      }
      if (!isValidGoogleSheetsWebhookUrl(webhookUrl)) {
        res.status(400).json({ error: 'URL de webhook Google Sheets inválida.' });
        return;
      }

      const { scope = 'real' } = req.body as { scope?: string };
      const pacotes = filterByScope(store.pacotes, scope);

      const payload = {
        unidade: 'SSP21',
        sincronizado_por: req.currentUser!.nome,
        sincronizado_em: new Date().toISOString(),
        total_registros: pacotes.length,
        registros: pacotes.map((p) => ({
          SEMID: p.semid,
          Descricao: p.descricao,
          Categoria: p.categoria,
          Quantidade: p.quantidade,
          Gaylord: p.gaylord_codigo ?? 'AGUARDANDO',
          Status: p.status,
          Operador: p.criado_por_nome,
          CriadoEm: p.criado_em,
        })),
      };

      const upstream = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(12000),
      });

      if (!upstream.ok) {
        res.status(502).json({
          error: `Google Sheets retornou status ${upstream.status}. Verifique a implantação do Apps Script.`,
        });
        return;
      }

      const syncTime = new Date().toISOString();
      await withStoreTransaction((s) => {
        s.configuracao.ultima_sincronizacao_sheets = syncTime;
      });

      res.json({ ok: true, sincronizado_em: syncTime, total_enviado: pacotes.length });
    } catch {
      res.status(502).json({ error: 'Não foi possível conectar ao webhook do Google Sheets.' });
    }
  }
);

// Administration routes (ADMINISTRADOR only)
app.get(
  '/api/admin/users',
  requireAuth,
  requireRole(['ADMINISTRADOR']),
  async (_req, res) => {
    const store = await readStore();
    res.json({ users: store.usuarios.map(toPublicUser) });
  }
);

app.post(
  '/api/admin/users',
  requireAuth,
  requireRole(['ADMINISTRADOR']),
  async (req: AuthedRequest, res) => {
    try {
      const { nome, email, password, perfil, ativo } = req.body as {
        nome?: string;
        email?: string;
        password?: string;
        perfil?: PerfilUsuario;
        ativo?: boolean;
      };
      const user = await createOrUpdateUser({
        nome,
        email,
        password,
        perfil,
        ativo,
        operador: req.currentUser!,
      });
      broadcastUpdate('usuario_atualizado');
      res.status(201).json({ user: toPublicUser(user) });
    } catch (err: unknown) {
      const code = err instanceof Error ? err.message : '';
      if (code === 'EMAIL_ALREADY_EXISTS') {
        res.status(409).json({ error: 'Já existe um usuário cadastrado com este e-mail.' });
        return;
      }
      if (code === 'INVALID_USER_PAYLOAD') {
        res.status(400).json({
          error: 'Informe nome, e-mail e senha (mínimo 6 caracteres).',
        });
        return;
      }
      res.status(500).json({ error: 'Erro ao criar usuário.' });
    }
  }
);

app.patch(
  '/api/admin/users/:id',
  requireAuth,
  requireRole(['ADMINISTRADOR']),
  async (req: AuthedRequest, res) => {
    try {
      const { nome, perfil, ativo, password } = req.body as {
        nome?: string;
        perfil?: PerfilUsuario;
        ativo?: boolean;
        password?: string;
      };
      const user = await createOrUpdateUser({
        id: req.params.id,
        nome,
        perfil,
        ativo,
        password,
        operador: req.currentUser!,
      });
      broadcastUpdate('usuario_atualizado');
      res.json({ user: toPublicUser(user) });
    } catch (err: unknown) {
      const code = err instanceof Error ? err.message : '';
      if (code === 'USER_NOT_FOUND') {
        res.status(404).json({ error: 'Usuário não encontrado.' });
        return;
      }
      if (code === 'LAST_ADMIN_CANNOT_BE_DISABLED') {
        res.status(400).json({ error: 'Não é possível desativar o último administrador ativo.' });
        return;
      }
      res.status(500).json({ error: 'Erro ao atualizar usuário.' });
    }
  }
);

app.patch(
  '/api/admin/sequences',
  requireAuth,
  requireRole(['ADMINISTRADOR']),
  async (req: AuthedRequest, res) => {
    try {
      const { semid_atual, gaylord_atual } = req.body as {
        semid_atual?: number;
        gaylord_atual?: number;
      };
      const sequencias = await updateSequencesAuthorized({
        semid_atual,
        gaylord_atual,
        operador: req.currentUser!,
      });
      broadcastUpdate('sequencias_atualizadas');
      res.json({ sequencias });
    } catch (err: unknown) {
      const code = err instanceof Error ? err.message : '';
      if (code.startsWith('SEMID_SEQUENCE_TOO_LOW:')) {
        const min = code.split(':')[1];
        res.status(400).json({
          error: `A sequência de SEMID não pode ser menor que o maior registro/sequência atual (${min}).`,
        });
        return;
      }
      if (code.startsWith('GAYLORD_SEQUENCE_TOO_LOW:')) {
        const min = code.split(':')[1];
        res.status(400).json({
          error: `A sequência de Gaylord não pode ser menor que o maior registro/sequência atual (${min}).`,
        });
        return;
      }
      res.status(500).json({ error: 'Erro ao atualizar sequências.' });
    }
  }
);

app.patch(
  '/api/admin/config',
  requireAuth,
  requireRole(['ADMINISTRADOR']),
  async (req: AuthedRequest, res) => {
    try {
      const { etiqueta_padrao, sheets_webhook_url } = req.body as {
        etiqueta_padrao?: {
          largura_mm: number;
          altura_mm: number;
          modo_impressao: 'termica' | 'a4_grade';
        };
        sheets_webhook_url?: string;
      };
      const configuracao = await updateSystemConfig({
        etiqueta_padrao,
        sheets_webhook_url,
        operador: req.currentUser!,
      });
      broadcastUpdate('config_atualizada');
      res.json({ configuracao });
    } catch (err: unknown) {
      if (err instanceof Error && err.message === 'INVALID_SHEETS_WEBHOOK_URL') {
        res.status(400).json({
          error: 'Informe uma URL HTTPS válida do Google Apps Script (script.google.com).',
        });
        return;
      }
      res.status(500).json({ error: 'Erro ao salvar configurações.' });
    }
  }
);

app.post(
  '/api/admin/demo/clear',
  requireAuth,
  requireRole(['ADMINISTRADOR']),
  async (req: AuthedRequest, res) => {
    await clearDemoData(req.currentUser!);
    broadcastUpdate('demo_cleared');
    res.json({ ok: true });
  }
);

app.post(
  '/api/admin/demo/seed',
  requireAuth,
  requireRole(['ADMINISTRADOR']),
  async (req: AuthedRequest, res) => {
    const { demoUsersPassword } = req.body as { demoUsersPassword?: string };
    await reseedDemoData(req.currentUser!, demoUsersPassword);
    broadcastUpdate('demo_seeded');
    res.json({ ok: true });
  }
);

// Vite / Static Frontend Serving
async function startServer(): Promise<void> {
  const port = Number(process.env.PORT || 3000);
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`SALVADOS SSP21 server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start SALVADOS SSP21 server:', err);
  process.exit(1);
});
