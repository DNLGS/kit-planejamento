import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as pausa } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { tratar as tratarAntigravity } from '../adaptadores/antigravity/hook.mjs';
import { tratar as tratarClaude } from '../adaptadores/claude/hook.mjs';
import { lerConfig } from '../nucleo/config.mjs';
import { atualizar, lerEstado } from '../nucleo/estado.mjs';
import { projeto } from './apoio.mjs';

const HOOK_CLAUDE = path.resolve('adaptadores/claude/hook.mjs');
const HOOK_ANTIGRAVITY = path.resolve('adaptadores/antigravity/hook.mjs');
const LIMITE ={ timeout: 90000 };

// Importado dentro de cada teste: as premissas sobre os hooks são conferidas antes de o servidor entrar.
const servidorHooks = () => import('../nucleo/servidor-hooks.mjs');

const usar = (t, op) => {
  const p = projeto(op);
  t.after(p.fim);
  return p;
};

async function esperar(cond, oque, ms = 15000) {
  const fim = Date.now() + ms;
  while (!(await cond())) {
    if (Date.now() > fim) throw new Error(`não aconteceu a tempo: ${oque}`);
    await pausa(50);
  }
}

const portaLivre = () => new Promise((ok, erro) => {
  const s = net.createServer();
  s.once('error', erro);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); });
});

const portaFechada = (porta) => new Promise((ok) => {
  const s = net.connect(porta, '127.0.0.1');
  s.once('connect', () => { s.destroy(); ok(false); });
  s.once('error', () => ok(true));
});

// Casa própria do teste, com servidor.json em porta livre. No fim, falhando ou não, nenhum servidor fica de pé.
async function casa(t, { ativo = true } = {}) {
  const antes = { ...process.env };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-servidor-'));
  const kit = path.join(dir, '.kit-agentes');
  fs.mkdirSync(kit);
  const porta = await portaLivre();
  const token = randomBytes(32).toString('hex');
  fs.writeFileSync(path.join(kit, 'servidor.json'), JSON.stringify({ ativo, porta, token }));
  fs.writeFileSync(path.join(kit, 'instalado.json'), '{}');
  process.env.KIT_CASA = dir;
  delete process.env.CLAUDE_PROJECT_DIR;
  const c = { dir, kit, porta, token, on: path.join(kit, 'servidor.on'), fechar: null };
  t.after(async () => {
    try {
      if (c.fechar) await Promise.race([c.fechar(), pausa(5000, null, { ref: false })]);
      const m = await servidorHooks().catch(() => null);
      await m?.pararServidor();
      await esperar(() => portaFechada(porta), 'porta do servidor fechar');
    } finally {
      for (const k of ['KIT_CASA', 'CLAUDE_PROJECT_DIR', 'NODE_OPTIONS']) {
        if (antes[k] === undefined) delete process.env[k]; else process.env[k] = antes[k];
      }
      // O Windows segura a pasta até o processo sair; a casa de apoio.mjs é apagada inteira no exit.
      try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch { /* limpeza best-effort */ }
    }
  });
  return c;
}

async function subir(c, op) {
  const m = await servidorHooks();
  const s = await m.iniciarServidor(op);
  c.fechar = s.fechar;
  return { ...m, ...s };
}

// node:http porque o fetch não deixa trocar Host.
const pedir = (c, metodo, rota, corpo, headers = { 'x-kit-token': c.token }) => new Promise((ok, erro) => {
  const dados = corpo === undefined ? '' : Buffer.isBuffer(corpo) ? corpo : JSON.stringify(corpo);
  const req = http.request({
    host: '127.0.0.1', port: c.porta, path: rota, method: metodo, agent: false, timeout: 30000,
    headers: { ...(dados && { 'content-type': 'application/json', 'content-length': Buffer.byteLength(dados) }), ...headers },
  }, (res) => {
    let texto = '';
    res.setEncoding('utf8');
    res.on('data', (d) => { texto += d; });
    res.on('error', erro);
    res.on('end', () => {
      let json;
      try { json = JSON.parse(texto); } catch { /* recusa pode vir sem JSON */ }
      ok({ status: res.statusCode, json });
    });
  });
  req.on('timeout', () => req.destroy(new Error('servidor não respondeu')));
  req.on('error', erro);
  req.end(dados);
});

