// Servidor local dos hooks: um processo em 127.0.0.1 responde ao Claude e ao Antigravity com as mesmas regras do hook direto.
// Só o que é rápido roda aqui dentro (ehLeve). O resto vai para um processo filho, para não atrasar os outros pedidos.
// O hook direto também usa este arquivo: node:http e os hook.mjs só entram em iniciarServidor.
import { execFile, spawn } from 'node:child_process';
import { createHash, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as pausa } from 'node:timers/promises';
import { INSTALADO, lerConfig } from './config.mjs';
import { lerEstado } from './estado.mjs';
import { registrarErro } from './melhorias.mjs';

const HOST = '127.0.0.1';
const MAX_CORPO = 50 * 1024 * 1024;
const LIMITE_FILHO = 30 * 60e3;
const OCIOSO_SUAVE = 30 * 60e3;
const MARCA = /\[kit:[0-9a-f]{8}\]/;

const arquivoOn = () => path.join(INSTALADO(), 'servidor.on');

export function lerServidor() {
  try {
    const { ativo, porta, token } = JSON.parse(fs.readFileSync(path.join(INSTALADO(), 'servidor.json'), 'utf8'));
    return Number.isInteger(porta) && typeof token === 'string' && token ? { ativo: Boolean(ativo), porta, token } : null;
  } catch {
    return null;
  }
}

function pidDe(on) {
  try { return JSON.parse(fs.readFileSync(on, 'utf8')).pid; } catch { return undefined; }
}

// Só apaga se ainda for do pid esperado: outro servidor pode ter subido no meio.
function apagarOn(on, pid) {
  if (pidDe(on) !== pid) return;
  try { fs.rmSync(on, { force: true }); } catch { /* preso por outro leitor: garantirServidor confere pelo /saude, não pelo arquivo */ }
}

// O id vem de fora: o hash nunca sai da pasta e não junta dois ids diferentes.
const arquivoSessao = (sessao) => path.join(INSTALADO(), 'sessoes', `${createHash('sha256').update(String(sessao)).digest('hex')}.json`);

export function registrarSessao(sessao, projeto) {
  if (!sessao || !projeto || projetoDaSessao(sessao) === projeto) return;
  const f = arquivoSessao(sessao);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify({ projeto }));
}

export function projetoDaSessao(sessao) {
  if (!sessao) return '';
  try { return String(JSON.parse(fs.readFileSync(arquivoSessao(sessao), 'utf8')).projeto || ''); } catch { return ''; }
}

// No Antigravity nada diz que a conversa é de subagente: quem denuncia é a marca do despacho no pedido ou na transcrição.
// Marca citada na conversa principal só a manda para o filho: mais lento, nunca mais permissivo.
function temMarca(e) {
  if (MARCA.test(String(e.lastUserInput || ''))) return true;
  const arquivo = String(e.transcriptPath || '');
  for (const f of new Set([arquivo.replace(/transcript\.jsonl$/i, 'transcript_full.jsonl'), arquivo])) {
    try { return MARCA.test(fs.readFileSync(f, 'utf8').slice(0, 200000)); } catch { /* tenta o outro */ }
  }
  return false;
}

// Vincular espera a transcrição e trava o estado: não pode acontecer dentro do servidor.
function subSemVinculo(ia, e, cfg) {
  const id = ia === 'claude' ? e.agent_id : e.conversationId;
  if (!cfg.ativo || !id || lerEstado(cfg.principal).agentes[id]) return false;
  return ia === 'claude' || temMarca(e);
}

const dirDoEvento = (ia, e) => e.cwd || (ia === 'antigravity' ? e.workspacePaths?.[0] : '') || '';

// Depois de editar vale a configuração do projeto do arquivo, que pode formatar na hora. Vale para qualquer ferramenta com
// arquivo, para não repetir aqui a lista das que editam. path.relative não diferencia maiúsculas no Windows.
function arquivoFora(ia, e, cfg) {
  const a = (ia === 'claude' ? e.tool_input : e.toolCall?.args) || {};
  const arquivos = (ia === 'claude' ? [a.file_path, a.notebook_path] : [a.Path, a.TargetFile, a.AbsolutePath, a.File, a.path]).filter(Boolean);
  return arquivos.some((f) => {
    const dir = dirDoEvento(ia, e);
    if (!cfg.raiz || (!dir && !path.isAbsolute(String(f)))) return true;
    const rel = path.relative(cfg.raiz, path.resolve(dir, String(f)));
    return rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel);
  });
}

export function ehLeve(ia, e, cfg) {
  const evento = ia === 'claude' ? e.hook_event_name : e.hookEventName;
  const ferramenta = ia === 'claude' ? e.tool_name : e.toolCall?.name;
  if (evento === 'PreToolUse') return !['Agent', 'Task', 'invoke_subagent'].includes(ferramenta) && !subSemVinculo(ia, e, cfg);
  if (evento === 'PostToolUse') {
    if (['Agent', 'Task', 'send_message'].includes(ferramenta)) return false;
    if ((cfg.formatarEmLote === false && cfg.comandos?.format) || arquivoFora(ia, e, cfg)) return false;
    return ia === 'claude' || !subSemVinculo(ia, e, cfg);
  }
  if (evento === 'PreInvocation') return Number(e.invocationNum || 0) !== 0 && !subSemVinculo(ia, e, cfg);
  return false;
}

