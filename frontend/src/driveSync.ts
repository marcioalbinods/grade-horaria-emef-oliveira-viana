// Sincronização dos dados com o Google Drive.
//
// Regras:
// * cada alteração é salva no navegador (IndexedDB) e, em seguida, enviada ao Drive;
// * antes de enviar, confere se o arquivo do Drive mudou desde a última sincronização
//   deste computador (campo "version" do Drive). Se mudou, NÃO sobrescreve: pergunta;
// * ao conectar (ou voltar para a janela), baixa a versão do Drive se ela for mais nova
//   e não houver alterações locais pendentes.
import { create } from 'zustand';
import {
  accountEmail, clearToken, createFile, download, DriveAuthError, findFile, getClientId, getMeta,
  hasValidToken, signIn, updateFile, type DriveMeta,
} from './logic/drive';
import { kvGet, kvSet, normalizeData } from './logic/db';
import { onAfterSave, useStore } from './store';
import type { AppData } from './types';

const STATE_KEY = 'drive_state';

export type DriveStatus =
  | 'nao_configurado' // falta o ID do cliente do Google
  | 'desconectado' // nunca conectado neste navegador
  | 'reconectar' // vinculado, mas sem login nesta sessão
  | 'conectando'
  | 'sincronizado'
  | 'enviando'
  | 'conflito'
  | 'erro';

interface Persisted {
  fileId: string | null;
  version: string | null;
  dirty: boolean;
  email: string | null;
  lastSyncAt: string | null;
}

export interface Summary {
  updatedAt: string;
  classes: number;
  teachers: number;
  schedules: number;
  school: string;
}

interface DriveState extends Persisted {
  linked: boolean;
  status: DriveStatus;
  error: string | null;
  conflict: { meta: DriveMeta; remote: AppData; remoteSummary: Summary; localSummary: Summary } | null;
}

export const useDrive = create<DriveState>(() => ({
  linked: false, fileId: null, version: null, dirty: false, email: null, lastSyncAt: null,
  status: 'desconectado', error: null, conflict: null,
}));

export function summarize(d: AppData): Summary {
  return { updatedAt: d.updatedAt, classes: d.classes.length, teachers: d.teachers.length, schedules: d.schedules.length, school: d.school.name };
}

async function persist(p: Partial<Persisted>) {
  useDrive.setState(p);
  const s = useDrive.getState();
  if (!s.linked) return;
  await kvSet(STATE_KEY, { fileId: s.fileId, version: s.version, dirty: s.dirty, email: s.email, lastSyncAt: s.lastSyncAt });
}

/** updatedAt de dados vindos do Drive: o salvamento local desses dados não deve reenviá-los. */
let suppressUpdatedAt: string | null = null;
let uploadTimer: ReturnType<typeof setTimeout> | null = null;
let busy = false;

function fail(e: unknown) {
  if (e instanceof DriveAuthError) useDrive.setState({ status: 'reconectar', error: null });
  else useDrive.setState({ status: 'erro', error: String((e as Error)?.message ?? e) });
}

function applyRemote(raw: unknown, meta: DriveMeta) {
  const d = normalizeData(raw);
  suppressUpdatedAt = d.updatedAt;
  useStore.getState().replaceData(d);
  return persist({ fileId: meta.id, version: meta.version, dirty: false, lastSyncAt: new Date().toISOString() });
}

async function upload(force = false) {
  if (busy) return scheduleUpload();
  const s = useDrive.getState();
  if (!s.linked || s.status === 'conflito' || useStore.getState().data.isDemo) return;
  if (!hasValidToken()) {
    useDrive.setState({ status: 'reconectar' });
    return;
  }
  busy = true;
  const data = useStore.getState().data;
  try {
    useDrive.setState({ status: 'enviando', error: null });
    let meta = s.fileId ? await getMeta(s.fileId) : null;
    if (!meta) {
      meta = await createFile(data);
    } else if (!force && meta.version !== s.version) {
      // o arquivo foi alterado em outro computador depois da última sincronização daqui
      const remote = normalizeData(await download(meta.id));
      useDrive.setState({ status: 'conflito', conflict: { meta, remote, remoteSummary: summarize(remote), localSummary: summarize(data) } });
      return;
    } else {
      meta = await updateFile(meta.id, data);
    }
    const changedMeanwhile = useStore.getState().data.updatedAt !== data.updatedAt;
    await persist({ fileId: meta.id, version: meta.version, dirty: changedMeanwhile, lastSyncAt: new Date().toISOString() });
    useDrive.setState({ status: 'sincronizado' });
    if (changedMeanwhile) scheduleUpload();
  } catch (e) {
    fail(e);
  } finally {
    busy = false;
  }
}

function scheduleUpload(ms = 1500) {
  if (uploadTimer) clearTimeout(uploadTimer);
  uploadTimer = setTimeout(() => {
    uploadTimer = null;
    upload();
  }, ms);
}

/** Chamado após cada salvamento no navegador. */
function onLocalSaved(d: AppData) {
  const s = useDrive.getState();
  if (!s.linked) return;
  if (d.isDemo) return; // dados fictícios de demonstração nunca vão para o Drive
  if (suppressUpdatedAt && d.updatedAt === suppressUpdatedAt) {
    suppressUpdatedAt = null;
    return;
  }
  if (!s.dirty) persist({ dirty: true });
  if (s.status === 'conflito') return;
  if (hasValidToken()) scheduleUpload();
  else useDrive.setState({ status: 'reconectar' });
}