async function postar(c, ia, e) {
  const r = await pedir(c, 'POST', `/${ia}`, e);
  assert.equal(r.status, 200);
  return r.json;
}

const lerOn = (c) => JSON.parse(fs.readFileSync(c.on, 'utf8'));

function pidMorto() {
  const r = spawnSync(process.execPath, ['-e', ''], { windowsHide: true });
  assert.equal(r.status, 0);
  return r.pid;
}

const cairServidor = (c) => {
  const pid = pidMorto();
  fs.writeFileSync(c.on, JSON.stringify({ pid, desde: Date.now() - 60000 }));
  return pid;
};

// Todo hook.mjs aberto como filho deixa a marca e dorme `ms` antes de rodar. NODE_OPTIONS volta no after de casa().
function atrasarFilho(c, ms) {
  const marca = path.join(c.dir, 'filho.txt');
  const preload = path.join(c.dir, 'preload.mjs');
  fs.writeFileSync(preload, `import fs from 'node:fs';
if (/hook\\.mjs$/.test(process.argv[1] || '')) {
  fs.writeFileSync(${JSON.stringify(marca)}, '1');
  if (${ms}) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ${ms});
}
`);
  process.env.NODE_OPTIONS = `${process.env.NODE_OPTIONS || ''} --import ${pathToFileURL(preload).href}`.trim();
  return marca;
}

const claude = (p, tool_name, tool_input, extra = {}) => ({
  hook_event_name: 'PreToolUse', session_id: 'sessao-1', cwd: p.raiz, tool_name, tool_input, ...extra,
});
const antigravity = (p, name, args, extra = {}) => ({
  hookEventName: 'PreToolUse', conversationId: 'conversa-1', cwd: p.raiz, workspacePaths: [p.raiz], toolCall: { id: 'c1', name, args }, ...extra,
});
const decisaoClaude = (r) => r?.hookSpecificOutput?.permissionDecision;

const vincularNoEstado = (p, id) => atualizar(p.raiz, (e) => {
  e.agentes[id] = { agente: 'programador', task: 'T-012', ia: 'claude', inicio: Date.now() };
});

function rodarHook(arquivo, p, { entrada, args = [], env = {} }) {
  const r = spawnSync(process.execPath, [arquivo, ...args], {
    cwd: p.raiz, env: { ...process.env, ...env }, input: entrada === undefined ? '' : JSON.stringify(entrada), encoding: 'utf8', timeout: 60000, windowsHide: true,
  });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout ? JSON.parse(r.stdout) : null;
}

function arquivosDe(dir) {
  return fs.readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((d) => d.isFile())
    .map((d) => path.join(d.parentPath, d.name));
}

test('iniciarServidor: GET /saude com token responde ok e pid, e servidor.on tem o mesmo pid', LIMITE, async (t) => {
  const c = await casa(t);
  const s = await subir(c);
  assert.equal(s.porta, c.porta);
  assert.deepEqual(await pedir(c, 'GET', '/saude'), { status: 200, json: { ok: true, pid: process.pid } });
  assert.equal(lerOn(c).pid, process.pid);
});

const RECUSADOS = [
  ['sem token', () => ({})],
  ['token errado do mesmo tamanho', (c) => ({ 'x-kit-token': '0'.repeat(c.token.length) })],
  ['token errado de outro tamanho', () => ({ 'x-kit-token': 'x' })],
  ['Origin, mesmo com token', (c) => ({ 'x-kit-token': c.token, origin: `http://127.0.0.1:${c.porta}` })],
  ['Host estranho', (c) => ({ 'x-kit-token': c.token, host: `exemplo.com:${c.porta}` })],
  ['Host 127.0.0.1 com outra porta', (c) => ({ 'x-kit-token': c.token, host: '127.0.0.1:1' })],
];
for (const [nome, headers] of RECUSADOS) {
  test(`pedido com ${nome}: 403 em toda rota e o servidor continua de pé`, LIMITE, async (t) => {
    const c = await casa(t);
    const p = usar(t);
    await subir(c);
    const h = headers(c);
    assert.equal((await pedir(c, 'GET', '/saude', undefined, h)).status, 403);
    assert.equal((await pedir(c, 'POST', '/claude', claude(p, 'Read', { file_path: 'src/cte.mjs' }), h)).status, 403);
    assert.equal((await pedir(c, 'POST', '/antigravity', antigravity(p, 'view_file', { AbsolutePath: 'src/cte.mjs' }), h)).status, 403);
    assert.equal((await pedir(c, 'POST', '/parar', {}, h)).status, 403);
    assert.equal((await pedir(c, 'GET', '/saude')).status, 200);
  });
}

