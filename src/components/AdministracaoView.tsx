import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  Database,
  Plus,
  Save,
  Shield,
  Trash2,
  UserPlus,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import type {
  ConfiguracaoSistema,
  PerfilUsuario,
  SequenciasControle,
  UsuarioPublico,
} from '../types/ssp21.ts';

interface AdministracaoViewProps {
  userRole: PerfilUsuario;
  onChanged: () => void;
}

export function AdministracaoView({ userRole, onChanged }: AdministracaoViewProps) {
  const isAdmin = userRole === 'ADMINISTRADOR';

  const [users, setUsers] = useState<UsuarioPublico[]>([]);
  const [sequencias, setSequencias] = useState<SequenciasControle | null>(null);
  const [config, setConfig] = useState<ConfiguracaoSistema | null>(null);

  // Novo usuário
  const [newNome, setNewNome] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newPerfil, setNewPerfil] = useState<PerfilUsuario>('OPERADOR');

  // Sequências
  const [semidSeqInput, setSemidSeqInput] = useState('');
  const [gaylordSeqInput, setGaylordSeqInput] = useState('');

  // Webhook Sheets & Etiqueta padrão
  const [webhookUrl, setWebhookUrl] = useState('');
  const [larguraMm, setLarguraMm] = useState(100);
  const [alturaMm, setAlturaMm] = useState(100);
  const [modoImpressao, setModoImpressao] = useState<'termica' | 'a4_grade'>('termica');

  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const loadAll = useCallback(async () => {
    if (!isAdmin) return;
    try {
      const [uRes, cRes] = await Promise.all([api.adminGetUsers(), api.getConfig()]);
      setUsers(uRes.users);
      setSequencias(cRes.sequencias);
      setSemidSeqInput(String(cRes.sequencias.semid_atual));
      setGaylordSeqInput(String(cRes.sequencias.gaylord_atual));
      setConfig(cRes.configuracao);
      setWebhookUrl(cRes.configuracao.sheets_webhook_url);
      setLarguraMm(cRes.configuracao.etiqueta_padrao.largura_mm);
      setAlturaMm(cRes.configuracao.etiqueta_padrao.altura_mm);
      setModoImpressao(cRes.configuracao.etiqueta_padrao.modo_impressao);
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao carregar painel administrativo.',
      });
    }
  }, [isAdmin]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  if (!isAdmin) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-2">
        <Shield className="w-8 h-8 text-slate-400 mx-auto" />
        <h2 className="text-base font-bold text-slate-900">Acesso Restrito</h2>
        <p className="text-xs text-slate-600">
          O módulo Administração é exclusivo do perfil ADMINISTRADOR.
        </p>
      </div>
    );
  }

  const handleCreateUser = async (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      await api.adminCreateUser({
        nome: newNome,
        email: newEmail,
        password: newPassword,
        perfil: newPerfil,
        ativo: true,
      });
      setNewNome('');
      setNewEmail('');
      setNewPassword('');
      setFeedback({ type: 'ok', text: 'Usuário cadastrado com sucesso.' });
      await loadAll();
      onChanged();
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao criar usuário.',
      });
    }
  };

  const handleUpdateUser = async (
    id: string,
    patch: { perfil?: PerfilUsuario; ativo?: boolean }
  ) => {
    setFeedback(null);
    try {
      await api.adminUpdateUser(id, patch);
      setFeedback({ type: 'ok', text: 'Permissões do usuário atualizadas.' });
      await loadAll();
      onChanged();
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao atualizar usuário.',
      });
    }
  };

  const handleSaveSequences = async (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      const res = await api.adminUpdateSequences({
        semid_atual: Number(semidSeqInput),
        gaylord_atual: Number(gaylordSeqInput),
      });
      setSequencias(res.sequencias);
      setFeedback({
        type: 'ok',
        text: `Sequências atualizadas. Próximo SEMID: SEMID_SSP21_${res.sequencias.semid_atual + 1}.`,
      });
      onChanged();
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao atualizar sequências.',
      });
    }
  };

  const handleSaveConfig = async (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      const res = await api.adminUpdateConfig({
        sheets_webhook_url: webhookUrl,
        etiqueta_padrao: {
          largura_mm: larguraMm,
          altura_mm: alturaMm,
          modo_impressao: modoImpressao,
        },
      });
      setConfig(res.configuracao);
      setFeedback({ type: 'ok', text: 'Configurações do sistema salvas.' });
      onChanged();
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao salvar configurações.',
      });
    }
  };

  const handleClearDemo = async () => {
    setFeedback(null);
    try {
      await api.adminClearDemo();
      setFeedback({
        type: 'ok',
        text: 'Registros de demonstração removidos. Operação real preservada.',
      });
      await loadAll();
      onChanged();
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao limpar demonstração.',
      });
    }
  };

  const handleSeedDemo = async () => {
    setFeedback(null);
    try {
      await api.adminSeedDemo();
      setFeedback({
        type: 'ok',
        text: 'Dados de demonstração restaurados e marcados separadamente.',
      });
      await loadAll();
      onChanged();
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao restaurar demonstração.',
      });
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900">Administração do Sistema</h2>
        <p className="text-xs text-slate-600 mt-0.5">
          Controle de usuários, perfis de acesso, sequências numéricas autorizadas e parâmetros SSP21
        </p>
      </div>

      {feedback && (
        <div
          className={`p-3 rounded-xl border text-xs flex items-center gap-2 ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          {feedback.type === 'ok' && <CheckCircle2 className="w-4 h-4 shrink-0" />}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Usuários e Permissões */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
        <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
          <UserPlus className="w-4 h-4" />
          <span>Usuários e Perfis de Acesso (RBAC)</span>
        </h3>

        <form onSubmit={handleCreateUser} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
          <div>
            <label className="block text-xs text-slate-500 mb-1">Nome completo</label>
            <input
              type="text"
              required
              value={newNome}
              onChange={(e) => setNewNome(e.target.value)}
              placeholder="Nome do colaborador"
              className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">E-mail</label>
            <input
              type="email"
              required
              value={newEmail}
              onChange={(e) => setNewEmail(e.target.value)}
              placeholder="colaborador@ssp21.com"
              className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">Senha (opcional)</label>
            <input
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Opcional"
              className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">Perfil</label>
            <select
              value={newPerfil}
              onChange={(e) => setNewPerfil(e.target.value as PerfilUsuario)}
              className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
            >
              <option value="OPERADOR">OPERADOR</option>
              <option value="SUPERVISOR">SUPERVISOR</option>
              <option value="ADMINISTRADOR">ADMINISTRADOR</option>
            </select>
          </div>
          <button
            type="submit"
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Adicionar Usuário</span>
          </button>
        </form>

        <div className="overflow-x-auto border border-slate-200 rounded-lg">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <th className="py-2.5 px-4">Colaborador</th>
                <th className="py-2.5 px-4">E-mail</th>
                <th className="py-2.5 px-4">Perfil</th>
                <th className="py-2.5 px-4">Situação</th>
                <th className="py-2.5 px-4 text-right">Ação</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {users.map((u) => (
                <tr key={u.id}>
                  <td className="py-2.5 px-4 font-medium text-slate-900">
                    {u.nome}
                    {u.isDemo && (
                      <span className="ml-2 text-[10px] text-amber-700 font-semibold">DEMO</span>
                    )}
                  </td>
                  <td className="py-2.5 px-4 font-mono text-slate-600">{u.email}</td>
                  <td className="py-2.5 px-4">
                    <select
                      value={u.perfil}
                      onChange={(e) =>
                        handleUpdateUser(u.id, { perfil: e.target.value as PerfilUsuario })
                      }
                      className="px-2 py-1 text-xs border border-slate-300 rounded bg-white"
                    >
                      <option value="OPERADOR">OPERADOR</option>
                      <option value="SUPERVISOR">SUPERVISOR</option>
                      <option value="ADMINISTRADOR">ADMINISTRADOR</option>
                    </select>
                  </td>
                  <td className="py-2.5 px-4">
                    <span className={u.ativo ? 'text-emerald-700 font-medium' : 'text-red-700'}>
                      {u.ativo ? 'Ativo' : 'Desativado'}
                    </span>
                  </td>
                  <td className="py-2.5 px-4 text-right">
                    <button
                      type="button"
                      onClick={() => handleUpdateUser(u.id, { ativo: !u.ativo })}
                      className="px-2.5 py-1 text-xs border border-slate-300 rounded hover:bg-slate-50"
                    >
                      {u.ativo ? 'Desativar' : 'Reativar'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Sequências Numéricas */}
        <form
          onSubmit={handleSaveSequences}
          className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
        >
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              Controle de Sequências Autorizadas
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              O servidor impede reduzir a sequência abaixo do maior identificador já emitido.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Último número SEMID emitido
              </label>
              <input
                type="number"
                value={semidSeqInput}
                onChange={(e) => setSemidSeqInput(e.target.value)}
                className="w-full px-3 py-2 font-mono text-sm border border-slate-300 rounded-lg tabular-nums"
              />
              <div className="mt-1 text-[11px] font-mono text-slate-500">
                Próximo: SEMID_SSP21_{(sequencias?.semid_atual ?? 5135) + 1}
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Último número Gaylord emitido
              </label>
              <input
                type="number"
                value={gaylordSeqInput}
                onChange={(e) => setGaylordSeqInput(e.target.value)}
                className="w-full px-3 py-2 font-mono text-sm border border-slate-300 rounded-lg tabular-nums"
              />
              <div className="mt-1 text-[11px] font-mono text-slate-500">
                Próximo: G{String((sequencias?.gaylord_atual ?? 324) + 1).padStart(4, '0')}_SSP21
              </div>
            </div>
          </div>

          <button
            type="submit"
            className="inline-flex items-center gap-2 px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg"
          >
            <Save className="w-3.5 h-3.5" />
            <span>Atualizar Sequências</span>
          </button>
        </form>

        {/* Configurações de etiqueta, Sheets e Demonstração */}
        <div className="space-y-6">
          <form
            onSubmit={handleSaveConfig}
            className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
          >
            <h3 className="text-sm font-bold text-slate-900">
              Parâmetros de Etiqueta e Integração Sheets
            </h3>

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-xs text-slate-500 mb-1">Largura padrão (mm)</label>
                <input
                  type="number"
                  min={30}
                  max={210}
                  value={larguraMm}
                  onChange={(e) => setLarguraMm(Number(e.target.value) || 100)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-500 mb-1">Altura padrão (mm)</label>
                <input
                  type="number"
                  min={25}
                  max={297}
                  value={alturaMm}
                  onChange={(e) => setAlturaMm(Number(e.target.value) || 100)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-500 mb-1">Modo padrão</label>
                <select
                  value={modoImpressao}
                  onChange={(e) =>
                    setModoImpressao(e.target.value === 'a4_grade' ? 'a4_grade' : 'termica')
                  }
                  className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                >
                  <option value="termica">Térmica</option>
                  <option value="a4_grade">Grade A4</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs text-slate-500 mb-1">
                URL Webhook Google Apps Script (opcional, HTTPS script.google.com)
              </label>
              <input
                type="url"
                value={webhookUrl}
                onChange={(e) => setWebhookUrl(e.target.value)}
                placeholder="https://script.google.com/macros/s/.../exec"
                className="w-full px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
              />
            </div>

            <button
              type="submit"
              className="inline-flex items-center gap-2 px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg"
            >
              <Save className="w-3.5 h-3.5" />
              <span>Salvar Configurações</span>
            </button>
          </form>

          <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h4 className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                <Database className="w-4 h-4" />
                <span>Dados de Demonstração</span>
              </h4>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Separação clara entre testes e registros reais da unidade {config?.unidade ?? 'SSP21'}.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleSeedDemo}
                className="px-3 py-1.5 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg"
              >
                Restaurar Demo
              </button>
              <button
                type="button"
                onClick={handleClearDemo}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 rounded-lg"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Limpar Demo</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
