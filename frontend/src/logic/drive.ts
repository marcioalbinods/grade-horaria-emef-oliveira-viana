// Integração com o Google Drive (login com Google + leitura/gravação de um arquivo JSON).
// Usa o escopo "drive.file": o sistema só enxerga os arquivos que ele mesmo criou.

/** ID do cliente OAuth do Google (configurado no Google Cloud pela escola). */
export const DEFAULT_CLIENT_ID = '';
const CLIENT_ID_KEY = 'grade-drive-client-id';
export const DRIVE_FILE_NAME = 'grade-horaria-emef.json';
const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';

export function getClientId(): string {
  try {
    return localStorage.getItem(CLIENT_ID_KEY) || DEFAULT_CLIENT_ID;
  } catch {
    return DEFAULT_CLIENT_ID;
  }
}
export function setClientId(v: string) {
  try {
    if (v.trim()) localStorage.setItem(CLIENT_ID_KEY, v.trim());
    else localStorage.removeItem(CLIENT_ID_KEY);
  } catch {
    /* armazenamento indisponível */
  }
}
export function validClientId(v: string) {
  return /^[\w-]+\.apps\.googleusercontent\.com$/.test(v.trim());
}

// ------------------------------------------------------------ login (GIS)
interface TokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}
interface GoogleOAuth {
  accounts: {
    oauth2: {
      initTokenClient(cfg: {
        client_id: string;
        scope: string;
        callback: (r: TokenResponse) => void;
        error_callback?: (e: { type?: string; message?: string }) => void;
      }): { requestAccessToken(o?: { prompt?: string; hint?: string }): void };
      revoke?(token: string, done?: () => void): void;
    };
  };
}
declare global {
  interface Window {
    google?: GoogleOAuth;
  }
}

let gisPromise: Promise<void> | null = null;
function loadGis(): Promise<void> {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  if (gisPromise) return gisPromise;
  gisPromise = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => {
      gisPromise = null;
      reject(new Error('Não foi possível carregar o login do Google. Verifique a conexão com a internet.'));
    };
    document.head.appendChild(s);
  });
  return gisPromise;
}

let token: { value: string; expiresAt: number } | null = null;

export function hasValidToken() {
  return !!token && Date.now() < token.expiresAt - 60_000;
}
export function clearToken() {
  if (token && window.google?.accounts.oauth2.revoke) window.google.accounts.oauth2.revoke(token.value);
  token = null;
}

/** Abre a janela de login do Google (precisa ser chamada a partir de um clique). */
export async function signIn(hint?: string): Promise<void> {
  const clientId = getClientId();
  if (!clientId) throw new Error('O acesso ao Google Drive ainda não foi configurado (falta o ID do cliente do Google).');
  await loadGis();
  await new Promise<void>((resolve, reject) => {
    const client = window.google!.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: SCOPE,
      callback: (r) => {
        if (r.error || !r.access_token) {
          reject(new Error(r.error === 'access_denied' ? 'O acesso ao Google Drive não foi autorizado.' : `Falha no login do Google: ${r.error_description || r.error || 'sem resposta'}`));
          return;
        }
        token = { value: r.access_token, expiresAt: Date.now() + (r.expires_in ?? 3600) * 1000 };
        resolve();
      },
      error_callback: (e) =>
        reject(new Error(e?.type === 'popup_closed' ? 'A janela de login do Google foi fechada antes de concluir.' : e?.type === 'popup_failed_to_open' ? 'O navegador bloqueou a janela de login do Google. Permita pop-ups para este site.' : `Falha no login do Google (${e?.type ?? 'erro'}).`)),
    });
    client.requestAccessToken(hint ? { hint } : {});
  });
}

// ------------------------------------------------------------ API do Drive
export class DriveAuthError extends Error {}

async function call(url: string, init: RequestInit = {}): Promise<Response> {
  if (!hasValidToken()) throw new DriveAuthError('A conexão com o Google expirou. Clique em “Reconectar”.');
  let res: Response;
  try {
    res = await fetch(url, { ...init, headers: { ...(init.headers ?? {}), Authorization: `Bearer ${token!.value}` } });
  } catch {
    throw new Error('Sem conexão com a internet: não foi possível falar com o Google Drive.');
  }
  if (res.status === 401) {
    token = null;
    throw new DriveAuthError('A conexão com o Google expirou. Clique em “Reconectar”.');
  }
  if (!res.ok) {
    let msg = '';
    try {
      msg = (await res.json())?.error?.message ?? '';
    } catch {
      /* ignore */
    }
    throw new Error(`O Google Drive recusou a operação (${res.status}). ${msg}`);
  }
  return res;
}

export interface DriveMeta {
  id: string;
  version: string;
  modifiedTime: string;
}
const FIELDS = 'id,version,modifiedTime';

export async function accountEmail(): Promise<string | null> {
  try {
    const r = await call(`${API}/about?fields=user(emailAddress)`);
    return (await r.json())?.user?.emailAddress ?? null;
  } catch {
    return null;
  }
}

export async function findFile(): Promise<DriveMeta | null> {
  const q = encodeURIComponent(`name='${DRIVE_FILE_NAME}' and trashed=false`);
  const r = await call(`${API}/files?q=${q}&spaces=drive&orderBy=modifiedTime desc&fields=files(${FIELDS})`);
  const files = (await r.json())?.files ?? [];
  return files[0] ?? null;
}

export async function getMeta(id: string): Promise<DriveMeta | null> {
  try {
    const r = await call(`${API}/files/${id}?fields=${FIELDS},trashed`);
    const j = await r.json();
    return j.trashed ? null : j;
  } catch (e) {
    if (e instanceof DriveAuthError) throw e;
    if (String(e).includes('(404)')) return null;
    throw e;
  }
}

export async function download(id: string): Promise<unknown> {
  const r = await call(`${API}/files/${id}?alt=media`);
  return r.json();
}

export async function createFile(content: unknown): Promise<DriveMeta> {
  const boundary = 'grade' + Math.random().toString(36).slice(2);
  const body =
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
    JSON.stringify({ name: DRIVE_FILE_NAME, mimeType: 'application/json', description: 'Dados do Sistema de Grade Horária – EMEF Oliveira Viana' }) +
    `\r\n--${boundary}\r\nContent-Type: application/json\r\n\r\n` +
    JSON.stringify(content) +
    `\r\n--${boundary}--`;
  const r = await call(`${UPLOAD}/files?uploadType=multipart&fields=${FIELDS}`, {
    method: 'POST',
    headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
    body,
  });
  return r.json();
}

export async function updateFile(id: string, content: unknown): Promise<DriveMeta> {
  const r = await call(`${UPLOAD}/files/${id}?uploadType=media&fields=${FIELDS}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(content),
  });
  return r.json();
}