/** Compara com o Drive e decide: nada a fazer, enviar, baixar ou perguntar. */
async function reconcile() {
  const s = useDrive.getState();
  const local = useStore.getState().data;
  let meta = s.fileId ? await getMeta(s.fileId) : null;
  if (!meta) meta = await findFile();
  if (!meta) {
    // primeira vez nesta conta: cria o arquivo com os dados deste computador
    const created = await createFile(local);
    await persist({ fileId: created.id, version: created.version, dirty: false, lastSyncAt: new Date().toISOString() });
    useDrive.setState({ status: 'sincronizado' });
    return;
  }
  if (meta.id === s.fileId && meta.version === s.version) {
    if (s.dirty) await upload();
    else useDrive.setState({ status: 'sincronizado' });
    return;
  }
  const remote = normalizeData(await download(meta.id));
  if (meta.id === s.fileId && !s.dirty) {
    await applyRemote(remote, meta);
    useDrive.setState({ status: 'sincronizado' });
    useStore.getState().toast('Dados atualizados com a versão mais recente do Google Drive.');
    return;
  }
  if (remote.updatedAt === local.updatedAt) {
    // mesmo conteúdo (ex.: primeira conexão de um computador já igual ao Drive)
    await persist({ fileId: meta.id, version: meta.version, dirty: false, lastSyncAt: new Date().toISOString() });
    useDrive.setState({ status: 'sincronizado' });
    return;
  }
  useDrive.setState({ status: 'conflito', conflict: { meta, remote, remoteSummary: summarize(remote), localSummary: summarize(local) } });
}

export async function connect() {
  const s = useDrive.getState();
  if (useStore.getState().data.isDemo) {
    useDrive.setState({ error: 'Você está usando os dados FICTÍCIOS de demonstração. Volte aos dados reais (Configurações → Outras opções) antes de conectar ao Google Drive.' });
    return;
  }
  useDrive.setState({ status: 'conectando', error: null });
  try {
    await signIn(s.email ?? undefined);
    const email = await accountEmail();
    if (s.linked && s.email && email && email !== s.email) {
      // outra conta: começa um vínculo novo (o arquivo da conta anterior não é acessível)
      await persist({ fileId: null, version: null });
    }
    useDrive.setState({ linked: true });
    await persist({ email: email ?? s.email });
    await reconcile();
  } catch (e) {
    if (!useDrive.getState().linked) useDrive.setState({ status: 'desconectado', error: String((e as Error)?.message ?? e) });
    else fail(e);
  }
}

export async function resolveConflict(choice: 'drive' | 'local') {
  const c = useDrive.getState().conflict;
  if (!c) return;
  useDrive.setState({ conflict: null, status: 'enviando' });
  try {
    if (choice === 'drive') {
      await applyRemote(c.remote, c.meta);
      useDrive.setState({ status: 'sincronizado' });
      useStore.getState().toast('Dados do Google Drive carregados neste computador.');
    } else {
      await persist({ fileId: c.meta.id, version: c.meta.version, dirty: true });
      await upload(true);
      useStore.getState().toast('Dados deste computador enviados ao Google Drive.');
    }
  } catch (e) {
    fail(e);
  }
}

export async function disconnect() {
  clearToken();
  if (uploadTimer) clearTimeout(uploadTimer);
  await kvSet(STATE_KEY, null);
  useDrive.setState({
    linked: false, fileId: null, version: null, dirty: false, email: null, lastSyncAt: null, conflict: null,
    status: getClientId() ? 'desconectado' : 'nao_configurado', error: null,
  });
}

/** Ao voltar para a janela, busca alterações feitas em outro computador. */
async function onFocus() {
  const s = useDrive.getState();
  if (!s.linked || !hasValidToken() || busy || s.dirty || s.status !== 'sincronizado' || useStore.getState().data.isDemo) return;
  try {
    busy = true;
    await reconcile();
  } catch (e) {
    fail(e);
  } finally {
    busy = false;
  }
}

export async function initDrive() {
  onAfterSave(onLocalSaved);
  let saved: Persisted | null = null;
  try {
    saved = await kvGet<Persisted>(STATE_KEY);
  } catch {
    /* sem armazenamento */
  }
  const configured = !!getClientId();
  if (saved) useDrive.setState({ ...saved, linked: true, status: configured ? 'reconectar' : 'nao_configurado' });
  else useDrive.setState({ status: configured ? 'desconectado' : 'nao_configurado' });
  window.addEventListener('focus', onFocus);
  window.addEventListener('beforeunload', (e) => {
    const s = useDrive.getState();
    if (s.linked && s.dirty && hasValidToken()) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
}

export function refreshConfigured() {
  const s = useDrive.getState();
  if (s.status === 'nao_configurado' && getClientId()) useDrive.setState({ status: s.linked ? 'reconectar' : 'desconectado' });
  if (!getClientId() && !s.linked) useDrive.setState({ status: 'nao_configurado' });
}
