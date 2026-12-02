// Teste de ponta a ponta do salvamento online, com o Supabase SIMULADO por este script
// (login, banco e função de criar conta). Simula dois computadores.
// Uso: com o servidor rodando, execute:  node e2e/nuvem.cjs [url]
const { chromium } = require('playwright');

const URL = process.argv[2] || 'http://127.0.0.1:8000/';
const SB = 'https://aspdjgxizzsxbfpuuccu.supabase.co';
const ok = (c, m) => { if (!c) throw new Error('FALHOU: ' + m); console.log('  ✓ ' + m); };

// ------------------------------------------------ Supabase simulado
const db = { users: new Map(), rows: new Map(), rpcCalls: 0 };
const userOf = (req) => {
  const m = /Bearer tok-(.+)$/.exec(req.headers().authorization || '');
  return m ? m[1] : null;
};
async function sbRoute(route) {
  const req = route.request();
  const u = new globalThis.URL(req.url());
  const json = (obj, status = 200) => route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(obj) });
  if (req.method() === 'OPTIONS') return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
  const body = req.postData() ? JSON.parse(req.postData()) : {};
  if (u.pathname === '/functions/v1/criar-conta') {
    if (db.users.has(body.email)) return json({ error: 'Já existe uma conta com este e-mail. Use “Entrar”.' }, 409);
    db.users.set(body.email, { id: 'u' + (db.users.size + 1), password: body.password });
    return json({ ok: true });
  }
  if (u.pathname === '/auth/v1/token') {
    const usr = db.users.get(body.email);
    if (!usr || usr.password !== body.password) return json({ error: 'invalid_grant', error_description: 'Invalid login credentials', msg: 'Invalid login credentials' }, 400);
    const now = Math.floor(Date.now() / 1000);
    return json({ access_token: 'tok-' + usr.id, token_type: 'bearer', expires_in: 3600, expires_at: now + 3600, refresh_token: 'r-' + usr.id,
      user: { id: usr.id, aud: 'authenticated', role: 'authenticated', email: body.email, app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() } });
  }
  if (u.pathname === '/auth/v1/logout') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*' } });
  if (u.pathname === '/auth/v1/user') {
    const id = userOf(req);
    const email = [...db.users.entries()].find(([, v]) => v.id === id)?.[0];
    return json({ id, aud: 'authenticated', role: 'authenticated', email, app_metadata: {}, user_metadata: {} });
  }
  const uid = userOf(req);
  if (u.pathname === '/rest/v1/app_state') {
    if (!uid) return json({ message: 'permission denied' }, 401);
    const r = db.rows.get(uid);
    return json(r ? [{ data: r.data, version: r.version }] : []);
  }
  if (u.pathname === '/rest/v1/rpc/save_state') {
    if (!uid) return json({ message: 'permission denied' }, 401);
    db.rpcCalls++;
    const r = db.rows.get(uid);
    if (process.env.DEBUG) console.log(`    [rpc] ${req.frame()?.page()?.__name ?? '?'} esperado=${body.p_expected} atual=${r?.version}`);
    if (body.p_expected == null) {
      if (r) return json(null);
      db.rows.set(uid, { data: body.p_data, version: 1 });
      return json(1);
    }
    if (!r || r.version !== body.p_expected) return json(null);
    r.data = body.p_data;
    r.version++;
    return json(r.version);
  }
  return json({ message: 'rota simulada desconhecida ' + u.pathname }, 400);
}
const online = () => [...db.rows.values()][0].data;
const classIn = (d, name) => d.classes.find((c) => c.name === name && c.periodId === 'per_manha').weeklyLessons;

