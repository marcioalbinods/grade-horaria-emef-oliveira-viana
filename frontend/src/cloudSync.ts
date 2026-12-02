// Sincronização dos dados com o armazenamento online (Supabase).
//
// Regras:
// * cada alteração é salva no navegador e, segundos depois, enviada online;
// * o banco só aceita a gravação se ela partir da versão mais recente: se outro
//   computador gravou antes, NADA é sobrescrito: o sistema pergunta qual versão manter;
// * ao entrar (ou voltar para a janela), carrega a versão online se ela for mais nova
//   e não houver alterações locais pendentes.
import { create } from 'zustand';
import { CloudAuthError, currentEmail, fetchRemote, saveRemote, signIn, signOut, supabase } from './logic/cloud';
import { kvGet, kvSet, normalizeData } from './logic/db';
import { onAfterSave, useStore } from './store';
import type { AppData } from './types';

const STATE_KEY = 'cloud_state';

export type CloudStatus =
  | 'desconectado' // não entrou com e-mail e senha neste navegador
  | 'entrar' // já usou online, mas a sessão terminou: precisa entrar de novo
  | 'conectando'
  | 'sincronizado'
  | 'enviando'
  | 'conflito'
  | 'erro';

interface Persisted {
  version: number | null;
  dirty: boolean;
  email: string | null;
  lastSyncAt: string | null;
}

export interface Summary {
  updatedAt: string;
  classes: number;
  teachers: number;
  schedules: number;
}

interface CloudState extends Persisted {
  linked: boolean;
  status: CloudStatus;
  error: string | null;
  conflict: { remoteVersion: number; remote: AppData; remoteSummary: Summary; localSummary: Summary } | null;
}

export const useCloud = create<CloudState>(() => ({
  linked: false, version: null, dirty: false, email: null, lastSyncAt: null,
  status: 'desconectado', error: null, conflict: null,
}));

export function summarize(d: AppData): Summary {
  return { updatedAt: d.updatedAt, classes: d.classes.length, teachers: d.teachers.length, schedules: d.schedules.length };
}

async function persist(p: Partial<Persisted>) {
  if (p.version === undefined) {
    // não regredir a versão: outra aba deste navegador pode ter enviado uma mais nova
    try {
      const saved = await kvGet<Persisted>(STATE_KEY);
      const cur = useCloud.getState().version;
      if (saved && saved.version != null && (cur == null || saved.version > cur)) {
        p = { ...p, version: saved.version, lastSyncAt: p.lastSyncAt ?? saved.lastSyncAt };
      }
    } catch {
      /* sem armazenamento */
    }
  }
  useCloud.setState(p);
  const s = useCloud.getState();
  if (!s.linked) return;
  await kvSet(STATE_KEY, { version: s.version, dirty: s.dirty, email: s.email, lastSyncAt: s.lastSyncAt });
}

/** updatedAt de dados vindos da nuvem: salvá-los no navegador não deve reenviá-los. */
let suppressUpdatedAt: string | null = null;
let uploadTimer: ReturnType<typeof setTimeout> | null = null;
let busy = false;

function fail(e: unknown) {
  if (e instanceof CloudAuthError) useCloud.setState({ status: 'entrar', error: null });
  else useCloud.setState({ status: 'erro', error: String((e as Error)?.message ?? e) });
}

function applyRemote(remote: AppData, version: number) {
  suppressUpdatedAt = remote.updatedAt;
  useStore.getState().replaceData(remote);
  return persist({ version, dirty: false, lastSyncAt: new Date().toISOString() });
}

async function openConflict() {
  const r = await fetchRemote();
  if (!r) return upload(); // o registro online sumiu: grava de novo
  const remote = normalizeData(r.data);
  const local = useStore.getState().data;
  useCloud.setState({ status: 'conflito', conflict: { remoteVersion: r.version, remote, remoteSummary: summarize(remote), localSummary: summarize(local) } });
}

/** Outra aba deste navegador pode ter enviado uma versão mais nova: usa a mais recente conhecida. */
async function refreshFromOtherTabs() {
  try {
    const saved = await kvGet<Persisted>(STATE_KEY);
    const cur = useCloud.getState();
    if (saved && saved.version != null && (cur.version == null || saved.version > cur.version))
      useCloud.setState({ version: saved.version, lastSyncAt: saved.lastSyncAt });
  } catch {
    /* sem armazenamento */
  }
}