const IGUAIS = [
  ['leitura de src/cte.mjs liberada', ['Read', { file_path: 'src/cte.mjs' }], ['view_file', { AbsolutePath: 'src/cte.mjs' }], undefined],
  ['rm -rf x negado', ['Bash', { command: 'rm -rf x' }], ['run_command', { CommandLine: 'rm -rf x' }], 'deny'],
  ['leitura de .env negada', ['Read', { file_path: '.env' }], ['view_file', { AbsolutePath: '.env' }], 'deny'],
];
for (const [nome, noClaude, noAntigravity, decisao] of IGUAIS) {
  test(`POST /claude: ${nome}, igual a tratar`, LIMITE, async (t) => {
    const c = await casa(t);
    const p = usar(t);
    const e = claude(p, ...noClaude);
    const direto = tratarClaude(e);
    assert.equal(decisaoClaude(direto), decisao);
    const s = await subir(c);
    s.registrarSessao(e.session_id, p.raiz);
    assert.deepEqual(await postar(c, 'claude', e), direto ?? {});
  });

  test(`POST /antigravity: ${nome}, igual a tratar`, LIMITE, async (t) => {
    const c = await casa(t);
    const p = usar(t);
    const e = antigravity(p, ...noAntigravity);
    const direto = tratarAntigravity(e);
    assert.equal(direto.decision, decisao);
    await subir(c);
    assert.deepEqual(await postar(c, 'antigravity', e), direto);
  });
}

test('delegação de 2 s no filho: PreToolUse leve responde antes dela e em menos de 1 s', LIMITE, async (t) => {
  const c = await casa(t);
  const p = usar(t);
  const s = await subir(c);
  s.registrarSessao('sessao-1', p.raiz);
  const marca = atrasarFilho(c, 2000);
  let terminou = false;
  const delegacao = postar(c, 'claude', claude(p, 'Agent', { subagent_type: 'programador', prompt: 'TASK: T-012' }))
    .then((r) => { terminou = true; return r; });
  delegacao.catch(() => {}); // conferida no await abaixo
  await esperar(() => fs.existsSync(marca), 'filho da delegação abrir');
  const inicio = performance.now();
  const leve = await postar(c, 'claude', claude(p, 'Bash', { command: 'rm -rf x' }));
  const levou = performance.now() - inicio;
  assert.equal(decisaoClaude(leve), 'deny');
  assert.equal(terminou, false);
  assert.ok(levou < 1000, `levou ${Math.round(levou)} ms`);
  assert.ok(decisaoClaude(await delegacao), 'a delegação devolve a decisão do filho');
});

test('CLAUDE_PROJECT_DIR de outro projeto no ambiente do servidor: vale o projeto da sessão', LIMITE, async (t) => {
  const c = await casa(t);
  const certo = usar(t);
  const outro = usar(t);
  // Subagente vinculado de verdade no projeto certo; no outro ele não existe.
  const d = tratarClaude(claude(certo, 'Agent', { subagent_type: 'programador', prompt: 'TASK: T-012' }));
  const prompt = d?.hookSpecificOutput?.updatedInput?.prompt;
  assert.ok(prompt, JSON.stringify(d));
  const transcricao = path.join(c.dir, 'agent-sub-1.jsonl');
  fs.writeFileSync(transcricao, `${JSON.stringify({ type: 'user', message: { role: 'user', content: prompt } })}\n`);
  const e = claude(certo, 'Read', { file_path: 'src/cte.mjs' }, { agent_id: 'sub-1', agent_type: 'programador', agent_transcript_path: transcricao });
  assert.equal(tratarClaude(e), null);
  process.env.CLAUDE_PROJECT_DIR = outro.raiz;
  assert.equal(decisaoClaude(tratarClaude(e)), 'deny', 'premissa: com o outro projeto a resposta seria outra');

  const s = await subir(c);
  s.registrarSessao(e.session_id, certo.raiz);
  assert.deepEqual(await postar(c, 'claude', e), {});
});

