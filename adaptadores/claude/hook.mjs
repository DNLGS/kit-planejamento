// Claude Code: um único hook para todos os eventos. Traduz a entrada, chama o núcleo e responde no formato do Claude.
import fs from 'node:fs';
import path from 'node:path';
import { mesmo } from '../../nucleo/caminhos.mjs';
import { lerConfig, lerModelo } from '../../nucleo/config.mjs';
import { somarUso } from '../../nucleo/custo.mjs';
import { encerrar, preparar, vincular } from '../../nucleo/despacho.mjs';
import { lerEstado } from '../../nucleo/estado.mjs';
import { antes, aoIniciar, aoPedir, depoisDeEditar, formatarPendentes, motivoFalha, pedirBuild, precisaTestar, verificarPressaoContexto } from '../../nucleo/eventos.mjs';
import { registrarErro } from '../../nucleo/melhorias.mjs';
import { verificarModeloComando } from '../../nucleo/sessao.mjs';
import { rodarSuite } from '../../nucleo/testes.mjs';
import { registrarProvaComando } from '../../nucleo/vigia.mjs';
import { comandoCli } from '../gerar.mjs';

const ACAO = {
  Read: 'ler', Grep: 'buscar', Glob: 'listar', Edit: 'editar', MultiEdit: 'editar', NotebookEdit: 'editar', Write: 'criar',
  Bash: 'shell', PowerShell: 'shell', WebFetch: 'web', WebSearch: 'web', Agent: 'delegar', Task: 'delegar', Skill: 'mcp',
};
const acaoDe = (t) => ACAO[t] || (t.startsWith('mcp__') ? 'mcp' : 'outra');
const ehEdicao = (t) => ['editar', 'criar'].includes(acaoDe(t));

// A ferramenta Agent só aceita o apelido do modelo ("sonnet"), não o nome completo.
function modeloDoAgente(valor) {
  const m = lerModelo(valor);
  const model = m?.modelo.match(/haiku|sonnet|opus|fable/)?.[0];
  return model ? { model, ...(m.esforco && { effort: m.esforco }) } : {};
}

// O pedido do subagente está na transcrição dele; a marca [kit:...] diz qual é o despacho.
function transcricaoDe(e) {
  const f = e.agent_transcript_path || path.join(String(e.transcript_path || '').replace(/\.jsonl$/, ''), 'subagents', `agent-${e.agent_id}.jsonl`);
  try { return fs.readFileSync(f, 'utf8'); } catch { return ''; }
}
const pedidoDe = (e) => transcricaoDe(e).slice(0, 200000);

// No modo auto o agente entrega o relatório pela ferramenta SubagentHandback, e o Claude Code 2.1.352 não o repete em
// last_assistant_message: sem ler a transcrição, veredito e ANOTAR se perdem.
function respostaDe(e) {
  const texto = String(e.last_assistant_message || '');
  let relatorio = '';
  for (const linha of transcricaoDe(e).split('\n').reverse()) {
    let x;
    try { x = JSON.parse(linha); } catch { continue; }
    const c = Array.isArray(x.message?.content) ? x.message.content : [];
    // Pedido novo ao mesmo agente: relatório anterior a ele é de outra rodada.
    if (x.type === 'user' && !c.some((b) => b.type === 'tool_result')) break;
    const entrega = x.type === 'assistant' && c.find((b) => b.type === 'tool_use' && b.name === 'SubagentHandback');
    if (entrega) { relatorio = String(entrega.input?.message || ''); break; }
  }
  return !relatorio || texto.includes(relatorio) ? texto : `${relatorio}\n${texto}`;
}

// Uso de tokens na transcrição do subagente. O Claude Code grava uma linha por bloco da resposta e repete o uso em todas.
function usoDaTranscricao(e) {
  const respostas = [];
  let modelo = '';
  for (const linha of transcricaoDe(e).split('\n')) {
    let x;
    try { x = JSON.parse(linha); } catch { continue; }
    const m = x?.message || x;
    if (m?.model) modelo = String(m.model);
    const u = m?.usage || x?.usage;
    if (!u || typeof u !== 'object') continue;
    respostas.push({
      id: m?.id, modelo,
      entrada: Number(u.input_tokens || 0),
      saida: Number(u.output_tokens || 0),
      cache: Number(u.cache_read_input_tokens || 0),
      gravacao: Number(u.cache_creation_input_tokens || 0),
      gravacao1h: Number(u.cache_creation?.ephemeral_1h_input_tokens || 0),
    });
  }
  return somarUso(respostas, 'claude');
}

