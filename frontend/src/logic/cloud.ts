// Armazenamento online (Supabase): login com e-mail e senha + leitura/gravação dos dados.
// A chave abaixo é pública (feita para ficar no navegador); a proteção dos dados é feita
// no banco: cada conta só lê e grava os próprios dados (regras de segurança por linha).
import { createClient } from '@supabase/supabase-js';

export const SUPABASE_URL = 'https://aspdjgxizzsxbfpuuccu.supabase.co';
export const SUPABASE_KEY = 'sb_publishable_K7wOIZM97lChiyTrXB3ocQ_LGgoNFO-';

export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, storageKey: 'grade-horaria-login' },
});

export class CloudAuthError extends Error {}

function netError(e: unknown): Error {
  const m = String((e as Error)?.message ?? e);
  if (/fetch|network|Failed to fetch|NetworkError|load failed/i.test(m))
    return new Error('Sem conexão com a internet: não foi possível salvar online. As alterações continuam neste navegador e serão enviadas quando a conexão voltar.');
  if (/JWT|token|session|not authenticated|não autenticado|401/i.test(m)) return new CloudAuthError('Sua sessão expirou. Entre novamente com e-mail e senha.');
  return new Error('Erro ao salvar online: ' + m);
}

export async function currentEmail(): Promise<string | null> {
  const { data } = await supabase.auth.getSession();
  return data.session?.user.email ?? null;
}

export async function signIn(email: string, password: string): Promise<string> {
  let res;
  try {
    res = await supabase.auth.signInWithPassword({ email: email.trim().toLowerCase(), password });
  } catch (e) {
    throw netError(e);
  }
  if (res.error) {
    if (/invalid login credentials/i.test(res.error.message)) throw new Error('E-mail ou senha incorretos.');
    throw netError(res.error);
  }
  return res.data.user?.email ?? email;
}

export async function createAccount(email: string, password: string): Promise<void> {
  let r: Response;
  try {
    r = await fetch(`${SUPABASE_URL}/functions/v1/criar-conta`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY },
      body: JSON.stringify({ email: email.trim().toLowerCase(), password }),
    });
  } catch (e) {
    throw netError(e);
  }
  let body: { error?: string } = {};
  try {
    body = await r.json();
  } catch {
    /* ignore */
  }
  if (!r.ok) throw new Error(body.error ?? `Não foi possível criar a conta (${r.status}).`);
}

export async function signOut() {
  try {
    await supabase.auth.signOut();
  } catch {
    /* mesmo sem internet, a sessão local é encerrada */
  }
}

export interface Remote {
  data: unknown;
  version: number;
}

async function ensureSession() {
  const { data } = await supabase.auth.getSession();
  if (!data.session) throw new CloudAuthError('Sua sessão expirou. Entre novamente com e-mail e senha.');
}

/** Dados salvos online desta conta (ou null se ainda não houver). */
export async function fetchRemote(): Promise<Remote | null> {
  await ensureSession();
  let res;
  try {
    res = await supabase.from('app_state').select('data,version');
  } catch (e) {
    throw netError(e);
  }
  if (res.error) throw netError(res.error);
  const row = (res.data ?? [])[0] as { data: unknown; version: number | string } | undefined;
  return row ? { data: row.data, version: Number(row.version) } : null;
}

/** Grava se a versão online for `expected` (null = primeira gravação). Retorna a nova versão ou null (conflito). */
export async function saveRemote(content: unknown, expected: number | null): Promise<number | null> {
  await ensureSession();
  let res;
  try {
    res = await supabase.rpc('save_state', { p_data: content, p_expected: expected });
  } catch (e) {
    throw netError(e);
  }
  if (res.error) throw netError(res.error);
  return res.data == null ? null : Number(res.data);
}
