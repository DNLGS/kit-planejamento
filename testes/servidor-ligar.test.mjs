import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as pausa } from 'node:timers/promises';

const CLI = path.resolve('cli.mjs');
const WIN = process.platform === 'win32';
const LIMITE = { timeout: 240000 };
const EVENTOS = ['PreToolUse', 'PostToolUse', 'SubagentStop', 'SessionStart', 'UserPromptSubmit', 'Stop'];
const DO_SERVIDOR = ['servidor.json', 'servidor.on', 'curl-hook.cfg', 'sessoes'];
// O segundo hook é parecido com o do kit, mas sem o cabeçalho: é do usuário.
const ORIGINAL = {
  model: 'opus',
  hooks: {
    PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'rtk hook claude' }] }],
    PostToolUse: [{ matcher: 'Edit', hooks: [{ type: 'http', url: 'http://127.0.0.1:9/claude' }] }],
  },
};

async function esperar(cond, oque, ms = 15000) {
  const fim = Date.now() + ms;
  while (!(await cond())) {
    if (Date.now() > fim) throw new Error(`não aconteceu a tempo: ${oque}`);
    await pausa(50);
  }
}

const portaFechada = (porta) => new Promise((ok) => {
  const s = net.connect(porta, '127.0.0.1');
  s.once('connect', () => { s.destroy(); ok(false); });
  s.once('error', () => ok(true));
});

const chamar = (s, rota, op = {}) => fetch(`http://127.0.0.1:${s.porta}${rota}`, { ...op, headers: { 'x-kit-token': s.token }, signal: AbortSignal.timeout(5000) });

// pid de quem responde, ou 0.
async function saude(s) {
  try {
    const r = await chamar(s, '/saude');
    return r.ok ? (await r.json()).pid : 0;
  } catch {
    return 0;
  }
}

async function parar(s) {
  try { await chamar(s, '/parar', { method: 'POST', body: '{}' }); } catch { /* já não estava de pé */ }
  await esperar(() => portaFechada(s.porta), 'porta do servidor fechar');
}

const processoVivo = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

// Casa temporária com espaço e acento, com um `claude` falso na frente do PATH. No fim nenhum servidor fica de pé.
function casa(t, { versao = '2.1.357', settings = ORIGINAL } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kit casa ação-'));
  const kit = path.join(dir, '.kit-agentes');
  const vistos = new Map();
  t.after(async () => {
    try {
      for (const s of vistos.values()) await parar(s);
    } finally {
      // O Windows segura a pasta até o processo do servidor sair.
      try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* limpeza best-effort */ }
    }
  });

  const shim = path.join(dir, 'shim');
  fs.mkdirSync(shim);
  if (WIN) fs.writeFileSync(path.join(shim, 'claude.cmd'), `@echo ${versao} (Claude Code)\r\n`);
  else fs.writeFileSync(path.join(shim, 'claude'), `#!/bin/sh\necho '${versao} (Claude Code)'\n`, { mode: 0o755 });

  const env = {
    ...process.env,
    KIT_CASA: dir,
    CLAUDE_CONFIG_DIR: path.join(dir, '.claude'),
    XDG_CONFIG_HOME: path.join(dir, '.config'),
    ANTIGRAVITY_CONFIG_DIR: path.join(dir, '.gemini', 'config'),
  };
  delete env.CLAUDE_PROJECT_DIR;
  const caminho = process.env.PATH;
  if (WIN) for (const k of Object.keys(env)) if (/^path$/i.test(k)) delete env[k];
  env[WIN ? 'Path' : 'PATH'] = `${shim}${path.delimiter}${caminho}`;

  const arq = path.join(dir, '.claude', 'settings.json');
  fs.mkdirSync(path.dirname(arq));
  fs.writeFileSync(arq, JSON.stringify(settings));

  const servidor = () => {
    const f = path.join(kit, 'servidor.json');
    if (!fs.existsSync(f)) return null;
    const s = JSON.parse(fs.readFileSync(f, 'utf8'));
    if (s.porta && s.token) vistos.set(`${s.porta} ${s.token}`, s);
    return s;
  };
  const rodar = (...a) => {
    servidor();
    const r = spawnSync(process.execPath, [CLI, ...a], { cwd: dir, env, encoding: 'utf8', windowsHide: true, timeout: 120000 });
    servidor();
    return { status: r.status, tudo: `${r.stdout}${r.stderr}` };
  };
  const certo = (...a) => {
    const r = rodar(...a);
    assert.equal(r.status, 0, `${a.join(' ')}: ${r.tudo}`);
    return r.tudo;
  };
  return {
    dir, env, kit, servidor, rodar, certo, vistos,
    on: path.join(kit, 'servidor.on'),
    hookAgy: path.join(kit, 'adaptadores', 'antigravity', 'hook.mjs'),
    texto: () => fs.readFileSync(arq, 'utf8'),
    settings: () => JSON.parse(fs.readFileSync(arq, 'utf8')),
    hooksAgy: () => fs.readFileSync(path.join(dir, '.gemini', 'config', 'plugins', 'kit-agentes', 'hooks.json'), 'utf8'),
    sobras: () => DO_SERVIDOR.filter((f) => fs.existsSync(path.join(kit, f))),
  };
}