// Lê apenas a cauda (últimos 32 KB) da transcrição principal para medir a pressão de contexto da sessão.
function contextoAtualDe(arquivo) {
  if (!arquivo) return 0;
  let fd;
  try {
    const tam = fs.statSync(arquivo).size;
    const lerBytes = Math.min(tam, 32768);
    if (!lerBytes) return 0;
    const buf = Buffer.allocUnsafe(lerBytes);
    fd = fs.openSync(arquivo, 'r');
    fs.readSync(fd, buf, 0, lerBytes, tam - lerBytes);
    for (const linha of buf.toString('utf8').split(/\r?\n/).reverse()) {
      let x;
      try { x = JSON.parse(linha); } catch { continue; }
      const u = x?.message?.usage || x?.usage;
      if (!u || typeof u !== 'object') continue;
      const total = Number(u.input_tokens || 0) + Number(u.cache_read_input_tokens || 0) + Number(u.cache_creation_input_tokens || 0);
      if (total > 0) return total;
    }
  } catch { /* sem transcrição legível */ } finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch { /* ok */ }
  }
  return 0;
}

function modeloSessao(e) {
  if (e.model) return String(e.model);
  if (!e.transcript_path) return '';
  try {
    const linhas = fs.readFileSync(e.transcript_path, 'utf8').trim().split(/\r?\n/).slice(-40).reverse();
    for (const linha of linhas) {
      let x;
      try { x = JSON.parse(linha); } catch { continue; }
      const m = x?.message || x;
      if (m?.model) return String(m.model);
    }
  } catch { /* sem transcrição ainda */ }
  return '';
}

function achar(cfg, e) {
  for (let i = 0; i < 8; i++) {
    const v = lerEstado(cfg.principal).agentes[e.agent_id] || vincular(cfg, e.agent_id, e.agent_type, pedidoDe(e));
    if (v) return v;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250);
  }
  return null;
}

// Comando em segundo plano (pedido, ou que passou do timeout) grava em <temp>/claude/<projeto>/<sessao>/tasks/<id>.output.
// A pasta é da sessão inteira: só vale o id que o Claude Code entregou a este agente, na resposta de um comando dele.
function saidaDeFundo(abs, e) {
  const m = abs.replace(/\\/g, '/').match(/\/claude\/[^/]+\/([^/]+)\/tasks\/([A-Za-z0-9]+)\.output$/);
  if (!m || !e.session_id || m[1] !== e.session_id || !e.agent_id) return false;
  const shells = new Set();
  for (const linha of transcricaoDe(e).split('\n')) {
    let x;
    try { x = JSON.parse(linha); } catch { continue; }
    for (const b of Array.isArray(x.message?.content) ? x.message.content : []) {
      if (b.type === 'tool_use' && acaoDe(b.name) === 'shell') shells.add(b.id);
      if (b.type !== 'tool_result' || !shells.has(b.tool_use_id)) continue;
      const texto = typeof b.content === 'string' ? b.content : (b.content || []).map((c) => c.text || '').join('\n');
      if (new RegExp(`\\bbackground\\b[^\\n]*\\bID: ${m[2]}\\b`).test(texto)) return true;
    }
  }
  return false;
}

// O Claude Code salva saídas longas de ferramentas em .claude/projects/<proj>/<sessao>/tool-results/<arquivo>. Só o da própria sessão.
function saidaPropria(abs, e) {
  if (!abs) return undefined;
  if (saidaDeFundo(abs, e)) return abs;
  if (e.transcript_path) {
    const dirEsperado = path.join(path.resolve(String(e.transcript_path).replace(/\.jsonl$/, '')), 'tool-results');
    if (mesmo(path.dirname(abs), dirEsperado)) return abs;
  }
  if (e.session_id) {
    const m = abs.replace(/\\/g, '/').match(/\/\.claude\/projects\/[^/]+\/([^/]+)\/tool-results\/[^/]+$/);
    if (m && m[1] === e.session_id) return abs;
  }
  return undefined;
}