test('subagente vinculado mas com sessão sem registro: deny pedindo nova mensagem do usuário', LIMITE, async (t) => {
  const c = await casa(t);
  const p = usar(t);
  vincularNoEstado(p, 'sub-1');
  await subir(c);
  const r = await postar(c, 'claude', claude(p, 'Read', { file_path: 'src/cte.mjs' }, { session_id: 'nunca-vista', agent_id: 'sub-1', agent_type: 'programador' }));
  assert.equal(decisaoClaude(r), 'deny');
  assert.match(r.hookSpecificOutput.permissionDecisionReason, /mensagem/i);
});

test('erro interno no Claude: subagente recebe deny, principal recebe {}', LIMITE, async (t) => {
  const c = await casa(t);
  const p = usar(t);
  vincularNoEstado(p, 'sub-1');
  const principal = claude(p, 'Read', { file_path: 123 });
  const sub = { ...principal, agent_id: 'sub-1', agent_type: 'programador' };
  assert.throws(() => tratarClaude(principal), TypeError);
  assert.throws(() => tratarClaude(sub), TypeError);
  const s = await subir(c);
  s.registrarSessao('sessao-1', p.raiz);
  const r = await postar(c, 'claude', sub);
  assert.equal(decisaoClaude(r), 'deny');
  assert.match(r.hookSpecificOutput.permissionDecisionReason, /erro interno/);
  assert.deepEqual(await postar(c, 'claude', principal), {});
});

test('erro interno no Antigravity: subagente recebe deny, principal recebe {}', LIMITE, async (t) => {
  const c = await casa(t);
  const p = usar(t);
  vincularNoEstado(p, 'sub-1');
  const principal = antigravity(p, 'view_file', { AbsolutePath: 123 });
  const sub = { ...principal, conversationId: 'sub-1' };
  assert.throws(() => tratarAntigravity(principal), TypeError);
  assert.throws(() => tratarAntigravity(sub), TypeError);
  await subir(c);
  const r = await postar(c, 'antigravity', sub);
  assert.equal(r.decision, 'deny');
  assert.match(r.reason, /erro interno/);
  assert.deepEqual(await postar(c, 'antigravity', principal), {});
});

test('instalado.json tocado: responde pelo filho e depois encerra, sem servidor.on', LIMITE, async (t) => {
  const c = await casa(t);
  const p = usar(t);
  const s = await subir(c);
  s.registrarSessao('sessao-1', p.raiz);
  const marca = atrasarFilho(c, 0);
  const e = claude(p, 'Bash', { command: 'rm -rf x' });
  assert.equal(decisaoClaude(await postar(c, 'claude', e)), 'deny');
  assert.equal(fs.existsSync(marca), false, 'sem mudança, o pedido leve não abre filho');
  const depois = new Date(Date.now() + 60000);
  fs.utimesSync(path.join(c.kit, 'instalado.json'), depois, depois);
  assert.equal(decisaoClaude(await postar(c, 'claude', e)), 'deny');
  assert.equal(fs.existsSync(marca), true, 'código novo: o pedido foi atendido pelo filho');
  await esperar(() => portaFechada(c.porta), 'servidor encerrar');
  await esperar(() => !fs.existsSync(c.on), 'servidor.on sumir');
});

test('ociosoMs curto: encerra sozinho e apaga servidor.on', LIMITE, async (t) => {
  const c = await casa(t);
  await subir(c, { ociosoMs: 300 });
  await esperar(() => portaFechada(c.porta), 'servidor encerrar por ocioso');
  await esperar(() => !fs.existsSync(c.on), 'servidor.on sumir');
});