function ligar(c) {
  c.certo('instalar');
  c.certo('servidor', 'ligar');
  return c.servidor();
}

const ehDoKit = (h) => /\.kit-agentes[\\/]/.test(JSON.stringify(h)) || Boolean(h.headers?.['x-kit-token']);
// Pares grupo/entrada do kit em um evento do settings.json.
const doKit = (s, ev) => (s.hooks[ev] || []).flatMap((g) => g.hooks.filter(ehDoKit).map((entrada) => ({ grupo: g, entrada })));
const umaPorEvento = (s) => { for (const ev of EVENTOS) assert.equal(doKit(s, ev).length, 1, ev); };
const casaMatcher = (m, tool) => new RegExp(`^(?:${m})$`).test(tool);
const estragar = (f) => {
  const bom = fs.readFileSync(f, 'utf8');
  fs.writeFileSync(f, `throw new Error('x');\n${bom}`);
  return () => fs.writeFileSync(f, bom);
};

test('ligar: PreToolUse e PostToolUse viram http, os outros quatro seguem em args e o hook do usuário fica', LIMITE, async (t) => {
  const c = casa(t);
  c.certo('instalar');
  for (const ev of EVENTOS) assert.equal(doKit(c.settings(), ev)[0].entrada.type, 'command', `instalar não liga sozinho: ${ev}`);
  assert.deepEqual(c.sobras(), []);

  c.certo('servidor', 'ligar');
  const srv = c.servidor();
  assert.equal(srv.ativo, true);
  assert.ok(srv.porta >= 4790);
  assert.ok(await saude(srv), 'servidor responde');

  const s = c.settings();
  umaPorEvento(s);
  const http = { type: 'http', url: `http://127.0.0.1:${srv.porta}/claude`, headers: { 'x-kit-token': srv.token } };
  const [pre] = doKit(s, 'PreToolUse');
  assert.deepEqual(pre.entrada, { ...http, timeout: 30, onFailure: 'block' });
  assert.equal(pre.grupo.matcher, undefined);
  const [pos] = doKit(s, 'PostToolUse');
  assert.deepEqual(pos.entrada, { ...http, timeout: 90 });
  for (const sim of ['Bash', 'PowerShell', 'Edit', 'Write', 'Agent', 'Task']) assert.equal(casaMatcher(pos.grupo.matcher, sim), true, sim);
  for (const nao of ['Read', 'Grep', 'Glob']) assert.equal(casaMatcher(pos.grupo.matcher, nao), false, nao);
  for (const ev of ['SubagentStop', 'SessionStart', 'UserPromptSubmit', 'Stop']) {
    const [{ entrada }] = doKit(s, ev);
    assert.equal(entrada.type, 'command', ev);
    assert.equal(entrada.command, 'node', ev);
    assert.equal(fs.existsSync(entrada.args[0]), true, ev);
  }
  assert.equal(s.model, 'opus');
  assert.deepEqual(s.hooks.PreToolUse[0], ORIGINAL.hooks.PreToolUse[0]);
  assert.deepEqual(s.hooks.PostToolUse[0], ORIGINAL.hooks.PostToolUse[0]);
});