async function upload(expectedOverride?: number) {
  if (busy) return scheduleUpload();
  if (expectedOverride == null) await refreshFromOtherTabs();
  const s = useCloud.getState();
  if (!s.linked || s.status === 'conflito' || s.status === 'entrar' || useStore.getState().data.isDemo) return;
  busy = true;
  const data = useStore.getState().data;
  try {
    useCloud.setState({ status: 'enviando', error: null });
    const v = await saveRemote(data, expectedOverride ?? s.version);
    if (v == null) {
      await openConflict(); // outro computador gravou antes: não sobrescreve
      return;
    }
    const changedMeanwhile = useStore.getState().data.updatedAt !== data.updatedAt;
    await persist({ version: v, dirty: changedMeanwhile, lastSyncAt: new Date().toISOString() });
    useCloud.setState({ status: 'sincronizado' });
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
  const s = useCloud.getState();
  if (!s.linked || d.isDemo) return; // dados fictícios de demonstração nunca vão para a nuvem
  if (suppressUpdatedAt && d.updatedAt === suppressUpdatedAt) {
    suppressUpdatedAt = null;
    return;
  }
  if (!s.dirty) persist({ dirty: true });
  if (s.status === 'conflito' || s.status === 'entrar') return;
  scheduleUpload();
}

/** Compara com a nuvem e decide: nada a fazer, enviar, baixar ou perguntar. */
async function reconcile() {
  await refreshFromOtherTabs();
  const s = useCloud.getState();
  const local = useStore.getState().data;
  const r = await fetchRemote();
  if (!r) {
    // primeira vez nesta conta: grava os dados deste navegador
    const v = await saveRemote(local, null);
    if (v == null) return reconcile();
    await persist({ version: v, dirty: false, lastSyncAt: new Date().toISOString() });
    useCloud.setState({ status: 'sincronizado' });
    return;
  }
  if (r.version === s.version) {
    if (s.dirty) {
      useCloud.setState({ status: 'sincronizado' });
      await upload();
    } else useCloud.setState({ status: 'sincronizado' });
    return;
  }
  const remote = normalizeData(r.data);
  if ((s.version != null && !s.dirty) || local.pristine) {
    // sem alterações locais pendentes (ou navegador ainda sem nenhuma edição): usa a versão online
    await applyRemote(remote, r.version);
    useCloud.setState({ status: 'sincronizado' });
    useStore.getState().toast('Dados carregados da versão salva online.');
    return;
  }
  if (remote.updatedAt === local.updatedAt) {
    await persist({ version: r.version, dirty: false, lastSyncAt: new Date().toISOString() });
    useCloud.setState({ status: 'sincronizado' });
    return;
  }
  useCloud.setState({ status: 'conflito', conflict: { remoteVersion: r.version, remote, remoteSummary: summarize(remote), localSummary: summarize(local) } });
}

async function startSession(email: string) {
  const s = useCloud.getState();
  if (s.linked && s.email && s.email !== email) {
    // outra conta neste navegador: começa um vínculo novo
    await persist({ version: null, dirty: true });
  }
  useCloud.setState({ linked: true, status: 'conectando', error: null });
  await persist({ email });
  try {
    busy = true;
    await reconcile();
  } catch (e) {
    fail(e);
  } finally {
    busy = false;
  }
}

export async function login(email: string, password: string) {
  if (useStore.getState().data.isDemo)
    throw new Error('Você está usando os dados FICTÍCIOS de demonstração. Volte aos dados reais (Configurações → Outras opções) antes de entrar.');
  const e = await signIn(email, password);
  await startSession(e);
}

export async function resolveConflict(choice: 'online' | 'local') {
  const c = useCloud.getState().conflict;
  if (!c) return;
  useCloud.setState({ conflict: null, status: 'enviando' });
  try {
    if (choice === 'online') {
      await applyRemote(c.remote, c.remoteVersion);
      useCloud.setState({ status: 'sincronizado' });
      useStore.getState().toast('Dados salvos online carregados neste navegador.');
    } else {
      await persist({ dirty: true });
      useCloud.setState({ status: 'sincronizado' });
      await upload(c.remoteVersion);
      useStore.getState().toast('Dados deste navegador salvos online.');
    }
  } catch (e) {
    fail(e);
  }
}

export async function logout() {
  if (uploadTimer) clearTimeout(uploadTimer);
  await signOut();
  await kvSet(STATE_KEY, null);
  useCloud.setState({ linked: false, version: null, dirty: false, email: null, lastSyncAt: null, conflict: null, status: 'desconectado', error: null });
}

/** Ao voltar para a janela, busca alterações feitas em outro computador. */
async function onFocus() {
  const s = useCloud.getState();
  if (!s.linked || busy || s.dirty || s.status !== 'sincronizado' || useStore.getState().data.isDemo) return;
  try {
    busy = true;
    await reconcile();
  } catch (e) {
    fail(e);
  } finally {
    busy = false;
  }
}

export async function initCloud() {
  onAfterSave(onLocalSaved);
  let saved: Persisted | null = null;
  try {
    saved = await kvGet<Persisted>(STATE_KEY);
  } catch {
    /* sem armazenamento */
  }
  if (saved) useCloud.setState({ ...saved, linked: true, status: 'entrar' });
  window.addEventListener('focus', onFocus);
  window.addEventListener('beforeunload', (e) => {
    const s = useCloud.getState();
    if (s.linked && s.dirty && (s.status === 'enviando' || uploadTimer)) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
  supabase.auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_OUT' && useCloud.getState().linked) useCloud.setState({ status: 'entrar' });
  });
  // sessão guardada neste navegador: entra sozinho
  const email = await currentEmail().catch(() => null);
  if (email && !useStore.getState().data.isDemo) await startSession(email);
}
