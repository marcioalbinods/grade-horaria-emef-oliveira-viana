// Teste de ponta a ponta da sincronização com o Google Drive, com o Google SIMULADO
// (login e API do Drive respondidos por este script). Simula dois computadores.
// Uso: com o servidor rodando, execute:  node e2e/drive.cjs [url]
const { chromium } = require('playwright');

const URL = process.argv[2] || 'http://127.0.0.1:8000/';
const ok = (c, m) => { if (!c) throw new Error('FALHOU: ' + m); console.log('  ✓ ' + m); };

// ------------------------------------------------ Google Drive simulado
const drive = { files: new Map(), seq: 0, patches: 0 };
const meta = (f) => ({ id: f.id, version: String(f.version), modifiedTime: f.modifiedTime });
async function driveRoute(route) {
  const req = route.request();
  const u = new globalThis.URL(req.url());
  const json = (obj, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(obj) });
  const m = req.method();
  if (u.pathname === '/drive/v3/about') return json({ user: { emailAddress: 'secretaria@escola.exemplo' } });
  if (m === 'GET' && u.pathname === '/drive/v3/files') return json({ files: [...drive.files.values()].filter((f) => !f.trashed).map(meta) });
  let mm = /^\/drive\/v3\/files\/([^/]+)$/.exec(u.pathname);
  if (m === 'GET' && mm) {
    const f = drive.files.get(mm[1]);
    if (!f) return json({ error: { message: 'not found' } }, 404);
    if (u.searchParams.get('alt') === 'media') return route.fulfill({ status: 200, contentType: 'application/json', body: f.content });
    return json({ ...meta(f), trashed: !!f.trashed });
  }
  if (m === 'POST' && u.pathname === '/upload/drive/v3/files') {
    const body = req.postData();
    const parts = body.split(/\r\n--[^\r\n]+/);
    const content = parts[1].split('\r\n\r\n').slice(1).join('\r\n\r\n');
    const f = { id: 'f' + ++drive.seq, version: 1, modifiedTime: new Date().toISOString(), content };
    drive.files.set(f.id, f);
    return json(meta(f));
  }
  mm = /^\/upload\/drive\/v3\/files\/([^/]+)$/.exec(u.pathname);
  if (m === 'PATCH' && mm) {
    const f = drive.files.get(mm[1]);
    f.content = req.postData();
    f.version++;
    f.modifiedTime = new Date().toISOString();
    drive.patches++;
    return json(meta(f));
  }
  return json({ error: { message: 'rota simulada desconhecida ' + m + ' ' + u.pathname } }, 400);
}
const GIS = `window.google = { accounts: { oauth2: {
  initTokenClient: (cfg) => ({ requestAccessToken: () => setTimeout(() => cfg.callback({ access_token: 'token-falso', expires_in: 3600 }), 50) }),
  revoke: (t, cb) => cb && cb(),
} } };`;
const driveData = () => JSON.parse([...drive.files.values()][0].content);

async function computer(browser) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  await ctx.addInitScript(() => localStorage.setItem('grade-drive-client-id', '123-teste.apps.googleusercontent.com'));
  await ctx.route('https://accounts.google.com/gsi/client', (r) => r.fulfill({ contentType: 'text/javascript', body: GIS }));
  const net = { offline: false };
  await ctx.route('https://www.googleapis.com/**', (r) => (net.offline ? r.abort('internetdisconnected') : driveRoute(r)));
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
const waitSynced = (page) => page.waitForSelector('.drive-status.ok', { timeout: 15000 });
const classIn = (d, name) => d.classes.find((c) => c.name === name && c.periodId === 'per_manha').weeklyLessons;