test('ligar duas vezes: uma entrada do kit por evento e um servidor só respondendo', LIMITE, async (t) => {
  const c = casa(t);
  ligar(c);
  c.certo('servidor', 'ligar');
  umaPorEvento(c.settings());
  const srv = c.servidor();
  assert.equal(doKit(c.settings(), 'PreToolUse')[0].entrada.url, `http://127.0.0.1:${srv.porta}/claude`);
  assert.ok(await saude(srv));
  const portas = new Map([...c.vistos.values()].map((s) => [s.porta, s]));
  const vivos = [];
  for (const s of portas.values()) if (!(await portaFechada(s.porta))) vivos.push(s.porta);
  assert.deepEqual(vivos, [srv.porta]);
});

test('instalar duas vezes ligado: continua ligado, com uma entrada do kit por evento', LIMITE, (t) => {
  const c = casa(t);
  ligar(c);
  const antes = c.settings();
  c.certo('instalar');
  c.certo('instalar');
  umaPorEvento(c.settings());
  assert.deepEqual(c.settings(), antes);
  assert.equal(c.servidor().ativo, true);
});

test('reinstalar ligado: o servidor antigo sai e outro pid responde na mesma porta e com o mesmo token', LIMITE, async (t) => {
  const c = casa(t);
  const antes = ligar(c);
  const pid = await saude(antes);
  assert.ok(pid);
  c.certo('instalar');
  const depois = c.servidor();
  assert.equal(depois.porta, antes.porta);
  assert.equal(depois.token, antes.token);
  const novo = await saude(depois);
  assert.ok(novo, 'servidor novo responde');
  assert.notEqual(novo, pid);
  assert.equal(JSON.parse(fs.readFileSync(c.on, 'utf8')).pid, novo);
  await esperar(() => !processoVivo(pid), 'servidor antigo sair');
});

test('desligar: settings igual ao do modo direto, servidor.on some e a sessão aberta ainda é atendida', LIMITE, async (t) => {
  const c = casa(t);
  c.certo('instalar');
  const direto = c.settings();
  c.certo('servidor', 'ligar');
  const srv = c.servidor();
  const pid = await saude(srv);
  assert.notDeepEqual(c.settings(), direto);

  const saida = c.certo('servidor', 'desligar');
  assert.match(saida, /reabr/i);
  assert.deepEqual(c.settings(), direto);
  assert.equal(c.servidor().ativo, false);
  assert.equal(fs.existsSync(c.on), false);
  assert.equal(await saude(srv), pid);
});

test('remover ligado: settings igual ao original e nenhum arquivo do servidor sobrando', LIMITE, (t) => {
  const c = casa(t);
  ligar(c);
  fs.mkdirSync(path.join(c.kit, 'sessoes'), { recursive: true });
  fs.writeFileSync(path.join(c.kit, 'sessoes', 'a.json'), '{"projeto":"x"}');
  assert.deepEqual(c.sobras(), DO_SERVIDOR);
  c.certo('instalar', '--remover');
  assert.deepEqual(c.settings(), ORIGINAL);
  assert.deepEqual(c.sobras(), []);
});

test('ligar com Claude Code 2.1.294: recusa citando 2.1.295 e não muda nada', LIMITE, (t) => {
  const c = casa(t, { versao: '2.1.294' });
  c.certo('instalar');
  const antes = c.texto();
  const r = c.rodar('servidor', 'ligar');
  assert.equal(r.status, 1, r.tudo);
  assert.match(r.tudo, /2\.1\.295/);
  assert.equal(c.texto(), antes);
  assert.deepEqual(c.sobras(), []);
});

test('ligar com servidor que não sobe: código 1 e settings no modo direto; consertado, liga', LIMITE, (t) => {
  const c = casa(t);
  c.certo('instalar');
  const antes = c.texto();
  const consertar = estragar(c.hookAgy);
  const r = c.rodar('servidor', 'ligar');
  assert.equal(r.status, 1, r.tudo);
  assert.equal(c.texto(), antes);
  assert.notEqual(c.servidor()?.ativo, true);
  // Prova que a recusa veio do servidor estragado, e não de outra coisa.
  consertar();
  c.certo('servidor', 'ligar');
  assert.equal(doKit(c.settings(), 'PreToolUse')[0].entrada.type, 'http');
});