test('dois garantirServidor ao mesmo tempo: um só servidor, com o pid de servidor.on', LIMITE, async (t) => {
  const c = await casa(t);
  const { garantirServidor } = await servidorHooks();
  const r = await Promise.all([garantirServidor({ esperaMs: 20000 }), garantirServidor({ esperaMs: 20000 })]);
  assert.ok(r.every((x) => ['voltou', 'vivo'].includes(x)), r.join());
  const { json } = await pedir(c, 'GET', '/saude');
  assert.notEqual(json.pid, process.pid);
  assert.equal(lerOn(c).pid, json.pid);
  // O que perdeu a porta pode sair só agora: não leva junto o servidor.on do outro.
  await pausa(1500);
  assert.equal((await pedir(c, 'GET', '/saude')).json.pid, json.pid);
  assert.equal(lerOn(c).pid, json.pid);
  assert.equal(await garantirServidor(), 'vivo');
});

test('servidor.on de pid morto: garantirServidor devolve "voltou" e grava o pid novo', LIMITE, async (t) => {
  const c = await casa(t);
  cairServidor(c);
  const { garantirServidor } = await servidorHooks();
  assert.equal(await garantirServidor({ esperaMs: 20000 }), 'voltou');
  assert.equal(lerOn(c).pid, (await pedir(c, 'GET', '/saude')).json.pid);
});

test('garantirServidor com ativo: false devolve "desligado" e não abre nada', LIMITE, async (t) => {
  const c = await casa(t, { ativo: false });
  const { garantirServidor } = await servidorHooks();
  assert.equal(await garantirServidor(), 'desligado');
  assert.equal(await portaFechada(c.porta), true);
  assert.equal(fs.existsSync(c.on), false);
});

test('hook do Antigravity com entrada vazia e PreToolUse: deny e apaga servidor.on de servidor caído', LIMITE, async (t) => {
  const c = await casa(t);
  const p = usar(t);
  cairServidor(c);
  const r = rodarHook(HOOK_ANTIGRAVITY, p, { args: ['PreToolUse'] });
  assert.equal(r.decision, 'deny');
  assert.match(r.reason, /repita|repetir|de novo|novamente/i);
  assert.equal(fs.existsSync(c.on), false);
});

test('hook do Antigravity com entrada vazia e Stop: { decision: "allow" }', LIMITE, async (t) => {
  await casa(t);
  const p = usar(t);
  assert.deepEqual(rodarHook(HOOK_ANTIGRAVITY, p, { args: ['Stop'] }), { decision: 'allow' });
});

test('ehLeve no Claude: só o que não delega, não formata na hora e não é de subagente sem vínculo', LIMITE, async (t) => {
  await casa(t);
  const p = usar(t);
  const naHora = usar(t, { config: { formatarEmLote: false, comandos: { test: 'npm test', format: 'npm run format' } } });
  const semFormat = usar(t, { config: { formatarEmLote: false } });
  vincularNoEstado(p, 'sub-1');
  const { ehLeve } = await servidorHooks();
  const ler = { file_path: 'src/cte.mjs' };
  const depois = { hook_event_name: 'PostToolUse' };
  const casos = [
    [true, 'PreToolUse Read do principal', claude(p, 'Read', ler)],
    [true, 'PreToolUse Read de subagente vinculado', claude(p, 'Read', ler, { agent_id: 'sub-1', agent_type: 'programador' })],
    [false, 'PreToolUse Read de subagente sem vínculo', claude(p, 'Read', ler, { agent_id: 'sub-2', agent_type: 'programador' })],
    [false, 'PreToolUse Agent', claude(p, 'Agent', { prompt: 'x' })],
    [false, 'PreToolUse Task', claude(p, 'Task', { prompt: 'x' })],
    [true, 'PostToolUse Edit com formatação em lote', claude(p, 'Edit', ler, depois)],
    [false, 'PostToolUse Edit que formata na hora', claude(naHora, 'Edit', ler, depois), naHora],
    [true, 'PostToolUse Edit sem comando de formatação', claude(semFormat, 'Edit', ler, depois), semFormat],
    [false, 'PostToolUse Agent', claude(p, 'Agent', {}, depois)],
    [false, 'PostToolUse Task', claude(p, 'Task', {}, depois)],
    ...['SessionStart', 'UserPromptSubmit', 'Stop', 'SubagentStop'].map((ev) => [false, ev, { hook_event_name: ev, session_id: 'sessao-1', cwd: p.raiz }]),
  ];
  for (const [esperado, nome, e, proj = p] of casos) assert.equal(ehLeve('claude', e, lerConfig(proj.raiz)), esperado, nome);
});