// Mesma entrada no hook.mjs direto. O erro sai sem o objeto do Node, que carrega a linha de comando.
function peloFilho(ia, e, projeto) {
  const env = { ...process.env };
  delete env.CLAUDE_PROJECT_DIR;
  if (projeto) env.CLAUDE_PROJECT_DIR = projeto;
  const hook = path.join(import.meta.dirname, '..', 'adaptadores', ia, 'hook.mjs');
  return new Promise((ok, falha) => {
    const filho = execFile(process.execPath, [hook], { env, windowsHide: true, timeout: LIMITE_FILHO, maxBuffer: MAX_CORPO, encoding: 'utf8' }, (erro, saida) => {
      if (erro) return falha(new Error(`o processo do hook falhou (${erro.killed ? 'tempo esgotado' : erro.code ?? erro.signal})`));
      // O hook do Claude fica calado quando não tem o que dizer; o do Antigravity sempre responde.
      if (!saida.trim() && ia === 'claude') return ok(null);
      try { ok(JSON.parse(saida)); } catch { falha(new Error('o processo do hook respondeu JSON inválido')); }
    });
    filho.stdin?.on('error', () => { /* o filho saiu antes de ler: o callback acima já trata */ });
    filho.stdin?.end(JSON.stringify(e));
  });
}

async function lerCorpo(req) {
  const partes = [];
  let total = 0;
  for await (const c of req.iterator({ destroyOnReturn: false })) {
    total += c.length;
    if (total > MAX_CORPO) throw Object.assign(new Error('corpo grande demais'), { status: 413 });
    partes.push(c);
  }
  let e;
  try { e = JSON.parse(Buffer.concat(partes).toString('utf8')); } catch { /* recusado abaixo */ }
  if (!e || typeof e !== 'object') throw Object.assign(new Error('JSON inválido'), { status: 400 });
  return e;
}

export async function iniciarServidor({ ociosoMs = 12 * 3600e3 } = {}) {
  const s = lerServidor();
  if (!s) throw new Error('servidor.json ausente ou inválido');
  const on = arquivoOn();
  const instalado = path.join(INSTALADO(), 'instalado.json');
  const versao = () => { try { return fs.statSync(instalado).mtimeMs; } catch { return 0; } };
  const versaoAoSubir = versao(); // antes dos imports: instalação no meio deles também conta como código novo
  const { default: http } = await import('node:http');
  const hooks = { claude: await import('../adaptadores/claude/hook.mjs'), antigravity: await import('../adaptadores/antigravity/hook.mjs') };
  const token = Buffer.from(s.token);
  let limite = ociosoMs;
  let emCurso = 0;
  let timer;
  let fim;

  const fechar = () => {
    fim ??= new Promise((ok) => {
      clearTimeout(timer);
      // Antes de soltar a porta: depois dela outro servidor já pode ter gravado o dele.
      apagarOn(on, process.pid);
      server.close(() => ok());
    });
    return fim;
  };
  const armar = () => {
    clearTimeout(timer);
    if (fim) return;
    timer = setTimeout(() => (emCurso ? armar() : fechar()), limite);
    timer.unref();
  };

  const autorizado = (req) => {
    const recebido = Buffer.from(String(req.headers['x-kit-token'] || ''));
    return recebido.length === token.length && timingSafeEqual(recebido, token)
      && req.headers.host === `${HOST}:${s.porta}` && req.headers.origin === undefined;
  };

  const atender = async (ia, e, codigoNovo) => {
    const hook = hooks[ia];
    try {
      let projeto;
      if (ia === 'claude') {
        projeto = projetoDaSessao(e.session_id);
        // Sem o projeto certo não há como saber o escopo do subagente.
        if (!projeto && e.agent_id && e.hook_event_name === 'PreToolUse') {
          return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: '[kit] sessão sem projeto registrado. Devolva ao orquestrador: o usuário precisa enviar uma nova mensagem para registrar a sessão' } };
        }
        projeto ||= e.cwd;
      } else if (!dirDoEvento(ia, e)) {
        // O hook direto cairia no process.cwd(), que aqui é a pasta do kit e não o projeto.
        if (e.hookEventName === 'PreToolUse') return { decision: 'deny', reason: '[kit] a chamada veio sem a pasta do projeto (cwd ou workspacePaths). Abra a pasta do projeto no Antigravity e repita' };
        return e.hookEventName === 'Stop' ? { decision: 'allow' } : {};
      }
      const leve = !codigoNovo && ehLeve(ia, e, hook.configDe(e, { projeto }));
      return (leve ? hook.tratar(e, { projeto }) : await peloFilho(ia, e, projeto)) ?? {};
    } catch (erro) {
      return hook.falhar(e, erro) ?? {};
    }
  };

  const server = http.createServer(async (req, res) => {
    const responder = (status, dados) => {
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', connection: 'close' });
      res.end(JSON.stringify(dados));
    };
    if (!autorizado(req)) return responder(403, { erro: 'recusado' });
    emCurso++;
    res.once('close', () => { emCurso--; armar(); });
    armar();
    try {
      const rota = `${req.method} ${req.url}`;
      if (rota === 'GET /saude') return responder(200, { ok: true, pid: process.pid });
      if (rota === 'POST /parar') {
        const { suave } = await lerCorpo(req);
        if (suave) limite = Math.min(limite, OCIOSO_SUAVE);
        else res.once('close', fechar);
        return responder(200, { ok: true });
      }
      if (rota === 'POST /claude' || rota === 'POST /antigravity') {
        const e = await lerCorpo(req);
        const codigoNovo = versao() !== versaoAoSubir;
        if (codigoNovo) res.once('close', fechar);
        return responder(200, await atender(req.url.slice(1), e, codigoNovo));
      }
      responder(404, { erro: 'não encontrado' });
    } catch (erro) {
      if (!res.headersSent) responder(erro.status || 500, { erro: erro.status ? erro.message : 'erro interno' });
    }
  });

  await new Promise((ok, falha) => {
    server.once('error', falha);
    server.listen(s.porta, HOST, () => { server.off('error', falha); ok(); });
  });
  try {
    fs.writeFileSync(on, JSON.stringify({ pid: process.pid, desde: Date.now() }));
  } catch (erro) {
    await fechar();
    throw erro;
  }
  armar();
  return { porta: s.porta, fechar };
}