(async () => {
  const browser = await chromium.launch();

  console.log('1. Computador A conecta e cria o arquivo no Drive');
  const A = await computer(browser);
  ok(await A.page.locator('.drive-status', { hasText: 'não conectado' }).count() === 1, 'menu indica Drive não conectado');
  await nav(A.page, 'Configurações e backups');
  await A.page.getByRole('button', { name: '☁ Conectar ao Google Drive' }).click();
  await waitSynced(A.page);
  ok(drive.files.size === 1, 'arquivo criado no Drive');
  ok(await A.page.locator('.drive-email').innerText() === 'secretaria@escola.exemplo', 'mostra a conta conectada');

  console.log('2. Alterações vão sozinhas para o Drive');
  await setWeekly(A.page, '1º A', 36);
  await A.page.waitForFunction(() => document.querySelector('.drive-status')?.textContent.includes('Salvo no Google Drive'));
  await A.page.waitForTimeout(2500);
  ok(classIn(driveData(), '1º A') === 36, 'alteração (1º A = 36 aulas) salva no Drive');

  console.log('3. Computador B (navegador vazio) conecta e recebe os dados');
  const B = await computer(browser);
  await nav(B.page, 'Configurações e backups');
  await B.page.getByRole('button', { name: '☁ Conectar ao Google Drive' }).click();
  await B.page.waitForSelector('text=Existem duas versões diferentes dos dados');
  await B.page.screenshot({ path: process.env.SHOTS ? process.env.SHOTS + '/conflito.png' : '/dev/null' }).catch(() => {});
  await B.page.getByRole('button', { name: 'Usar os dados do Google Drive' }).click();
  await B.page.locator('.modal-foot').getByRole('button', { name: 'Confirmar' }).click();
  await waitSynced(B.page);
  ok(await weekly(B.page, '1º A') === '36', 'B passou a mostrar 1º A = 36 (dados do Drive)');

  console.log('4. B altera; A busca a novidade ao voltar para a janela');
  await setWeekly(B.page, '2º A', 35);
  await B.page.waitForTimeout(2500);
  await waitSynced(B.page);
  ok(classIn(driveData(), '2º A') === 35, 'alteração de B no Drive');
  await A.page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await A.page.waitForTimeout(1500);
  ok(await weekly(A.page, '2º A') === '35', 'A recebeu a alteração de B automaticamente');

  console.log('5. Alterações simultâneas: nada é sobrescrito sem perguntar');
  A.net.offline = true; // computador A sem internet
  await setWeekly(A.page, '3º B', 33);
  await A.page.waitForSelector('.drive-status.err', { timeout: 10000 });
  ok(true, 'sem internet: A avisa que não conseguiu salvar no Drive (dados ficam no navegador)');
  await setWeekly(B.page, '3º A', 34); // enquanto isso, B altera
  await B.page.waitForTimeout(2500);
  ok(classIn(driveData(), '3º A') === 34, 'alteração de B no Drive');
  A.net.offline = false; // a internet volta e A faz outra alteração
  await setWeekly(A.page, '3º C', 32);
  await A.page.waitForSelector('text=Existem duas versões diferentes dos dados', { timeout: 10000 });
  ok(classIn(driveData(), '3º A') === 34 && classIn(driveData(), '3º B') !== 33, 'o Drive não foi sobrescrito: o sistema perguntou');
  await A.page.screenshot({ path: process.env.SHOTS ? process.env.SHOTS + '/conflito-a.png' : '/dev/null' }).catch(() => {});
  await A.page.getByRole('button', { name: 'Manter os dados deste computador' }).click();
  await A.page.locator('.modal-foot').getByRole('button', { name: 'Confirmar' }).click();
  await waitSynced(A.page);
  ok(classIn(driveData(), '3º B') === 33 && classIn(driveData(), '3º C') === 32, 'após escolher, o Drive recebeu a versão de A');

  console.log('6. Ao reabrir o navegador, pede para conectar antes de continuar');
  await A.page.reload();
  await A.page.waitForSelector('text=Painel');
  ok(await A.page.locator('.drive-banner').count() === 1, 'aviso "Conectar ao Google Drive" no topo');
  await A.page.locator('.drive-banner').getByRole('button', { name: 'Conectar ao Google Drive' }).click();
  await waitSynced(A.page);
  ok(await A.page.locator('.drive-banner').count() === 0, 'reconectado sem perguntas (nada mudou)');

  console.log('7. Dados fictícios de demonstração nunca vão para o Drive');
  const before = drive.patches;
  await nav(A.page, 'Configurações e backups');
  await A.page.getByRole('tab', { name: 'Outras opções' }).click();
  await A.page.getByRole('button', { name: 'Carregar demonstração' }).click();
  await A.page.locator('.modal-foot').getByRole('button', { name: 'Carregar demonstração' }).click();
  await A.page.waitForSelector('.demo-banner');
  await A.page.waitForTimeout(3000);
  ok(drive.patches === before && !driveData().isDemo, 'Drive continua com os dados reais');
  await A.page.locator('main').getByRole('button', { name: 'Voltar aos dados reais' }).click();
  await A.page.waitForTimeout(500);

  console.log('8. Duas abas no mesmo computador: a aba antiga não grava por cima');
  const tab2 = await B.ctx.newPage();
  await tab2.goto(URL);
  await tab2.waitForSelector('text=Painel');
  await setWeekly(tab2, '4º A', 26);
  await tab2.waitForTimeout(1500);
  ok(await weekly(B.page, '4º A') === '26', 'a outra aba foi atualizada automaticamente');
  await setWeekly(B.page, '4º B', 25);
  await B.page.waitForTimeout(1500);
  ok(await weekly(tab2, '4º A') === '26' && await weekly(tab2, '4º B') === '25', 'as duas alterações foram mantidas');

  ok([...A.page.errors, ...B.page.errors, ...tab2.errors ?? []].length === 0, 'sem erros de JavaScript');
  await browser.close();
  console.log('\nTODOS OS PASSOS DO TESTE DO GOOGLE DRIVE PASSARAM.');
})().catch((e) => { console.error(e); process.exit(1); });
