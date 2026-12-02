import { useState } from 'react';
import { createAccount } from '../logic/cloud';
import { login, logout, resolveConflict, useCloud, type Summary } from '../cloudSync';
import { useStore } from '../store';
import { Badge, Card, confirmDialog, Field, Modal } from './ui';

const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '—');
const hm = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '');

/** Linha de estado no rodapé do menu. */
export function CloudSidebarStatus() {
  const s = useCloud();
  const go = useStore((x) => x.go);
  const link = (text: string) => <button className="drive-link" onClick={() => go('configuracoes', 'online')}>{text}</button>;
  switch (s.status) {
    case 'desconectado':
      return <div className="drive-status off">☁ Não salvo online · {link('entrar')}</div>;
    case 'entrar':
      return <div className="drive-status warn">☁ Entre para salvar online{s.dirty ? ' (há alterações não enviadas)' : ''} · {link('entrar')}</div>;
    case 'conectando':
      return <div className="drive-status">☁ Conectando…</div>;
    case 'enviando':
      return <div className="drive-status">☁ Salvando online…</div>;
    case 'sincronizado':
      return <div className="drive-status ok">☁ Salvo online{s.lastSyncAt ? ` às ${hm(s.lastSyncAt)}` : ''}{s.email ? <><br /><span className="drive-email">{s.email}</span></> : null}</div>;
    case 'conflito':
      return <div className="drive-status warn">☁ Escolha qual versão manter</div>;
    case 'erro':
      return <div className="drive-status err">☁ Não foi possível salvar online · {link('detalhes')}</div>;
  }
}

/** Aviso no topo enquanto os dados estiverem só neste navegador. */
export function CloudBanner() {
  const s = useCloud();
  const go = useStore((x) => x.go);
  const page = useStore((x) => x.page);
  const isDemo = useStore((x) => x.data.isDemo);
  if (isDemo || page === 'configuracoes') return null;
  if (s.status === 'entrar')
    return (
      <div className="demo-banner drive-banner no-print">
        ☁ Sua sessão terminou. <b>Entre com e-mail e senha</b> para carregar os dados mais recentes{s.dirty ? ' e enviar as alterações feitas aqui' : ''}.{' '}
        <button className="btn small primary" onClick={() => go('configuracoes', 'online')}>Entrar</button>
      </div>
    );
  if (s.status === 'desconectado')
    return (
      <div className="demo-banner drive-banner no-print">
        ☁ Os dados estão salvos <b>apenas neste navegador</b>. Entre com e-mail e senha para salvá-los online e usá-los em qualquer computador.{' '}
        <button className="btn small primary" onClick={() => go('configuracoes', 'online')}>Salvar online</button>
      </div>
    );
  return null;
}

function SummaryBox({ title, s }: { title: string; s: Summary }) {
  return (
    <div className="card" style={{ margin: 0 }}>
      <h3 style={{ marginBottom: 6 }}>{title}</h3>
      <p className="small">Última alteração: <b>{fmt(s.updatedAt)}</b></p>
      <p className="small">{s.classes} turmas · {s.teachers} professores · {s.schedules} grade(s)</p>
    </div>
  );
}

/** Janela exibida quando a versão online e a deste navegador são diferentes. */
export function CloudConflictModal() {
  const c = useCloud((s) => s.conflict);
  if (!c) return null;
  const choose = async (choice: 'online' | 'local') => {
    const msg = choice === 'online'
      ? 'Os dados deste navegador serão substituídos pelos dados salvos online. Continuar?'
      : 'Os dados salvos online serão substituídos pelos dados deste navegador. Continuar?';
    if (await confirmDialog('Confirmar', msg, { danger: true })) resolveConflict(choice);
  };
  return (
    <Modal wide title="Existem duas versões diferentes dos dados" onClose={() => { /* é preciso escolher */ }}
      footer={<>
        <button className="btn" onClick={() => choose('local')}>Manter os dados deste navegador</button>
        <button className="btn primary" onClick={() => choose('online')}>Usar os dados salvos online</button>
      </>}>
      <p>Os dados salvos online foram alterados (provavelmente em outro computador) e este navegador também tem alterações diferentes.
        Para não perder nada sem querer, escolha qual versão manter.</p>
      <div className="grid2" style={{ margin: '12px 0' }}>
        <SummaryBox title="☁ Salvos online" s={c.remoteSummary} />
        <SummaryBox title="💻 Neste navegador" s={c.localSummary} />
      </div>
      <p className="muted small">Na dúvida, escolha a versão com a alteração mais recente. Se quiser guardar a outra versão, baixe antes um backup em Configurações e backups → Backup e armazenamento.</p>
    </Modal>
  );
}