async function computer(browser) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const net = { offline: false };
  await ctx.route(SB + '/**', (r) => (net.offline ? r.abort('internetdisconnected') : sbRoute(r)));
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(String(e)));
  await page.goto(URL);
  await page.waitForSelector('text=Painel');
  return { ctx, page, net };
}
const nav = (page, l) => page.locator('nav').getByRole('button', { name: l }).click();
async function setWeekly(page, turma, value) {
  await nav(page, 'Cadastro de turmas');
  const input = page.locator('tr', { hasText: turma }).first().locator('input').first();
  await input.fill(String(value));
  await input.press('Enter');
}
const weekly = async (page, turma) => {
  await nav(page, 'Cadastro de turmas');
  return page.locator('tr', { hasText: turma }).first().locator('input').first().inputValue();
};
const synced = (page) => page.waitForSelector('.drive-status.ok', { timeout: 15000 });
async function form(page, mode, email, pass) {
  await nav(page, 'Configurações e backups');
  await page.getByRole('button', { name: mode === 'criar' ? 'Criar conta (primeira vez)' : 'Entrar', exact: true }).first().click();
  await page.getByLabel('E-mail').fill(email);
  await page.locator('form input[type=password]').nth(0).fill(pass);
  if (mode === 'criar') await page.locator('form input[type=password]').nth(1).fill(pass);
  await page.locator('form button[type=submit]').click();
}

