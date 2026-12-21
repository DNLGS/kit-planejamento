// Claude Code: um único hook para todos os eventos. Traduz a entrada, chama o núcleo e responde no formato do Claude.
import fs from 'node:fs';
import path from 'node:path';
import { lerConfig } from '../../nucleo/config.mjs';
import { encerrar, preparar, vincular } from '../../nucleo/despacho.mjs';
import { garantirPasta, lerEstado } from '../../nucleo/estado.mjs';
import { antes, aoIniciar, aoPedir, depoisDeEditar, motivoFalha, precisaTestar } from '../../nucleo/eventos.mjs';
import { rodarSuite } from '../../nucleo/testes.mjs';
import { comandoCli } from '../gerar.mjs';

const ACAO = {
  Read: 'ler', Grep: 'buscar', Glob: 'listar', Edit: 'editar', MultiEdit: 'editar', NotebookEdit: 'editar', Write: 'criar',
  Bash: 'shell', PowerShell: 'shell', WebFetch: 'web', WebSearch: 'web', Agent: 'delegar', Task: 'delegar', Skill: 'mcp',
};
const acaoDe = (t) => ACAO[t] || (t.startsWith('mcp__') ? 'mcp' : 'outra');
const ehEdicao = (t) => ['editar', 'criar'].includes(acaoDe(t));

// O pedido do subagente está na transcrição dele; a marca [kit:...] diz qual é o despacho.
function pedidoDe(e) {
  const f = e.agent_transcript_path || path.join(String(e.transcript_path || '').replace(/\.jsonl$/, ''), 'subagents', `agent-${e.agent_id}.jsonl`);
  try { return fs.readFileSync(f, 'utf8').slice(0, 200000); } catch { return ''; }
}

function achar(cfg, e) {
  for (let i = 0; i < 8; i++) {
    const v = lerEstado(cfg.principal).agentes[e.agent_id] || vincular(cfg, e.agent_id, e.agent_type, pedidoDe(e));
    if (v) return v;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250);
  }
  return null;
}

export function tratar(e) {
  const evento = e.hook_event_name;
  let cfg = lerConfig(process.env.CLAUDE_PROJECT_DIR || e.cwd);
  if (!cfg.ativo) cfg = lerConfig(e.cwd);
  const saida = (o) => ({ hookSpecificOutput: { hookEventName: evento, ...o } });
  const t = e.tool_input || {};

  if (evento === 'PreToolUse') {
    const acao = acaoDe(e.tool_name);
    const sub = Boolean(e.agent_id);
    const negar = (m) => saida({ permissionDecision: 'deny', permissionDecisionReason: `[kit] ${m}` });
    if (!sub && acao === 'delegar' && cfg.ativo) {
      const r = preparar({ cfg, agente: t.subagent_type || 'general-purpose', prompt: t.prompt, ia: 'claude', cli: comandoCli() });
      return r.negar ? negar(r.negar) : r.prompt === t.prompt ? null : saida({ permissionDecision: 'allow', updatedInput: { ...t, prompt: r.prompt } });
    }
    const v = sub && cfg.ativo ? achar(cfg, e) : null;
    const caminho = t.file_path || t.notebook_path || t.path;
    const faixa = t.offset || t.limit ? { ini: Number(t.offset) || 1, qtd: Number(t.limit) || undefined } : undefined;
    const m = antes({
      cfg, ia: 'claude', agenteId: e.agent_id, agente: e.agent_type, sub, acao, faixa, comando: t.command, dir: e.cwd, cli: comandoCli(),
      caminho: caminho ? path.resolve(e.cwd || '.', caminho) : undefined,
    });
    if (m) return negar(m);
    // A worktree fica ao lado do projeto, fora da pasta que a sessão pode acessar. O que o kit já conferiu ali dentro passa.
    const naWorktree = v?.worktree && ['ler', 'buscar', 'listar', 'editar', 'criar', 'shell'].includes(acao);
    return naWorktree ? saida({ permissionDecision: 'allow', permissionDecisionReason: `[kit] dentro da worktree de ${v.task}` }) : null;
  }

  if (evento === 'PostToolUse') {
    if (['Agent', 'Task'].includes(e.tool_name) && cfg.ativo && e.tool_response?.agentId) vincular(cfg, e.tool_response.agentId, t.subagent_type, t.prompt);
    const f = t.file_path || t.notebook_path;
    const aviso = ehEdicao(e.tool_name) && f ? depoisDeEditar(path.resolve(e.cwd || '.', f)) : null;
    return aviso ? saida({ additionalContext: `[kit] ${aviso}` }) : null;
  }

  if (!cfg.ativo) return null;
  if (evento === 'SubagentStop') {
    achar(cfg, e);
    encerrar(cfg, e.agent_id, e.last_assistant_message);
    return null;
  }
  if (evento === 'SessionStart') return saida({ additionalContext: aoIniciar(cfg) });
  if (evento === 'UserPromptSubmit') {
    const c = aoPedir(cfg, String(e.prompt || ''));
    return c ? saida({ additionalContext: c }) : null;
  }
  if (evento === 'Stop') {
    // Com agente trabalhando em segundo plano o teste ainda pode estar vermelho de propósito.
    if ((e.background_tasks || []).some((b) => b.status === 'running') || !precisaTestar(cfg)) return null;
    const r = rodarSuite(cfg);
    return r.status === 'FALHOU' ? { decision: 'block', reason: `[kit] ${motivoFalha(r.texto)}` } : { systemMessage: `[kit] Testes: ${r.status}` };
  }
  return null;
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  let e = {};
  try {
    e = JSON.parse(fs.readFileSync(0, 'utf8'));
    const r = tratar(e);
    if (r) process.stdout.write(JSON.stringify(r));
  } catch (erro) {
    try {
      const c = lerConfig(e.cwd);
      if (c.ativo) fs.appendFileSync(path.join(garantirPasta(c.principal), 'erros.log'), `${new Date().toISOString()} ${e.hook_event_name} ${e.tool_name || ''} ${erro.stack}\n`);
    } catch { /* sem onde registrar */ }
    // Erro do kit: trava o subagente, mas não o agente principal.
    if (e.hook_event_name === 'PreToolUse' && e.agent_id) {
      process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: `[kit] erro interno: ${erro.message}. Devolva ao orquestrador` } }));
    }
  }
}