function LoginForm() {
  const toast = useStore((x) => x.toast);
  const [mode, setMode] = useState<'entrar' | 'criar'>('entrar');
  const [email, setEmail] = useState(useCloud.getState().email ?? '');
  const [password, setPassword] = useState('');
  const [password2, setPassword2] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return setErr('Informe um e-mail válido.');
    if (mode === 'criar') {
      if (password.length < 8) return setErr('A senha deve ter pelo menos 8 caracteres.');
      if (password !== password2) return setErr('As senhas digitadas não são iguais.');
    }
    setBusy(true);
    try {
      if (mode === 'criar') await createAccount(email, password);
      await login(email, password);
      toast(mode === 'criar' ? 'Conta criada. Os dados agora são salvos online.' : 'Pronto! Os dados agora são salvos online.');
    } catch (ex) {
      setErr(String((ex as Error)?.message ?? ex));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} style={{ maxWidth: 420 }}>
      <div className="tabs" role="tablist" style={{ marginBottom: 10 }}>
        <button type="button" className={'tab' + (mode === 'entrar' ? ' active' : '')} onClick={() => setMode('entrar')}>Entrar</button>
        <button type="button" className={'tab' + (mode === 'criar' ? ' active' : '')} onClick={() => setMode('criar')}>Criar conta (primeira vez)</button>
      </div>
      <Field label="E-mail"><input className="input" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
      <Field label="Senha" hint={mode === 'criar' ? 'Pelo menos 8 caracteres. Guarde-a bem: ela será usada em todos os computadores.' : undefined}>
        <input className="input" type="password" autoComplete={mode === 'criar' ? 'new-password' : 'current-password'} value={password} onChange={(e) => setPassword(e.target.value)} />
      </Field>
      {mode === 'criar' && (
        <Field label="Repita a senha"><input className="input" type="password" autoComplete="new-password" value={password2} onChange={(e) => setPassword2(e.target.value)} /></Field>
      )}
      {err && <div className="note err">{err}</div>}
      <button className="btn primary big" type="submit" disabled={busy}>{busy ? 'Aguarde…' : mode === 'criar' ? 'Criar conta e salvar online' : 'Entrar'}</button>
    </form>
  );
}

/** Aba "Salvar online" em Configurações e backups. */
export function CloudSettings() {
  const s = useCloud();
  const isDemo = useStore((x) => x.data.isDemo);
  const out = async () => {
    if (await confirmDialog('Sair', 'Este navegador deixará de salvar online. Os dados continuam aqui e também continuam salvos online. Sair?', { danger: true, okLabel: 'Sair' }))
      logout();
  };
  const badge = {
    desconectado: <Badge>Só neste navegador</Badge>,
    entrar: <Badge kind="aviso">Entre novamente</Badge>,
    conectando: <Badge kind="info">Conectando…</Badge>,
    sincronizado: <Badge kind="ok">Salvo online</Badge>,
    enviando: <Badge kind="info">Salvando…</Badge>,
    conflito: <Badge kind="aviso">Escolha a versão</Badge>,
    erro: <Badge kind="erro">Erro</Badge>,
  }[s.status];
  const loggedIn = s.linked && s.status !== 'entrar';
  return (
    <div className="grid2">
      <Card title={<>Salvar online {badge}</>}>
        <p>Entre com <b>e-mail e senha</b> para que cada alteração seja <b>salva automaticamente online</b>. Em qualquer computador ou navegador,
          basta entrar com o <b>mesmo e-mail e senha</b> para continuar de onde parou.</p>
        {s.error && <div className="note err">{s.error}</div>}
        {isDemo ? (
          <div className="note warn">Você está usando os dados FICTÍCIOS de demonstração. Volte aos dados reais (aba “Outras opções”) para salvar online.</div>
        ) : loggedIn ? (
          <>
            <p>Conta: <b>{s.email}</b></p>
            <p>Última vez salvo online: <b>{fmt(s.lastSyncAt)}</b>{s.dirty && <> · <span className="warn-text">há alterações ainda não enviadas</span></>}</p>
            <button className="btn danger" onClick={out}>Sair desta conta neste navegador</button>
          </>
        ) : (
          <LoginForm />
        )}
      </Card>
      <Card title="Como funciona">
        <ul className="small">
          <li>Use <b>uma única conta para a escola</b> (por exemplo, o e-mail da secretaria) e a mesma senha em todos os computadores.</li>
          <li>Depois de entrar, o navegador lembra a conta: não é preciso digitar a senha toda vez.</li>
          <li>Se dois computadores alterarem os dados ao mesmo tempo, o sistema não grava um por cima do outro: ele pergunta qual versão manter.</li>
          <li>Sem internet, as alterações ficam guardadas neste navegador e são enviadas quando a conexão voltar.</li>
          <li>Somente quem tem o e-mail e a senha acessa os dados. O sistema não guarda dados de estudantes.</li>
          <li>Esqueceu a senha? Peça ao responsável pelo sistema para redefini-la.</li>
          <li>O backup em arquivo (aba “Backup e armazenamento”) continua disponível como reserva.</li>
        </ul>
      </Card>
    </div>
  );
}
