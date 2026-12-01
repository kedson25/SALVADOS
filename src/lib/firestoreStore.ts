import {
  collection,
  deleteField,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  setDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import type { GaylordComContagem, PacoteSemid } from '../types/ssp21.ts';
import { db, handleFirestoreError, OperationType } from './firebase.ts';

const DEFAULT_OPERATOR_ID = 'operador-ssp21';
const DEFAULT_OPERATOR_NAME = 'Operador SSP21';

const SEQUENCE_DOC_PATH = 'sequences/control';
const BIPADOS_SHARED_DOC_PATH = 'historico/bipados_ativo';
const DEFAULT_SEMID_BASE = 5135;
const DEFAULT_GAYLORD_BASE = 324;

export interface BipadoItem {
  semid: string;
  descricao: string;
  gaylord_codigo: string | null;
  quantidade: number;
  status: PacoteSemid['status'];
  bipado_em: string;
}

function parseRawBipadoItems(rawItems: unknown): BipadoItem[] {
  if (!Array.isArray(rawItems)) return [];
  return rawItems
    .filter((it): it is Record<string, unknown> => Boolean(it && typeof it === 'object'))
    .map((it) => ({
      semid: String(it.semid ?? ''),
      descricao: String(it.descricao ?? ''),
      gaylord_codigo: it.gaylord_codigo ? String(it.gaylord_codigo) : null,
      quantidade: Math.max(1, Number(it.quantidade) || 1),
      status: (it.status === 'ARMAZENADO' ? 'ARMAZENADO' : 'AGUARDANDO') as PacoteSemid['status'],
      bipado_em: String(it.bipado_em ?? new Date().toISOString()),
    }))
    .filter((it) => Boolean(it.semid));
}

export function subscribeBipadosShared(
  onData: (items: BipadoItem[], hasRemoteState: boolean) => void
): Unsubscribe {
  const q = query(collection(db, 'historico'), where('entidade', '==', 'BIPADOS_STATE'));
  return onSnapshot(
    q,
    (snapshot) => {
      if (snapshot.empty) {
        onData([], false);
        return;
      }
      let latestTs = '';
      let latestItems: BipadoItem[] = [];
      snapshot.docs.forEach((docSnap) => {
        const d = docSnap.data();
        const ts = String(d.atualizado_em ?? d.criado_em ?? '');
        if (ts >= latestTs) {
          latestTs = ts;
          latestItems = parseRawBipadoItems(d.items);
        }
      });
      onData(latestItems, true);
    },
    () => {
      // fallback to local state if rules restrict read
    }
  );
}

export async function saveBipadosSharedFirestore(items: BipadoItem[]): Promise<void> {
  const now = new Date().toISOString();
  const payload = {
    id: 'bipados_ativo',
    entidade: 'BIPADOS_STATE',
    acao: 'ATUALIZACAO_LISTA_BIPADOS',
    items,
    criado_em: now,
    atualizado_em: now,
  };
  try {
    await setDoc(doc(db, BIPADOS_SHARED_DOC_PATH), payload);
  } catch {
    try {
      const fallbackId = `bipados_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      await setDoc(doc(db, 'historico', fallbackId), {
        ...payload,
        id: fallbackId,
      });
    } catch {
      // ignore if offline or rules restrict
    }
  }
}

export async function clearBipadosSharedFirestore(): Promise<void> {
  await saveBipadosSharedFirestore([]);
}

export function formatSemid(num: number): string {
  return `SEMID_SSP21_${num}`;
}

export function formatGaylordCode(num: number): string {
  return `G${String(num).padStart(4, '0')}_SSP21`;
}

export function parseSemidNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^\d+$/.test(trimmed)) {
    const val = Number.parseInt(trimmed, 10);
    return Number.isSafeInteger(val) && val >= 0 ? val : null;
  }
  const match = trimmed.match(/^SEMID[_\-\s]*(?:SSP21[_\-\s]*)?(\d+)$/i);
  if (!match) return null;
  const val = Number.parseInt(match[1], 10);
  return Number.isSafeInteger(val) && val >= 0 ? val : null;
}

export function parseGaylordNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^\d+$/.test(trimmed)) {
    const val = Number.parseInt(trimmed, 10);
    return Number.isSafeInteger(val) && val >= 0 ? val : null;
  }
  const match = trimmed.match(/^G(\d+)(?:[_\-\s]*SSP21)?$/i);
  if (!match) return null;
  const val = Number.parseInt(match[1], 10);
  return Number.isSafeInteger(val) && val >= 0 ? val : null;
}

export interface SequenceControlState {
  semid_atual: number;
  gaylord_atual: number;
  atualizado_em: string;
}

export function subscribeSequenceControl(
  onData: (state: SequenceControlState) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const seqRef = doc(db, 'sequences', 'control');
  return onSnapshot(
    seqRef,
    (snap) => {
      if (!snap.exists()) {
        onData({
          semid_atual: DEFAULT_SEMID_BASE,
          gaylord_atual: DEFAULT_GAYLORD_BASE,
          atualizado_em: '',
        });
        return;
      }
      const d = snap.data();
      onData({
        semid_atual: Number(d.semid_atual ?? DEFAULT_SEMID_BASE),
        gaylord_atual: Number(d.gaylord_atual ?? DEFAULT_GAYLORD_BASE),
        atualizado_em: String(d.atualizado_em ?? ''),
      });
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, SEQUENCE_DOC_PATH);
      } catch (wrapped) {
        if (onError) {
          onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
        }
      }
    }
  );
}

export async function updateSequenceControlFirestore(input: {
  semidAtual: number;
  gaylordAtual: number;
}): Promise<SequenceControlState> {
  const cleanSemid = Math.floor(Number(input.semidAtual));
  const cleanGaylord = Math.floor(Number(input.gaylordAtual));

  if (!Number.isSafeInteger(cleanSemid) || cleanSemid < 0) {
    throw new Error('Número do último SEMID inválido.');
  }
  if (!Number.isSafeInteger(cleanGaylord) || cleanGaylord < 0) {
    throw new Error('Número do último Gaylord inválido.');
  }

  try {
    const updated = await runTransaction(db, async (tx) => {
      const seqRef = doc(db, 'sequences', 'control');
      const now = new Date().toISOString();

      tx.set(seqRef, {
        semid_atual: cleanSemid,
        gaylord_atual: cleanGaylord,
        atualizado_em: now,
      });

      const histId = makeUuid();
      tx.set(doc(db, 'historico', histId), {
        id: histId,
        entidade: 'SEQUENCIA',
        identificador: `SEMID=${cleanSemid} | GAYLORD=${cleanGaylord}`,
        acao: 'AJUSTE_SEQUENCIA',
        operador_id: DEFAULT_OPERATOR_ID,
        operador_nome: DEFAULT_OPERATOR_NAME,
        criado_em: now,
      });

      return {
        semid_atual: cleanSemid,
        gaylord_atual: cleanGaylord,
        atualizado_em: now,
      };
    });

    return updated;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, SEQUENCE_DOC_PATH);
  }
}

function makeUuid(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function subscribeGaylords(
  onData: (items: GaylordComContagem[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const path = 'gaylords';
  const q = query(collection(db, path), orderBy('criado_em', 'desc'));
  return onSnapshot(
    q,
    (snapshot) => {
      const items: GaylordComContagem[] = snapshot.docs.map((docSnap) => {
        const d = docSnap.data();
        return {
          id: String(d.id ?? docSnap.id),
          codigo: String(d.codigo ?? docSnap.id),
          status:
            d.status === 'FECHADO' || d.status === 'ARQUIVADO' ? d.status : 'ABERTO',
          criado_por: String(d.criado_por ?? DEFAULT_OPERATOR_ID),
          criado_por_nome: String(d.criado_por_nome ?? DEFAULT_OPERATOR_NAME),
          criado_em: String(d.criado_em ?? new Date().toISOString()),
          fechado_em: d.fechado_em ? String(d.fechado_em) : null,
          observacao: String(d.observacao ?? ''),
          isDemo: Boolean(d.isDemo),
          total_pacotes: Number(d.total_pacotes ?? 0),
          total_itens: Number(d.total_itens ?? 0),
        };
      });
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        if (onError) {
          onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
        }
      }
    }
  );
}

export function subscribePacotes(
  onData: (items: PacoteSemid[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const path = 'pacotes';
  const q = query(collection(db, path), orderBy('criado_em', 'desc'));
  return onSnapshot(
    q,
    (snapshot) => {
      const items: PacoteSemid[] = snapshot.docs.map((docSnap) => {
        const d = docSnap.data();
        return {
          id: String(d.id ?? docSnap.id),
          semid: String(d.semid ?? docSnap.id),
          descricao: String(d.descricao ?? ''),
          categoria: String(d.categoria ?? ''),
          quantidade: Number(d.quantidade ?? 1),
          observacao: String(d.observacao ?? ''),
          foto_url: d.foto_url ? String(d.foto_url) : null,
          gaylord_id: d.gaylord_id ? String(d.gaylord_id) : null,
          gaylord_codigo: d.gaylord_codigo ? String(d.gaylord_codigo) : null,
          status: d.status === 'ARMAZENADO' ? 'ARMAZENADO' : 'AGUARDANDO',
          criado_por: String(d.criado_por ?? DEFAULT_OPERATOR_ID),
          criado_por_nome: String(d.criado_por_nome ?? DEFAULT_OPERATOR_NAME),
          criado_em: String(d.criado_em ?? new Date().toISOString()),
          atualizado_em: String(d.atualizado_em ?? new Date().toISOString()),
          isDemo: Boolean(d.isDemo),
        };
      });
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        if (onError) {
          onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
        }
      }
    }
  );
}

function docDataToPacote(id: string, d: Record<string, unknown>): PacoteSemid {
  return {
    id: String(d.id ?? id),
    semid: String(d.semid ?? id),
    descricao: String(d.descricao ?? ''),
    categoria: String(d.categoria ?? ''),
    quantidade: Number(d.quantidade ?? 1),
    observacao: String(d.observacao ?? ''),
    foto_url: d.foto_url ? String(d.foto_url) : null,
    gaylord_id: d.gaylord_id ? String(d.gaylord_id) : null,
    gaylord_codigo: d.gaylord_codigo ? String(d.gaylord_codigo) : null,
    status: d.status === 'ARMAZENADO' ? 'ARMAZENADO' : 'AGUARDANDO',
    criado_por: String(d.criado_por ?? DEFAULT_OPERATOR_ID),
    criado_por_nome: String(d.criado_por_nome ?? DEFAULT_OPERATOR_NAME),
    criado_em: String(d.criado_em ?? new Date().toISOString()),
    atualizado_em: String(d.atualizado_em ?? new Date().toISOString()),
    isDemo: Boolean(d.isDemo),
  };
}

export async function getPacoteBySemidFirestore(semid: string): Promise<PacoteSemid | null> {
  const cleanId = semid.trim().toUpperCase();
  if (!cleanId) return null;

  const num = parseSemidNumber(cleanId);
  const candidateIds = new Set<string>([cleanId]);
  if (num !== null) {
    candidateIds.add(formatSemid(num));
    candidateIds.add(`SEMID_SSP21_${String(num).padStart(4, '0')}`);
    candidateIds.add(String(num));
  }

  try {
    for (const candidate of candidateIds) {
      const snap = await getDoc(doc(db, 'pacotes', candidate));
      if (snap.exists()) {
        return docDataToPacote(snap.id, snap.data() as Record<string, unknown>);
      }
    }

    const qSnap = await getDocs(
      query(collection(db, 'pacotes'), where('semid', 'in', Array.from(candidateIds).slice(0, 10)))
    );
    if (!qSnap.empty) {
      const first = qSnap.docs[0];
      return docDataToPacote(first.id, first.data() as Record<string, unknown>);
    }

    return null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `pacotes/${cleanId}`);
  }
}

export async function createPacoteFirestore(input: {
  descricao: string;
  categoria?: string;
  quantidade: number;
  observacao?: string;
  foto_url?: string | null;
  gaylord_id?: string | null;
  specificSemidNumber?: number | null;
  allowOverwrite?: boolean;
}): Promise<PacoteSemid> {
  const cleanDescricao = input.descricao.trim().slice(0, 300);
  if (!cleanDescricao) {
    throw new Error('Informe o nome ou descrição do produto.');
  }

  const cleanCategoria = (input.categoria ?? '').trim().slice(0, 120);
  const cleanObs = (input.observacao ?? '').trim().slice(0, 500);
  const cleanQtd = Math.max(1, Math.floor(Number(input.quantidade) || 1));
  const cleanFoto =
    input.foto_url && input.foto_url.length <= 300000 ? input.foto_url : null;
  const targetGaylordId = input.gaylord_id?.trim() || null;
  const forcedNum =
    typeof input.specificSemidNumber === 'number' &&
    Number.isSafeInteger(input.specificSemidNumber) &&
    input.specificSemidNumber >= 0
      ? input.specificSemidNumber
      : null;

  try {
    const createdPacote = await runTransaction(db, async (tx) => {
      const seqRef = doc(db, 'sequences', 'control');
      const seqSnap = await tx.get(seqRef);

      let semidAtual = DEFAULT_SEMID_BASE;
      let gaylordAtual = DEFAULT_GAYLORD_BASE;
      if (seqSnap.exists()) {
        const sData = seqSnap.data();
        semidAtual = Number(sData.semid_atual ?? DEFAULT_SEMID_BASE);
        gaylordAtual = Number(sData.gaylord_atual ?? DEFAULT_GAYLORD_BASE);
      }

      let linkedGaylordCode: string | null = null;
      let gaylordRef: ReturnType<typeof doc> | null = null;
      let nextTotalPacotes = 0;
      let nextTotalItens = 0;

      if (targetGaylordId) {
        gaylordRef = doc(db, 'gaylords', targetGaylordId);
        const gSnap = await tx.get(gaylordRef);
        if (!gSnap.exists()) {
          throw new Error('GAYLORD_NOT_FOUND');
        }
        const gData = gSnap.data() as Record<string, unknown>;
        if (gData.status !== 'ABERTO') {
          throw new Error('GAYLORD_NOT_OPEN');
        }
        linkedGaylordCode = String(gData.codigo ?? targetGaylordId);
        nextTotalPacotes = Number(gData.total_pacotes ?? 0) + 1;
        nextTotalItens = Number(gData.total_itens ?? 0) + cleanQtd;
      }

      const targetSemidNum = forcedNum !== null ? forcedNum : semidAtual + 1;
      const semid = formatSemid(targetSemidNum);
      const pacoteRef = doc(db, 'pacotes', semid);

      if (forcedNum !== null && !input.allowOverwrite) {
        const existingSnap = await tx.get(pacoteRef);
        if (existingSnap.exists()) {
          throw new Error('SEMID_ALREADY_EXISTS');
        }
      }

      const now = new Date().toISOString();

      const pacoteDoc: PacoteSemid = {
        id: semid,
        semid,
        descricao: cleanDescricao,
        categoria: cleanCategoria,
        quantidade: cleanQtd,
        observacao: cleanObs,
        foto_url: cleanFoto,
        gaylord_id: targetGaylordId,
        gaylord_codigo: linkedGaylordCode,
        status: targetGaylordId ? 'ARMAZENADO' : 'AGUARDANDO',
        criado_por: DEFAULT_OPERATOR_ID,
        criado_por_nome: DEFAULT_OPERATOR_NAME,
        criado_em: now,
        atualizado_em: now,
        isDemo: false,
      };

      const nextControlSemid = Math.max(semidAtual, targetSemidNum);
      if (!seqSnap.exists() || nextControlSemid !== semidAtual) {
        tx.set(seqRef, {
          semid_atual: nextControlSemid,
          gaylord_atual: gaylordAtual,
          atualizado_em: now,
        });
      }
      tx.set(pacoteRef, {
        id: pacoteDoc.id,
        semid: pacoteDoc.semid,
        descricao: pacoteDoc.descricao,
        categoria: pacoteDoc.categoria,
        quantidade: pacoteDoc.quantidade,
        observacao: pacoteDoc.observacao,
        ...(pacoteDoc.foto_url ? { foto_url: pacoteDoc.foto_url } : {}),
        ...(pacoteDoc.gaylord_id ? { gaylord_id: pacoteDoc.gaylord_id } : {}),
        ...(pacoteDoc.gaylord_codigo ? { gaylord_codigo: pacoteDoc.gaylord_codigo } : {}),
        status: pacoteDoc.status,
        criado_por: pacoteDoc.criado_por,
        criado_por_nome: pacoteDoc.criado_por_nome,
        criado_em: pacoteDoc.criado_em,
        atualizado_em: pacoteDoc.atualizado_em,
        isDemo: false,
      });

      if (gaylordRef && linkedGaylordCode) {
        tx.update(gaylordRef, {
          total_pacotes: nextTotalPacotes,
          total_itens: nextTotalItens,
        });
      }

      const histId = makeUuid();
      tx.set(doc(db, 'historico', histId), {
        id: histId,
        entidade: 'PACOTE',
        identificador: semid,
        acao: 'CRIACAO_PACOTE',
        operador_id: DEFAULT_OPERATOR_ID,
        operador_nome: DEFAULT_OPERATOR_NAME,
        criado_em: now,
      });

      return pacoteDoc;
    });

    return createdPacote;
  } catch (error) {
    if (error instanceof Error) {
      if (error.message === 'GAYLORD_NOT_FOUND') {
        throw new Error('Gaylord selecionado não foi encontrado.');
      }
      if (error.message === 'GAYLORD_NOT_OPEN') {
        throw new Error('O Gaylord selecionado está fechado ou arquivado.');
      }
      if (error.message === 'SEMID_ALREADY_EXISTS') {
        throw new Error('Este código SEMID já está cadastrado no sistema.');
      }
    }
    handleFirestoreError(error, OperationType.WRITE, SEQUENCE_DOC_PATH);
  }
}

export async function deletePacoteFirestore(pacoteId: string): Promise<void> {
  const cleanId = pacoteId.trim();
  if (!cleanId) return;

  try {
    await runTransaction(db, async (tx) => {
      const pacoteRef = doc(db, 'pacotes', cleanId);
      const pacoteSnap = await tx.get(pacoteRef);
      if (!pacoteSnap.exists()) return;

      const pData = pacoteSnap.data() as Record<string, unknown>;
      const targetGaylordId = pData.gaylord_id ? String(pData.gaylord_id).trim() : '';
      const qtd = Math.max(1, Number(pData.quantidade) || 1);

      if (targetGaylordId) {
        const gaylordRef = doc(db, 'gaylords', targetGaylordId);
        const gSnap = await tx.get(gaylordRef);
        if (gSnap.exists()) {
          const gData = gSnap.data() as Record<string, unknown>;
          const nextPacotes = Math.max(0, Number(gData.total_pacotes ?? 0) - 1);
          const nextItens = Math.max(0, Number(gData.total_itens ?? 0) - qtd);
          tx.update(gaylordRef, {
            total_pacotes: nextPacotes,
            total_itens: nextItens,
          });
        }
      }

      tx.delete(pacoteRef);

      const histId = makeUuid();
      tx.set(doc(db, 'historico', histId), {
        id: histId,
        entidade: 'PACOTE',
        identificador: cleanId,
        acao: 'CANCELAMENTO_PACOTE',
        operador_id: DEFAULT_OPERATOR_ID,
        operador_nome: DEFAULT_OPERATOR_NAME,
        criado_em: new Date().toISOString(),
      });
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `pacotes/${cleanId}`);
  }
}

export async function createGaylordsFirestore(
  countInput: number,
  observacaoInput?: string
): Promise<GaylordComContagem[]> {
  const count = Math.min(50, Math.max(1, Math.floor(Number(countInput) || 1)));
  const cleanObs = (observacaoInput ?? '').trim().slice(0, 300);

  try {
    const created = await runTransaction(db, async (tx) => {
      const seqRef = doc(db, 'sequences', 'control');
      const seqSnap = await tx.get(seqRef);

      let semidAtual = DEFAULT_SEMID_BASE;
      let gaylordAtual = DEFAULT_GAYLORD_BASE;
      if (seqSnap.exists()) {
        const sData = seqSnap.data();
        semidAtual = Number(sData.semid_atual ?? DEFAULT_SEMID_BASE);
        gaylordAtual = Number(sData.gaylord_atual ?? DEFAULT_GAYLORD_BASE);
      }

      const now = new Date().toISOString();
      const items: GaylordComContagem[] = [];

      let currentG = gaylordAtual;
      for (let i = 0; i < count; i++) {
        currentG += 1;
        const codigo = formatGaylordCode(currentG);
        const gaylordDoc: GaylordComContagem = {
          id: codigo,
          codigo,
          status: 'ABERTO',
          criado_por: DEFAULT_OPERATOR_ID,
          criado_por_nome: DEFAULT_OPERATOR_NAME,
          criado_em: now,
          fechado_em: null,
          observacao: cleanObs,
          isDemo: false,
          total_pacotes: 0,
          total_itens: 0,
        };

        tx.set(doc(db, 'gaylords', codigo), {
          id: gaylordDoc.id,
          codigo: gaylordDoc.codigo,
          status: gaylordDoc.status,
          criado_por: gaylordDoc.criado_por,
          criado_por_nome: gaylordDoc.criado_por_nome,
          criado_em: gaylordDoc.criado_em,
          observacao: gaylordDoc.observacao,
          total_pacotes: 0,
          total_itens: 0,
          isDemo: false,
        });

        const histId = makeUuid();
        tx.set(doc(db, 'historico', histId), {
          id: histId,
          entidade: 'GAYLORD',
          identificador: codigo,
          acao: 'CRIACAO_GAYLORD',
          operador_id: DEFAULT_OPERATOR_ID,
          operador_nome: DEFAULT_OPERATOR_NAME,
          criado_em: now,
        });

        items.push(gaylordDoc);
      }

      tx.set(seqRef, {
        semid_atual: semidAtual,
        gaylord_atual: currentG,
        atualizado_em: now,
      });

      return items;
    });

    return created;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'gaylords');
  }
}

export async function deleteGaylordFirestore(gaylordId: string): Promise<void> {
  const cleanId = gaylordId.trim();
  if (!cleanId) return;

  try {
    const linkedSnap = await getDocs(
      query(collection(db, 'pacotes'), where('gaylord_id', '==', cleanId))
    );

    const now = new Date().toISOString();

    await runTransaction(db, async (tx) => {
      const gaylordRef = doc(db, 'gaylords', cleanId);
      const gaylordSnap = await tx.get(gaylordRef);
      if (!gaylordSnap.exists()) return;

      tx.delete(gaylordRef);

      const histId = makeUuid();
      tx.set(doc(db, 'historico', histId), {
        id: histId,
        entidade: 'GAYLORD',
        identificador: cleanId,
        acao: 'EXCLUSAO_GAYLORD',
        operador_id: DEFAULT_OPERATOR_ID,
        operador_nome: DEFAULT_OPERATOR_NAME,
        criado_em: now,
      });
    });

    if (!linkedSnap.empty) {
      try {
        const batch = writeBatch(db);
        linkedSnap.docs.forEach((docSnap) => {
          batch.update(docSnap.ref, {
            gaylord_id: deleteField(),
            gaylord_codigo: deleteField(),
            status: 'AGUARDANDO',
            atualizado_em: now,
          });
        });
        await batch.commit();
      } catch {
        // Caso as regras não permitam update em pacotes, a exclusão do Gaylord já foi concluída
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `gaylords/${cleanId}`);
  }
}

export function formatFirestoreUiError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes('permission-denied') || raw.includes('Missing or insufficient permissions')) {
    return 'Permissão negada no Firestore do projeto "destinacao". Verifique as regras de segurança do Firestore no Console do Firebase.';
  }
  if (raw.includes('the client is offline') || raw.includes('unavailable')) {
    return 'Sem conexão com o Firestore. Verifique sua internet ou se o banco Firestore foi criado no projeto "destinacao".';
  }
  try {
    const parsed = JSON.parse(raw) as { error?: string };
    if (parsed?.error) return parsed.error;
  } catch {
    // plain message
  }
  return raw || 'Erro ao salvar no Firebase.';
}