const chamar = (s, rota, op = {}) => fetch(`http://${HOST}:${s.porta}${rota}`, { ...op, headers: { 'x-kit-token': s.token }, signal: AbortSignal.timeout(1500) });

// pid de quem responde, ou 0.
async function saude(s) {
  try {
    const r = await chamar(s, '/saude');
    const j = await r.json();
    return r.ok && j.ok === true ? j.pid : 0;
  } catch {
    return 0;
  }
}

// O servidor não chama modelo nenhum: sobe sem o ambiente da IA que o abriu e sem chaves.
const ambienteLimpo = () => Object.fromEntries(Object.entries(process.env)
  .filter(([k]) => !/^(CLAUDE|ANTIGRAVITY|OPENCODE)|_(API_KEY|TOKEN)$/i.test(k)));

// Regrava servidor.on se ele sumiu ou é de outro pid. false: o servidor encerrou no meio e o arquivo não ficou órfão.
async function anunciar(s, pid) {
  const on = arquivoOn();
  if (pidDe(on) === pid) return true;
  fs.writeFileSync(on, JSON.stringify({ pid, desde: Date.now() }));
  // Ao encerrar ele apaga o arquivo e já para de escutar: se ainda responde, apaga este também quando sair.
  if (await saude(s) === pid) return true;
  apagarOn(on, pid);
  return false;
}

export async function garantirServidor({ esperaMs = 5000 } = {}) {
  const s = lerServidor();
  if (!s?.ativo) return 'desligado';
  const antes = pidDe(arquivoOn());
  const vivo = await saude(s);
  if (vivo && await anunciar(s, vivo)) return 'vivo';
  const filho = spawn(process.execPath, [import.meta.filename], { cwd: INSTALADO(), env: ambienteLimpo(), detached: true, stdio: 'ignore', windowsHide: true });
  filho.on('error', () => { /* não abriu: o /saude não responde e sai 'falhou' */ });
  filho.unref();
  const fim = Date.now() + esperaMs;
  while (Date.now() < fim) {
    await pausa(100);
    const pid = await saude(s);
    // Mesmo pid de antes: não tinha caído, só demorou a responder.
    if (pid && await anunciar(s, pid)) return [antes, vivo].includes(pid) ? 'vivo' : 'voltou';
  }
  return 'falhou';
}

// Servidor que não responde deixa de ser anunciado: sem servidor.on, a próxima chamada vai pelo hook direto.
export async function esquecerServidorCaido() {
  const on = arquivoOn();
  const pid = pidDe(on);
  const s = lerServidor();
  if (!s || !(await saude(s))) apagarOn(on, pid);
}

export async function pararServidor({ suave = false } = {}) {
  const s = lerServidor();
  if (!s) return false;
  try { return (await chamar(s, '/parar', { method: 'POST', body: JSON.stringify({ suave }) })).ok; } catch { return false; }
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  const on = arquivoOn();
  const cair = (erro) => {
    try { registrarErro(lerConfig(process.cwd()), 'kit', 'servidor de hooks', erro); } finally { process.exit(1); }
  };
  process.on('exit', () => apagarOn(on, process.pid));
  process.on('uncaughtException', cair);
  process.on('unhandledRejection', cair);
  // Sem await no topo: se um hook.mjs passar a importar este arquivo de forma estática, os dois esperariam um pelo outro.
  if (lerServidor()?.ativo) iniciarServidor().catch((erro) => (erro.code === 'EADDRINUSE' ? process.exit(0) : cair(erro)));
}