test('ligar com allowedHttpHookUrls que não cobre a url do kit: recusa, diz o que incluir e não muda nada', LIMITE, (t) => {
  const c = casa(t, { settings: { ...ORIGINAL, allowedHttpHookUrls: ['https://exemplo.com/*'] } });
  c.certo('instalar');
  const antes = c.texto();
  const r = c.rodar('servidor', 'ligar');
  assert.equal(r.status, 1, r.tudo);
  assert.match(r.tudo, /allowedHttpHookUrls/);
  assert.match(r.tudo, /http:\/\/127\.0\.0\.1:/);
  assert.equal(c.texto(), antes);
  assert.deepEqual(c.sobras(), []);
});

test('ligar com allowedHttpHookUrls http://127.0.0.1:*: liga e mantém a lista do usuário', LIMITE, async (t) => {
  const allowedHttpHookUrls = ['http://127.0.0.1:*'];
  const c = casa(t, { settings: { ...ORIGINAL, allowedHttpHookUrls } });
  const srv = ligar(c);
  assert.ok(await saude(srv));
  assert.equal(doKit(c.settings(), 'PreToolUse')[0].entrada.type, 'http');
  assert.deepEqual(c.settings().allowedHttpHookUrls, allowedHttpHookUrls);
});

test('estado, doutor e os outros comandos: estado mostra porta e pid, e nenhuma saída mostra o token', LIMITE, async (t) => {
  const c = casa(t);
  c.certo('instalar');
  const saidas = [c.certo('servidor', 'ligar')];
  const srv = c.servidor();
  const pid = await saude(srv);
  const estado = c.certo('servidor', 'estado');
  assert.match(estado, new RegExp(`\\b${srv.porta}\\b`));
  assert.match(estado, new RegExp(`\\b${pid}\\b`));
  saidas.push(estado, c.rodar('servidor', 'ligar').tudo, c.rodar('doutor').tudo, c.rodar('instalar').tudo);
  await parar(srv);
  saidas.push(c.rodar('servidor', 'estado').tudo, c.rodar('doutor').tudo);
  const consertar = estragar(c.hookAgy);
  saidas.push(c.rodar('servidor', 'ligar').tudo);
  consertar();
  saidas.push(c.rodar('servidor', 'desligar').tudo, c.rodar('instalar', '--remover').tudo);
  const tokens = new Set([...c.vistos.values()].map((s) => s.token));
  for (const token of tokens) for (const s of saidas) assert.equal(s.includes(token), false, 'token na saída');
});

test('doutor: ligado e respondendo passa; ligado sem servidor é FALHA e código 1', LIMITE, async (t) => {
  const c = casa(t);
  const srv = ligar(c);
  const bom = c.certo('doutor');
  assert.match(bom, /^OK .*servidor/im);
  await parar(srv);
  const r = c.rodar('doutor');
  assert.equal(r.status, 1, r.tudo);
  assert.match(r.tudo, /^FALHA .*servidor/im);
});

// Entradas http do kit que sobraram no settings.json; a do usuário, sem cabeçalho, não conta.
const httpDoKit = (s) => Object.keys(s.hooks || {}).flatMap((ev) => doKit(s, ev)).filter(({ entrada }) => entrada.type === 'http');

test('desligar sem instalado.json: settings volta ao modo direto e o hook do usuário fica', LIMITE, (t) => {
  const c = casa(t);
  c.certo('instalar');
  const direto = c.settings();
  c.certo('servidor', 'ligar');
  assert.equal(httpDoKit(c.settings()).length, 2);
  fs.rmSync(path.join(c.kit, 'instalado.json'));

  const r = c.rodar('servidor', 'desligar');
  const s = c.settings();
  assert.deepEqual(httpDoKit(s), [], r.tudo);
  umaPorEvento(s);
  assert.deepEqual(s, direto);
  assert.deepEqual(s.hooks.PreToolUse[0], ORIGINAL.hooks.PreToolUse[0]);
  assert.deepEqual(s.hooks.PostToolUse[0], ORIGINAL.hooks.PostToolUse[0]);
});