export function configDe(e, { projeto } = {}) {
  const cfg = lerConfig(projeto || process.env.CLAUDE_PROJECT_DIR || e.cwd);
  const aqui = lerConfig(e.cwd);
  // Sessão aberta numa worktree do projeto trabalha nela. A de task (.worktrees/) é só do subagente.
  return !cfg.ativo || (aqui.ativo && mesmo(aqui.principal, cfg.principal) && /[\\/]\.claude[\\/]worktrees[\\/]/.test(aqui.raiz)) ? aqui : cfg;
}

// `projeto` vem do servidor de hooks, que atende várias sessões e não pode confiar no próprio ambiente.
export function tratar(e, { projeto } = {}) {
  const evento = e.hook_event_name;
  const cfg = configDe(e, { projeto });
  const saida = (o) => ({ hookSpecificOutput: { hookEventName: evento, ...o } });
  const t = e.tool_input || {};

  if (evento === 'PreToolUse') {
    const acao = acaoDe(e.tool_name);
    const sub = Boolean(e.agent_id);
    const negar = (m) => saida({ permissionDecision: 'deny', permissionDecisionReason: `[kit] ${m}` });
    if (!sub && acao === 'delegar' && cfg.ativo) {
      const r = preparar({ cfg, agente: t.subagent_type || 'general-purpose', prompt: t.prompt, ia: 'claude', cli: comandoCli(), sessao: e.session_id });
      return r.negar ? negar(r.negar) : r.prompt === t.prompt ? null : saida({ permissionDecision: 'allow', updatedInput: { ...t, prompt: r.prompt, ...modeloDoAgente(r.modelo) } });
    }
    const v = sub && cfg.ativo ? achar(cfg, e) : null;
    const caminho = t.file_path || t.notebook_path || t.path;
    const abs = caminho ? path.resolve(e.cwd || '.', caminho) : undefined;
    const faixa = t.offset || t.limit ? { ini: Number(t.offset) || 1, qtd: Number(t.limit) || undefined } : undefined;
    const m = antes({
      cfg, ia: 'claude', agenteId: e.agent_id, agente: e.agent_type, sub, acao, faixa, comando: t.command, dir: e.cwd, cli: comandoCli(),
      caminho: abs, saida: saidaPropria(abs, e), inteiro: e.tool_name === 'Read' && !t.offset && !t.limit && !t.pages,
    });
    if (m) return negar(m);
    // O que o kit já conferiu dentro da worktree da task passa sem pedir permissão.
    const naWorktree = v?.worktree && ['ler', 'buscar', 'listar', 'editar', 'criar', 'shell'].includes(acao);
    return naWorktree ? saida({ permissionDecision: 'allow', permissionDecisionReason: `[kit] dentro da worktree de ${v.task}` }) : null;
  }

  if (evento === 'PostToolUse') {
    if (['Agent', 'Task'].includes(e.tool_name) && cfg.ativo && e.tool_response?.agentId) {
      const a = vincular(cfg, e.tool_response.agentId, t.subagent_type, t.prompt);
      // O retorno que o orquestrador lê ainda diz APROVADO: sem este aviso ele só descobre no "concluir".
      if (a?.semProva) return saida({ additionalContext: `[kit] o APROVADO do ${a.agente} não foi gravado: a prova não existe (suíte ou build não rodou, ou não passou). Não conte com ele: resolva o que impediu e delegue de novo` });
    }
    const f = t.file_path || t.notebook_path;
    const avisos = [];
    if (acaoDe(e.tool_name) === 'shell' && cfg.ativo && !e.tool_response?.is_error && !e.tool_response?.interrupted) {
      const code = e.tool_response?.exitCode ?? e.tool_response?.exit_code;
      if (code === undefined || Number(code) === 0) {
        const vSub = e.agent_id ? lerEstado(cfg.principal).agentes[e.agent_id] : null;
        registrarProvaComando(cfg, { comando: t.command, raiz: vSub?.worktree || e.cwd || cfg.raiz, sessao: e.session_id });
      }
    }
    const avisoEdit = ehEdicao(e.tool_name) && f ? depoisDeEditar(path.resolve(e.cwd || '.', f), e.session_id) : null;
    if (avisoEdit) avisos.push(avisoEdit);
    if (!e.agent_id && cfg.ativo && e.session_id && e.transcript_path) {
      const avisoCtx = verificarPressaoContexto(cfg, { sessao: e.session_id, tokens: contextoAtualDe(e.transcript_path) });
      if (avisoCtx) avisos.push(avisoCtx);
    }
    return avisos.length ? saida({ additionalContext: `[kit] ${avisos.join('\n')}` }) : null;
  }

  if (evento === 'UserPromptSubmit') {
    const texto = String(e.prompt || '');
    const ver = verificarModeloComando({ cfg, ia: 'claude', texto, modeloAtual: modeloSessao(e) });
    if (ver?.bloquear) return { decision: 'block', reason: `[kit] ${ver.bloquear}` };
    const partes = [ver?.aviso ? `[kit] ${ver.aviso}` : '', cfg.ativo ? aoPedir(cfg, texto) : ''].filter(Boolean);
    return partes.length ? saida({ additionalContext: partes.join('\n\n') }) : null;
  }
  if (!cfg.ativo) return null;
  if (evento === 'SubagentStop') {
    achar(cfg, e);
    formatarPendentes(cfg, e.agent_id || e.session_id);
    const r = encerrar(cfg, e.agent_id, respostaDe(e), { uso: usoDaTranscricao(e), cobrar: true });
    return r?.cobrar ? { decision: 'block', reason: `[kit] ${r.cobrar.texto}` } : null;
  }
  if (evento === 'SessionStart') return saida({ additionalContext: aoIniciar(cfg) });
  if (evento === 'Stop') {
    // Com agente trabalhando em segundo plano o teste ainda pode estar vermelho de propósito.
    if ((e.background_tasks || []).some((b) => b.status === 'running')) return null;
    formatarPendentes(cfg, e.session_id);
    const r = precisaTestar(cfg, e.session_id) ? rodarSuite(cfg, { sessao: e.session_id }) : null;
    if (r?.status === 'FALHOU') return { decision: 'block', reason: `[kit] ${motivoFalha(r.texto)}` };
    const build = pedirBuild(cfg, e.session_id, comandoCli());
    if (!r && !build) return null;
    return { ...(r && { systemMessage: `[kit] Testes: ${r.status}` }), ...(build && { decision: 'block', reason: `[kit] ${build}` }) };
  }
  return null;
}