test('ehLeve no Antigravity: só o que não delega, não formata na hora e não é de subagente sem vínculo', LIMITE, async (t) => {
  await casa(t);
  const p = usar(t);
  const naHora = usar(t, { config: { formatarEmLote: false, comandos: { test: 'npm test', format: 'npm run format' } } });
  vincularNoEstado(p, 'sub-1');
  const { ehLeve } = await servidorHooks();
  const ler = { AbsolutePath: 'src/cte.mjs' };
  const depois = { hookEventName: 'PostToolUse' };
  const evento = (hookEventName, extra) => ({ hookEventName, conversationId: 'conversa-1', cwd: p.raiz, workspacePaths: [p.raiz], ...extra });
  const casos = [
    [true, 'PreToolUse view_file do principal', antigravity(p, 'view_file', ler)],
    [true, 'PreToolUse view_file de subagente vinculado', antigravity(p, 'view_file', ler, { conversationId: 'sub-1' })],
    [false, 'PreToolUse view_file de subagente sem vínculo', antigravity(p, 'view_file', ler, { conversationId: 'sub-2', lastUserInput: '[kit:0123abcd]\nTASK: T-012' })],
    [false, 'PreToolUse invoke_subagent', antigravity(p, 'invoke_subagent', { Prompt: 'x' })],
    [true, 'PostToolUse edit_file com formatação em lote', antigravity(p, 'edit_file', { Path: 'src/cte.mjs' }, depois)],
    [false, 'PostToolUse edit_file que formata na hora', antigravity(naHora, 'edit_file', { Path: 'src/cte.mjs' }, depois), naHora],
    [false, 'PostToolUse send_message', antigravity(p, 'send_message', { Message: 'x' }, depois)],
    [true, 'PreInvocation 1', evento('PreInvocation', { invocationNum: 1 })],
    [false, 'PreInvocation 0', evento('PreInvocation', { invocationNum: 0 })],
    [false, 'SessionStart', evento('SessionStart')],
    [false, 'Stop', evento('Stop')],
  ];
  for (const [esperado, nome, e, proj = p] of casos) assert.equal(ehLeve('antigravity', e, lerConfig(proj.raiz)), esperado, nome);
});

test('registrarSessao: id com ../ não grava fora de sessoes/, e id normal volta em projetoDaSessao', LIMITE, async (t) => {
  const c = await casa(t);
  const p = usar(t);
  const { registrarSessao, projetoDaSessao } = await servidorHooks();
  const sessoes = path.join(c.kit, 'sessoes') + path.sep;
  const fora = () => arquivosDe(c.dir).filter((f) => !f.startsWith(sessoes)).sort();
  const antes = fora();
  for (const id of ['../fora', '../../fora', '..\\fora', 'a/../../fora']) {
    try { registrarSessao(id, p.raiz); } catch { /* recusar lançando também serve: o que importa é não gravar */ }
  }
  assert.deepEqual(fora(), antes);
  registrarSessao('sessao-ok', p.raiz);
  assert.equal(path.resolve(projetoDaSessao('sessao-ok')), path.resolve(p.raiz));
});

test('token não aparece em erros.log, atividade nem outro arquivo do kit depois de recusa e erro interno', LIMITE, async (t) => {
  const c = await casa(t);
  const p = usar(t);
  const s = await subir(c);
  s.registrarSessao('sessao-1', p.raiz);
  await pedir(c, 'GET', '/saude', undefined, { 'x-kit-token': c.token, host: 'exemplo.com' });
  assert.deepEqual(await postar(c, 'claude', claude(p, 'Read', { file_path: 123 })), {});
  assert.equal(fs.existsSync(path.join(p.raiz, '.kit', 'erros.log')), true, 'o erro foi registrado');
  const comToken = [...arquivosDe(c.dir), ...arquivosDe(path.join(p.raiz, '.kit'))]
    .filter((f) => path.basename(f) !== 'servidor.json' && fs.readFileSync(f, 'utf8').includes(c.token));
  assert.deepEqual(comToken, []);
});

