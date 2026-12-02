import { useState } from 'react';
import { DRIVE_FILE_NAME, getClientId, setClientId, validClientId } from '../logic/drive';
import { connect, disconnect, refreshConfigured, resolveConflict, useDrive, type Summary } from '../driveSync';
import { useStore } from '../store';
import { Badge, Card, confirmDialog, Field, Modal } from './ui';

const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '—');
const hm = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '');

/** Linha de estado do Google Drive no rodapé do menu. */
export function DriveSidebarStatus() {
  const s = useDrive();
  const go = useStore((x) => x.go);
  const link = (text: string) => <button className="drive-link" onClick={() => go('configuracoes', 'drive')}>{text}</button>;
  switch (s.status) {
    case 'nao_configurado':
    case 'desconectado':
      return <div className="drive-status off">☁ Google Drive: não conectado · {link('conectar')}</div>;
    case 'reconectar':
      return (
        <div className="drive-status warn">
          ☁ Drive desconectado{s.dirty ? ' — há alterações ainda não enviadas' : ''} ·{' '}
          <button className="drive-link" onClick={() => connect()}>Reconectar</button>
        </div>
      );
    case 'conectando':
      return <div className="drive-status">☁ Conectando ao Google Drive…</div>;
    case 'enviando':
      return <div className="drive-status">☁ Enviando ao Google Drive…</div>;
    case 'sincronizado':
      return <div className="drive-status ok">☁ Salvo no Google Drive{s.lastSyncAt ? ` às ${hm(s.lastSyncAt)}` : ''}{s.email ? <><br /><span className="drive-email">{s.email}</span></> : null}</div>;
    case 'conflito':
      return <div className="drive-status warn">☁ Drive: escolha qual versão manter</div>;
    case 'erro':
      return <div className="drive-status err">☁ Drive: erro ao salvar · {link('detalhes')}</div>;
  }
}

/** Aviso no topo quando o computador está vinculado ao Drive mas ainda não conectou nesta sessão. */
export function DriveBanner() {
  const s = useDrive();
  if (!s.linked || s.status !== 'reconectar') return null;
  return (
    <div className="demo-banner drive-banner no-print">
      ☁ Este computador salva os dados no Google Drive ({s.email ?? 'conta Google'}). <b>Conecte-se</b> para carregar a versão mais recente
      {s.dirty ? ' e enviar as alterações feitas aqui' : ''} antes de continuar.{' '}
      <button className="btn small primary" onClick={() => connect()}>Conectar ao Google Drive</button>
    </div>
  );
}

function SummaryBox({ title, s, when }: { title: string; s: Summary; when: string }) {
  return (
    <div className="card" style={{ margin: 0 }}>
      <h3 style={{ marginBottom: 6 }}>{title}</h3>
      <p className="small">Última alteração: <b>{when}</b></p>
      <p className="small">{s.classes} turmas · {s.teachers} professores · {s.schedules} grade(s)</p>
    </div>
  );
}

/** Janela exibida quando o Drive e este computador têm versões diferentes. */
export function DriveConflictModal() {
  const c = useDrive((s) => s.conflict);
  if (!c) return null;
  const choose = async (choice: 'drive' | 'local') => {
    const msg = choice === 'drive'
      ? 'Os dados deste computador serão substituídos pelos do Google Drive. Continuar?'
      : 'O arquivo do Google Drive será substituído pelos dados deste computador. Continuar?';
    if (await confirmDialog('Confirmar', msg, { danger: true })) resolveConflict(choice);
  };
  return (
    <Modal wide title="Existem duas versões diferentes dos dados" onClose={() => { /* precisa escolher */ }}
      footer={<>
        <button className="btn" onClick={() => choose('local')}>Manter os dados deste computador</button>
        <button className="btn primary" onClick={() => choose('drive')}>Usar os dados do Google Drive</button>
      </>}>
      <p>Os dados do Google Drive foram alterados (provavelmente em outro computador) e este computador também tem dados diferentes. Para não perder nada sem querer, escolha qual versão manter.</p>
      <div className="grid2" style={{ margin: '12px 0' }}>
        <SummaryBox title="☁ No Google Drive" s={c.remoteSummary} when={fmt(c.remoteSummary.updatedAt)} />
        <SummaryBox title="💻 Neste computador" s={c.localSummary} when={fmt(c.localSummary.updatedAt)} />
      </div>
      <p className="muted small">Na dúvida, escolha a versão com a alteração mais recente. Antes de escolher, você pode baixar um backup destes dados em Configurações e backups → Backup.</p>
    </Modal>
  );
}