(async () => {
  const browser = await chromium.launch();
  const SHOTS = process.env.SHOTS;

  console.log('1. Navegador A: dados só locais, depois cria a conta e passa a salvar online');
  const A = await computer(browser);
  ok(await A.page.getByText('apenas neste navegador').count() === 1, 'aviso de que os dados estão apenas neste navegador');
  await setWeekly(A.page, '1º A', 36); // edição feita antes de criar a conta
  if (SHOTS) { await nav(A.page, 'Configurações e backups'); await A.page.screenshot({ path: SHOTS + '/1-entrar.png' }); }
  await form(A.page, 'criar', 'secretaria@escola.exemplo', 'senha-forte-1');
  await synced(A.page);
  ok(classIn(online(), '1º A') === 36, 'dados (com a edição já feita) salvos online');
  ok(await A.page.getByText('apenas neste navegador').count() === 0, 'aviso some depois de entrar');

  console.log('2. Cada alteração vai sozinha para o banco online');
  await setWeekly(A.page, '2º A', 35);
  await A.page.waitForTimeout(2500);
  ok(classIn(online(), '2º A') === 35, 'alteração salva online automaticamente');

  console.log('3. Navegador B (vazio) entra com o mesmo e-mail e senha');
  const B = await computer(browser);
  await form(B.page, 'entrar', 'secretaria@escola.exemplo', 'errada');
  await B.page.waitForSelector('text=E-mail ou senha incorretos.');
  ok(true, 'senha errada: mensagem clara');
  await form(B.page, 'criar', 'secretaria@escola.exemplo', 'outra-senha-1');
  await B.page.waitForSelector('text=Já existe uma conta com este e-mail');
  ok(true, 'conta repetida: mensagem clara');
  await form(B.page, 'entrar', 'secretaria@escola.exemplo', 'senha-forte-1');
  await synced(B.page);
  ok(await B.page.locator('.modal').count() === 0, 'navegador novo carrega os dados online sem perguntas');
  ok(await weekly(B.page, '1º A') === '36' && await weekly(B.page, '2º A') === '35', 'B mostra os dados feitos em A');

  console.log('4. B altera; A recebe ao voltar para a janela');
  await setWeekly(B.page, '3º A', 34);
  await B.page.waitForTimeout(2500);
  await A.page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await A.page.waitForTimeout(1500);
  ok(await weekly(A.page, '3º A') === '34', 'A recebeu a alteração de B');

  console.log('5. Sem internet + alteração simultânea: nada é sobrescrito sem perguntar');
  A.net.offline = true;
  await setWeekly(A.page, '3º B', 33);
  await A.page.waitForSelector('.drive-status.err', { timeout: 10000 });
  ok(true, 'sem internet: aviso de que não foi possível salvar online');
  await setWeekly(B.page, '3º C', 32);
  await B.page.waitForTimeout(2500);
  A.net.offline = false;
  await setWeekly(A.page, '3º D', 31);
  await A.page.waitForSelector('text=Existem duas versões diferentes dos dados', { timeout: 10000 });
  ok(classIn(online(), '3º C') === 32 && classIn(online(), '3º B') !== 33, 'versão online preservada até a escolha');
  if (SHOTS) await A.page.screenshot({ path: SHOTS + '/2-conflito.png' });
  await A.page.getByRole('button', { name: 'Manter os dados deste navegador' }).click();
  await A.page.locator('.modal-foot').getByRole('button', { name: 'Confirmar' }).click();
  await synced(A.page);
  ok(classIn(online(), '3º B') === 33 && classIn(online(), '3º D') === 31, 'após escolher, a versão de A foi salva online');

  console.log('6. Ao reabrir o navegador, entra sozinho (sem digitar a senha)');
  await A.page.reload();
  await A.page.waitForSelector('text=Painel');
  await synced(A.page);
  ok(await A.page.locator('.drive-banner').count() === 0, 'sem pedir login de novo');
  if (SHOTS) await A.page.screenshot({ path: SHOTS + '/3-painel-online.png' });

  console.log('7. Dados fictícios de demonstração nunca vão para o banco online');
  const calls = db.rpcCalls;
  await nav(A.page, 'Configurações e backups');
  await A.page.getByRole('tab', { name: 'Outras opções' }).click();
  await A.page.getByRole('button', { name: 'Carregar demonstração' }).click();
  await A.page.locator('.modal-foot').getByRole('button', { name: 'Carregar demonstração' }).click();
  await A.page.waitForSelector('.demo-banner');
  await A.page.waitForTimeout(3000);
  ok(db.rpcCalls === calls && !online().isDemo, 'banco online continua com os dados reais');
  await A.page.locator('main').getByRole('button', { name: 'Voltar aos dados reais' }).click();
  await A.page.waitForTimeout(2500);

  A.page.__name = 'A'; B.page.__name = 'B';
  console.log('8. Duas abas no mesmo navegador: nenhuma grava por cima da outra');
  const tab2 = await B.ctx.newPage();
  tab2.__name = 'tab2';
  await tab2.goto(URL);
  await tab2.waitForSelector('text=Painel');
  await setWeekly(tab2, '4º A', 26);
  await tab2.waitForTimeout(2500);
  ok(await weekly(B.page, '4º A') === '26', 'a outra aba foi atualizada automaticamente');
  await setWeekly(B.page, '4º B', 25);
  await B.page.waitForTimeout(2500);
  ok(await weekly(tab2, '4º A') === '26' && await weekly(tab2, '4º B') === '25', 'as duas alterações foram mantidas');

  if (await B.page.locator('.modal').count()) { console.log('  (debug) janela aberta em B:', (await B.page.locator('.modal').first().innerText()).slice(0, 300).replace(/\n/g, ' | ')); console.log('  (debug) tab2:', await tab2.locator('.drive-status').innerText()); }
  console.log('9. Sair da conta');
  await nav(B.page, 'Configurações e backups');
  await B.page.getByRole('button', { name: 'Sair desta conta neste navegador' }).click();
  await B.page.locator('.modal-foot').getByRole('button', { name: 'Sair' }).click();
  await nav(B.page, 'Painel inicial');
  ok(await B.page.getByText('apenas neste navegador').count() === 1, 'após sair, volta o aviso de dados só locais');

  ok([...A.page.errors, ...B.page.errors, ...tab2.errors ?? []].length === 0, 'sem erros de JavaScript');
  await browser.close();
  console.log('\nTODOS OS PASSOS DO TESTE DE SALVAMENTO ONLINE PASSARAM.');
})().catch((e) => { console.error(e); process.exit(1); });