test('hook do Claude, SessionStart: registra a sessão e sobe o servidor', LIMITE, async (t) => {
  const c = await casa(t);
  const p = usar(t);
  rodarHook(HOOK_CLAUDE, p, {
    entrada: { hook_event_name: 'SessionStart', session_id: 'sessao-nova', cwd: p.raiz, source: 'startup' }, env: { CLAUDE_PROJECT_DIR: p.raiz },
  });
  const { projetoDaSessao } = await servidorHooks();
  assert.equal(path.resolve(projetoDaSessao('sessao-nova')), path.resolve(p.raiz));
  assert.equal((await pedir(c, 'GET', '/saude')).status, 200);
});

test('hook do Claude, Stop com servidor caído: decision block falando da ferramenta bloqueada', LIMITE, async (t) => {
  const c = await casa(t);
  const p = usar(t);
  cairServidor(c);
  assert.equal(lerEstado(p.raiz).testes, null, 'premissa: nada editado, só o servidor pode bloquear');
  const r = rodarHook(HOOK_CLAUDE, p, {
    entrada: { hook_event_name: 'Stop', session_id: 'sessao-1', cwd: p.raiz }, env: { CLAUDE_PROJECT_DIR: p.raiz },
  });
  assert.equal(r?.decision, 'block');
  assert.match(r.reason, /ferramenta/i);
  assert.equal((await pedir(c, 'GET', '/saude')).status, 200);
});

// Projeto que não usa o kit: as regras de segurança valem do mesmo jeito.
function pastaSemKit(t) {
  const raiz = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sem-kit-')));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true, maxRetries: 3 }));
  fs.writeFileSync(path.join(raiz, 'leia.txt'), 'texto\n');
  fs.writeFileSync(path.join(raiz, '.env'), 'SEGREDO=1\n');
  return { raiz };
}

// Roda `codigo` no começo de todo processo Node cujo script seja `script`. NODE_OPTIONS volta no after de casa().
function preCarregar(c, script, codigo) {
  const preload = path.join(c.dir, 'preload.mjs');
  fs.writeFileSync(preload, `import fs from 'node:fs';
if ((process.argv[1] || '').endsWith(${JSON.stringify(script)})) {
  ${codigo}
}
`);
  process.env.NODE_OPTIONS = `${process.env.NODE_OPTIONS || ''} --import ${pathToFileURL(preload).href}`.trim();
}

for (const [nome, ferramenta, args] of [
  ['rm -rf x', 'run_command', { CommandLine: 'rm -rf x' }],
  ['leitura de .env', 'view_file', { AbsolutePath: '.env' }],
]) {
  test(`pasta sem .kit, POST /antigravity: ${nome} negado, igual a tratar`, LIMITE, async (t) => {
    const c = await casa(t);
    const e = antigravity(pastaSemKit(t), ferramenta, args);
    const direto = tratarAntigravity(e);
    assert.equal(direto.decision, 'deny');
    await subir(c);
    assert.deepEqual(await postar(c, 'antigravity', e), direto);
  });
}

test('pasta sem .kit, POST /claude: Read de subagente com sessão registrada liberado, igual a tratar', LIMITE, async (t) => {
  const c = await casa(t);
  const p = pastaSemKit(t);
  const e = claude(p, 'Read', { file_path: 'leia.txt' }, { agent_id: 'sub-1', agent_type: 'programador' });
  assert.equal(tratarClaude(e), null);
  const s = await subir(c);
  s.registrarSessao(e.session_id, p.raiz);
  assert.deepEqual(await postar(c, 'claude', e), {});
});

test('POST /antigravity PreToolUse sem cwd e sem workspacePaths: deny falando do projeto', LIMITE, async (t) => {
  const c = await casa(t);
  const p = usar(t);
  await subir(c);
  const r = await postar(c, 'antigravity', antigravity(p, 'view_file', { AbsolutePath: 'src/cte.mjs' }, { cwd: undefined, workspacePaths: undefined }));
  assert.equal(r.decision, 'deny');
  assert.match(r.reason, /projeto/i);
});

test('servidor vivo com servidor.on apagado: garantirServidor devolve "vivo" e regrava o pid do /saude', LIMITE, async (t) => {
  const c = await casa(t);
  const s = await subir(c);
  fs.rmSync(c.on);
  assert.equal(await s.garantirServidor(), 'vivo');
  assert.equal(fs.existsSync(c.on), true, 'servidor.on voltou');
  assert.equal(lerOn(c).pid, (await pedir(c, 'GET', '/saude')).json.pid);
});