/** Aba "Google Drive" em Configurações e backups. */
export function DriveSettings() {
  const s = useDrive();
  const toast = useStore((x) => x.toast);
  const [cid, setCid] = useState(getClientId());
  const configured = !!getClientId();
  const saveCid = () => {
    if (cid.trim() && !validClientId(cid)) {
      toast('O ID do cliente deve terminar em ".apps.googleusercontent.com".', 'erro');
      return;
    }
    setClientId(cid);
    refreshConfigured();
    toast(cid.trim() ? 'ID do cliente do Google salvo neste navegador.' : 'ID do cliente removido.');
  };
  const disc = async () => {
    if (await confirmDialog('Desconectar do Google Drive', 'Este computador deixará de salvar no Google Drive. Os dados continuam neste navegador e o arquivo continua no Drive. Desconectar?', { danger: true, okLabel: 'Desconectar' }))
      disconnect();
  };
  const statusBadge = {
    nao_configurado: <Badge kind="aviso">Não configurado</Badge>,
    desconectado: <Badge>Não conectado</Badge>,
    reconectar: <Badge kind="aviso">Conecte-se para sincronizar</Badge>,
    conectando: <Badge kind="info">Conectando…</Badge>,
    sincronizado: <Badge kind="ok">Sincronizado</Badge>,
    enviando: <Badge kind="info">Enviando…</Badge>,
    conflito: <Badge kind="aviso">Escolha a versão</Badge>,
    erro: <Badge kind="erro">Erro</Badge>,
  }[s.status];
  return (
    <div className="grid2">
      <Card title={<>Salvar no Google Drive {statusBadge}</>}>
        <p>Com o Google Drive conectado, <b>cada alteração é salva automaticamente na nuvem</b>, no arquivo <b>{DRIVE_FILE_NAME}</b> do Drive da conta escolhida.
          Em qualquer computador ou navegador, basta conectar com a <b>mesma conta</b> para trabalhar com os mesmos dados.</p>
        {s.error && <div className="note err">{s.error}</div>}
        {s.linked ? (
          <>
            <p>Conta: <b>{s.email ?? '—'}</b></p>
            <p>Última sincronização: <b>{fmt(s.lastSyncAt)}</b>{s.dirty && <> · <span className="warn-text">há alterações ainda não enviadas</span></>}</p>
            <div className="row">
              {(s.status === 'reconectar' || s.status === 'erro') && <button className="btn primary" onClick={() => connect()}>Reconectar</button>}
              <button className="btn danger" onClick={disc}>Desconectar este computador</button>
            </div>
          </>
        ) : (
          <button className="btn primary big" disabled={!configured || s.status === 'conectando'} onClick={() => connect()}>☁ Conectar ao Google Drive</button>
        )}
        {!configured && <div className="note warn" style={{ marginTop: 12 }}>O acesso ao Google ainda não foi configurado para este sistema. Veja ao lado.</div>}
        <ul className="small muted" style={{ marginTop: 12 }}>
          <li>O sistema só tem acesso aos arquivos que ele mesmo cria no Drive; não vê nenhum outro arquivo da conta.</li>
          <li>Use sempre a mesma conta Google em todos os computadores (de preferência, uma conta da escola).</li>
          <li>Se dois computadores alterarem os dados ao mesmo tempo, o sistema não grava um por cima do outro: ele pergunta qual versão manter.</li>
          <li>O Drive guarda versões anteriores do arquivo por 30 dias (no Drive: clique com o botão direito no arquivo → Gerenciar versões).</li>
          <li>O backup em arquivo (aba “Backup e armazenamento”) continua disponível como reserva.</li>
        </ul>
      </Card>
      <Card title="Configuração do acesso ao Google (feita uma única vez)">
        {configured && getClientId() === cid ? (
          <p className="ok-text">✓ Acesso ao Google configurado.</p>
        ) : (
          <p className="small">Para o site poder salvar no Drive, o Google exige um “ID do cliente”, criado gratuitamente no Google Cloud. Normalmente ele já vem configurado no sistema; use o campo abaixo apenas se for orientado a isso.</p>
        )}
        <details>
          <summary>Alterar o ID do cliente</summary>
          <Field label="ID do cliente OAuth do Google" hint="Termina em .apps.googleusercontent.com. Fica salvo apenas neste navegador.">
            <input className="input" value={cid} onChange={(e) => setCid(e.target.value)} placeholder="123456789-abc.apps.googleusercontent.com" />
          </Field>
          <button className="btn small" onClick={saveCid}>Salvar</button>
        </details>
      </Card>
    </div>
  );
}