test('remover sem instalado.json: nenhuma entrada http do kit no settings e o hook do usuário fica', LIMITE, (t) => {
  const c = casa(t);
  ligar(c);
  assert.equal(httpDoKit(c.settings()).length, 2);
  fs.rmSync(path.join(c.kit, 'instalado.json'));

  // O código pode ser 1 ("não está instalado"): o que vale é não sobrar trava apontando para servidor parado.
  const r = c.rodar('instalar', '--remover');
  const s = c.settings();
  assert.deepEqual(httpDoKit(s), [], r.tudo);
  assert.deepEqual(s.hooks.PreToolUse[0], ORIGINAL.hooks.PreToolUse[0]);
  assert.deepEqual(s.hooks.PostToolUse[0], ORIGINAL.hooks.PostToolUse[0]);
});

test('doutor com servidor desligado e entrada http do kit no settings: FALHA e código 1', LIMITE, async (t) => {
  const c = casa(t);
  const srv = ligar(c);
  await parar(srv);
  fs.writeFileSync(path.join(c.kit, 'servidor.json'), JSON.stringify({ ...srv, ativo: false }));
  assert.equal(httpDoKit(c.settings()).length, 2);
  const r = c.rodar('doutor');
  assert.match(r.tudo, /^FALHA .*servidor/im);
  assert.equal(r.status, 1, r.tudo);
});

test('kit sem Claude e settings.json ilegível: ligar, desligar e remover funcionam e não tocam nele', LIMITE, async (t) => {
  const c = casa(t);
  const arq = path.join(c.dir, '.claude', 'settings.json');
  fs.writeFileSync(arq, '{ quebrado');
  c.certo('instalar', '--ia', 'antigravity');
  c.certo('servidor', 'ligar');
  assert.ok(await saude(c.servidor()));
  c.certo('servidor', 'desligar');
  assert.equal(c.servidor().ativo, false);
  c.certo('instalar', '--remover');
  assert.deepEqual(c.sobras(), []);
  assert.equal(c.texto(), '{ quebrado');
});

test('desligar com registro sem Claude e http do kit sobrando: tira as entradas do kit e não instala outras', LIMITE, (t) => {
  const c = casa(t);
  ligar(c);
  const reg = path.join(c.kit, 'instalado.json');
  const r = JSON.parse(fs.readFileSync(reg, 'utf8'));
  fs.writeFileSync(reg, JSON.stringify({ ...r, ias: r.ias.filter((x) => x !== 'claude') }));
  c.certo('servidor', 'desligar');
  assert.deepEqual(c.settings(), ORIGINAL);
});

test('sem servidor.json e http do kit sobrando: estado avisa, doutor dá FALHA e desligar volta ao modo direto', LIMITE, async (t) => {
  const c = casa(t);
  c.certo('instalar');
  const direto = c.settings();
  c.certo('servidor', 'ligar');
  await parar(c.servidor());
  fs.rmSync(path.join(c.kit, 'servidor.json'));
  assert.match(c.certo('servidor', 'estado'), /settings\.json/);
  const d = c.rodar('doutor');
  assert.equal(d.status, 1, d.tudo);
  assert.match(d.tudo, /^FALHA .*servidor/im);
  c.certo('servidor', 'desligar');
  assert.deepEqual(c.settings(), direto);
});

test('ligar com settings.json 0644: fica 0600, porque passa a guardar o token', { ...LIMITE, skip: WIN && 'modo de arquivo não vale no Windows' }, (t) => {
  const c = casa(t);
  const arq = path.join(c.dir, '.claude', 'settings.json');
  c.certo('instalar');
  fs.chmodSync(arq, 0o644);
  const srv = ligar(c);
  assert.ok(c.texto().includes(srv.token));
  assert.equal(fs.statSync(arq).mode & 0o777, 0o600);
});