const anotarErro = (e, onde, erro) => {
  try { registrarErro(lerConfig(e.cwd), 'claude', onde, erro); } catch { /* sem onde registrar */ }
};

// Erro do kit: trava o subagente, mas não o agente principal.
export function falhar(e, erro) {
  anotarErro(e, `${e.hook_event_name} ${e.tool_name || ''}`.trim(), erro);
  if (e.hook_event_name !== 'PreToolUse' || !e.agent_id) return null;
  return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: `[kit] erro interno: ${erro.message}. Devolva ao orquestrador` } };
}

// Devolve true quando o servidor tinha caído e o agente precisa saber. Falha aqui não impede as regras do evento.
async function manterServidor(e) {
  const evento = e.hook_event_name;
  const abre = ['SessionStart', 'UserPromptSubmit'].includes(evento);
  if (!abre && !['Stop', 'SubagentStop'].includes(evento)) return false;
  try {
    const { garantirServidor, registrarSessao } = await import('../../nucleo/servidor-hooks.mjs');
    if (abre) registrarSessao(e.session_id, process.env.CLAUDE_PROJECT_DIR || e.cwd);
    const r = await garantirServidor();
    if (r === 'falhou') throw new Error('o servidor de hooks não subiu');
    // stop_hook_active: já foi barrado uma vez; servidor que cai sempre não pode prender a sessão.
    return r === 'voltou' && evento === 'Stop' && !e.stop_hook_active;
  } catch (erro) {
    anotarErro(e, `${evento} servidor`, erro);
    return false;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  let e = {};
  let voltou = false;
  let r;
  try {
    e = JSON.parse(fs.readFileSync(0, 'utf8'));
    voltou = await manterServidor(e);
    r = tratar(e);
  } catch (erro) {
    r = falhar(e, erro);
  }
  if (voltou) {
    const aviso = '[kit] o servidor de hooks tinha caído e já voltou. Se alguma ferramenta foi bloqueada por isso, repita a chamada; se não, encerre';
    r = { ...r, decision: 'block', reason: [r?.reason, aviso].filter(Boolean).join('\n') };
  }
  if (r) process.stdout.write(JSON.stringify(r));
}