const EDICOES = [
  ['claude', (p, arquivo) => claude(p, 'Edit', { file_path: arquivo }, { hook_event_name: 'PostToolUse' })],
  ['antigravity', (p, arquivo) => antigravity(p, 'edit_file', { Path: arquivo }, { hookEventName: 'PostToolUse' })],
];
for (const [ia, editar] of EDICOES) {
  test(`ehLeve no ${ia}, PostToolUse de edição: arquivo fora de cfg.raiz false, dentro true`, LIMITE, async (t) => {
    await casa(t);
    const p = usar(t);
    // Este formata na hora: a configuração que vale é a do arquivo editado, não a da sessão.
    const outro = usar(t, { config: { formatarEmLote: false, comandos: { test: 'npm test', format: 'npm run format' } } });
    const { ehLeve } = await servidorHooks();
    const cfg = lerConfig(p.raiz);
    assert.equal(ehLeve(ia, editar(p, path.join(p.raiz, 'src', 'cte.mjs')), cfg), true, 'dentro');
    assert.equal(ehLeve(ia, editar(p, path.join(outro.raiz, 'src', 'cte.mjs')), cfg), false, 'fora');
  });
}

for (const [nome, corpo, status] of [
  ['com JSON inválido', () => Buffer.from('{"a":'), 400],
  // Um byte acima do limite: o servidor lê tudo antes de recusar, e a resposta não se perde num reset.
  ['acima de 50 MB', () => Buffer.alloc(50 * 1024 * 1024 + 1, ' '), 413],
]) {
  test(`corpo ${nome}: ${status} e o servidor continua de pé`, LIMITE, async (t) => {
    const c = await casa(t);
    await subir(c);
    assert.equal((await pedir(c, 'POST', '/claude', corpo())).status, status);
    assert.equal((await pedir(c, 'GET', '/saude')).status, 200);
  });
}

for (const [nome, saida] of [
  ['responde lixo', "fs.writeSync(1, 'isto não é JSON'); process.exit(0);"],
  ['sai com código 1', 'process.exit(1);'],
]) {
  test(`filho que ${nome}: subagente do Claude ainda sem vínculo recebe deny`, LIMITE, async (t) => {
    const c = await casa(t);
    const p = usar(t);
    const s = await subir(c);
    s.registrarSessao('sessao-1', p.raiz);
    const marca = path.join(c.dir, 'filho.txt');
    preCarregar(c, 'hook.mjs', `fs.writeFileSync(${JSON.stringify(marca)}, '1'); ${saida}`);
    const r = await postar(c, 'claude', claude(p, 'Read', { file_path: 'src/cte.mjs' }, { agent_id: 'sub-novo', agent_type: 'programador' }));
    assert.equal(fs.existsSync(marca), true, 'premissa: o pedido foi para o filho');
    assert.equal(decisaoClaude(r), 'deny');
  });
}

test('garantirServidor: o processo aberto não herda CLAUDE*, X_TOKEN nem X_API_KEY', LIMITE, async (t) => {
  const c = await casa(t);
  const segredos = ['CLAUDE_KIT_TESTE', 'X_TOKEN', 'X_API_KEY'];
  t.after(() => { for (const k of segredos) delete process.env[k]; });
  for (const k of segredos) process.env[k] = 'valor';
  const arquivo = path.join(c.dir, 'ambiente.json');
  preCarregar(c, 'servidor-hooks.mjs', `fs.writeFileSync(${JSON.stringify(arquivo)}, JSON.stringify(Object.keys(process.env)));`);
  const { garantirServidor } = await servidorHooks();
  assert.equal(await garantirServidor({ esperaMs: 20000 }), 'voltou');
  const chaves = JSON.parse(fs.readFileSync(arquivo, 'utf8'));
  assert.ok(chaves.includes('KIT_CASA'), 'premissa: o resto do ambiente chegou');
  assert.deepEqual(chaves.filter((k) => /^CLAUDE/i.test(k) || segredos.includes(k)), []);
});