test('hooks.json do Antigravity: só type command, com os mesmos comandos ligado ou não',LIMITE, (t) => {
  const c = casa(t);
  c.certo('instalar');
  const direto = c.hooksAgy();
  const h = JSON.parse(direto)['kit-agentes'];
  const entradas = (ev) => h[ev].flatMap((x) => x.hooks || [x]);
  const base = path.dirname(c.hookAgy).replaceAll('\\', '/');
  const esperado = (ev, seg) => (WIN ? `call "${base}/hook.cmd" ${ev} ${seg}` : `sh "${base}/hook.sh" ${ev} ${seg}`);
  for (const [ev, seg] of [['PreToolUse', 25], ['PostToolUse', 85], ['PreInvocation', 10]]) {
    assert.deepEqual(entradas(ev).map((x) => x.command), [esperado(ev, seg)]);
  }
  for (const ev of ['SessionStart', 'Stop']) assert.deepEqual(entradas(ev).map((x) => x.command), [`node "${base}/hook.mjs"`]);
  for (const ev of Object.keys(h)) for (const x of entradas(ev)) assert.equal(x.type, 'command', ev);

  c.certo('servidor', 'ligar');
  assert.equal(c.hooksAgy(), direto);
});

// Comando do hooks.json instalado, rodado como o Antigravity roda, em um projeto sem kit.
function antigravity(t, c) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'projeto sem kit ção-'));
  t.after(() => { try { fs.rmSync(raiz, { recursive: true, force: true, maxRetries: 5 }); } catch { /* limpeza best-effort */ } });
  const { command } = JSON.parse(c.hooksAgy())['kit-agentes'].PreToolUse[0].hooks[0];
  const entrada = (CommandLine) => JSON.stringify({
    hookEventName: 'PreToolUse', conversationId: 'conversa-1', cwd: raiz, workspacePaths: [raiz], toolCall: { id: 'c1', name: 'run_command', args: { CommandLine } },
  });
  const executar = (bin, args, linha, extra = {}) => {
    const r = spawnSync(bin, args, { cwd: raiz, env: c.env, input: entrada(linha), encoding: 'utf8', windowsHide: true, timeout: 60000, ...extra });
    assert.equal(r.status, 0, `${r.error || ''}${r.stdout}${r.stderr}`);
    return JSON.parse(r.stdout);
  };
  return {
    direto: (linha) => executar(process.execPath, [c.hookAgy], linha),
    comando: (linha) => (WIN
      ? executar(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `"${command}"`], linha, { windowsVerbatimArguments: true })
      : executar('sh', ['-c', command], linha)),
  };
}

test('comando do Antigravity com servidor vivo: quem responde é o servidor, igual ao hook direto', LIMITE, async (t) => {
  const c = casa(t);
  const srv = ligar(c);
  const agy = antigravity(t, c);
  const direto = agy.direto('rm -rf x');
  assert.equal(direto.decision, 'deny');
  assert.ok(await saude(srv));
  // O servidor já carregou o hook; pelo node a chamada falharia.
  estragar(c.hookAgy);
  assert.deepEqual(agy.comando('rm -rf x'), direto);
});

test('comando do Antigravity sem servidor.on: o node direto dá a mesma resposta do servidor', LIMITE, async (t) => {
  const c = casa(t);
  const srv = ligar(c);
  const agy = antigravity(t, c);
  const doServidor = agy.comando('rm -rf x');
  assert.equal(doServidor.decision, 'deny');
  await parar(srv);
  assert.equal(fs.existsSync(c.on), false);
  assert.deepEqual(agy.comando('rm -rf x'), doServidor);
});

test('comando do Antigravity com servidor morto e servidor.on presente: deny, e a chamada seguinte vai pelo node', LIMITE, async (t) => {
  const c = casa(t);
  const srv = ligar(c);
  const agy = antigravity(t, c);
  const direto = agy.direto('git status');
  assert.notEqual(direto.decision, 'deny');
  const on = fs.readFileSync(c.on, 'utf8');
  await parar(srv);
  await esperar(() => !processoVivo(JSON.parse(on).pid), 'servidor sair');
  fs.writeFileSync(c.on, on);
  assert.equal(agy.comando('git status').decision, 'deny');
  assert.equal(fs.existsSync(c.on), false);
  assert.deepEqual(agy.comando('git status'), direto);
});
