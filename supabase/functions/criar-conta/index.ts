// Cria uma conta (e-mail + senha) já confirmada para o Sistema de Grade Horária.
// Pública de propósito (é o cadastro), com validação e limite de contas.
// Publicada com verify_jwt = false.
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';

const MAX_CONTAS = 30;
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const resp = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return resp(405, { error: 'Método não permitido.' });
  let email = '', password = '';
  try {
    const b = await req.json();
    email = String(b.email ?? '').trim().toLowerCase();
    password = String(b.password ?? '');
  } catch {
    return resp(400, { error: 'Requisição inválida.' });
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) return resp(400, { error: 'E-mail inválido.' });
  if (password.length < 8 || password.length > 72) return resp(400, { error: 'A senha deve ter entre 8 e 72 caracteres.' });

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: list, error: le } = await admin.auth.admin.listUsers({ page: 1, perPage: MAX_CONTAS + 1 });
  if (le) return resp(500, { error: 'Não foi possível criar a conta agora. Tente novamente.' });
  if (list.users.some((u) => (u.email ?? '').toLowerCase() === email)) return resp(409, { error: 'Já existe uma conta com este e-mail. Use “Entrar”.' });
  if (list.users.length >= MAX_CONTAS) return resp(403, { error: 'Limite de contas atingido. Use uma conta já existente.' });

  const { error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) {
    const dup = /already|registered|exists/i.test(error.message);
    return resp(dup ? 409 : 400, { error: dup ? 'Já existe uma conta com este e-mail. Use “Entrar”.' : 'Não foi possível criar a conta: ' + error.message });
  }
  return resp(200, { ok: true });
});
