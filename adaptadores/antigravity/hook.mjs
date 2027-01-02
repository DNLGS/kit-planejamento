// Antigravity: um único hook para todos os eventos. Traduz o payload camelCase, chama o núcleo e devolve o contrato protojson.
import fs from 'node:fs';
import path from 'node:path';
import { travaDoBuild } from '../../nucleo/build.mjs';
import { lerConfig } from '../../nucleo/config.mjs';
import { encerrar, preparar, vincular } from '../../nucleo/despacho.mjs';
import { perfilDe } from '../../nucleo/escopo.mjs';
import { emAndamento, lerEstado, travaAtiva } from '../../nucleo/estado.mjs';
import { antes, aoIniciar, aoPedir, depoisDeEditar, formatarPendentes, motivoFalha, pedirBuild, precisaTestar, verificarPressaoContexto } from '../../nucleo/eventos.mjs';
import { registrarErro } from '../../nucleo/melhorias.mjs';
import { verificarModeloComando } from '../../nucleo/sessao.mjs';
import { rodarSuite, TRAVA_VELHA, travaDosTestes } from '../../nucleo/testes.mjs';
import { registrarProvaComando } from '../../nucleo/vigia.mjs';
import { comandoCli, papelDe } from '../gerar.mjs';
import { modeloSubagenteAntigravity } from '../modelos.mjs';

const ACAO = {
  read_file: 'ler', view_file: 'ler', view_file_outline: 'ler', view_code_item: 'ler',
  grep_search: 'buscar', ripgrep: 'buscar',
  find_by_name: 'listar', list_dir: 'listar', glob: 'listar',
  edit_file: 'editar', replace_file_content: 'editar', multi_replace_file_content: 'editar',
  write_file: 'criar', write_to_file: 'criar',
  run_command: 'shell',
  search_web: 'web', read_url_content: 'web',
  invoke_subagent: 'delegar',
  call_mcp_tool: 'mcp', list_resources: 'mcp', read_resource: 'mcp',
};
const acaoDe = (t) => ACAO[t] || (String(t || '').startsWith('mcp_') ? 'mcp' : 'outra');
const ehEdicao = (t) => ['editar', 'criar'].includes(acaoDe(t));
const MARCA = /\[kit:[0-9a-f]{8}\]/;

function caminhoTranscript(arquivo) {
  if (!arquivo) return '';
  if (/transcript\.jsonl$/i.test(arquivo)) {
    const cheio = arquivo.replace(/transcript\.jsonl$/i, 'transcript_full.jsonl');
    if (fs.existsSync(cheio)) return cheio;
  }
  return arquivo;
}

function lerTextoInicio(arquivo) {
  const alvo = caminhoTranscript(arquivo);
  if (!alvo) return '';
  try { return fs.readFileSync(alvo, 'utf8').slice(0, 200000); } catch { return ''; }
}

function extrairTexto(valor) {
  if (typeof valor === 'string') return valor.trim();
  if (Array.isArray(valor)) return valor.map((c) => (typeof c === 'string' ? c : c?.text || '')).join('\n').trim();
  return '';
}

function desembrulhar(s) {
  const t = String(s || '').trim();
  if (t.startsWith('"') && t.endsWith('"')) {
    try { const v = JSON.parse(t); if (typeof v === 'string') return v.trim(); } catch { /* texto normal entre aspas */ }
  }
  return t;
}

// Em subagentes assíncronos, o relatório com VEREDITO/ANOTAR vai em send_message e o PLANNER_RESPONSE final é só um resumo.
function ultimaRespostaDe(arquivo) {
  const alvo = caminhoTranscript(arquivo);
  if (!alvo) return '';
  try {
    const linhas = fs.readFileSync(alvo, 'utf8').trim().split(/\r?\n/).slice(-60).reverse();
    let msg = '';
    let texto = '';
    for (const l of linhas) {
      let j;
      try { j = JSON.parse(l); } catch { continue; }
      if (j?.source === 'USER' || j?.type === 'USER_INPUT') {
        if (msg || texto) break;
        continue;
      }
      if (!msg && Array.isArray(j?.tool_calls)) {
        for (const tc of [...j.tool_calls].reverse()) {
          if (tc?.name === 'send_message') {
            const m = desembrulhar(tc.args?.Message || tc.args?.message);
            if (m) { msg = m; break; }
          }
        }
      }
      if (!texto && j?.type !== 'GENERIC') {
        const t = extrairTexto(j?.text || j?.content || j?.message?.content || j?.response || j?.output || j?.plannerResponse?.response || j?.plannerResponse?.text);
        if (t) texto = t;
      }
      if (msg && texto) break;
    }
    return [msg, texto].filter(Boolean).join('\n');
  } catch { return ''; }
}

function usoDe(arquivo) {
  const alvo = caminhoTranscript(arquivo);
  if (!alvo) return null;
  let entrada = 0;
  let saida = 0;
  let cache = 0;
  let modelo = '';
  try {
    for (const l of fs.readFileSync(alvo, 'utf8').split(/\r?\n/)) {
      let j;
      try { j = JSON.parse(l); } catch { continue; }
      if (j?.model) modelo = String(j.model);
      // Antigravity grava input_tokens/output_tokens/cache_read_tokens no nível raiz; aceita também usage/tokenUsage aninhados.
      const u = j?.usage || j?.tokenUsage || j?.metadata?.usage || j;
      if (!u || typeof u !== 'object') continue;
      const e = Number(u.inputTokens ?? u.input_tokens ?? u.promptTokenCount ?? 0);
      const s = Number(u.outputTokens ?? u.output_tokens ?? u.candidatesTokenCount ?? 0);
      const c = Number(u.cache_read_tokens ?? u.cachedContentTokenCount ?? u.cache_read_input_tokens ?? u.cacheReadTokens ?? 0);
      if (!e && !s && !c) continue;
      entrada += e;
      saida += s;
      cache += c;
    }
  } catch { return null; }
  return (entrada || saida || cache) ? { modelo, entrada, saida, cache } : null;
}

// Lê apenas a cauda (últimos 32 KB) do transcript para medir a pressão de contexto sem reler arquivos gigantes.
function contextoAtualDe(arquivo) {
  const alvo = caminhoTranscript(arquivo);
  if (!alvo) return 0;
  let fd;
  try {
    const tam = fs.statSync(alvo).size;
    const lerBytes = Math.min(tam, 32768);
    if (!lerBytes) return 0;
    const buf = Buffer.allocUnsafe(lerBytes);
    fd = fs.openSync(alvo, 'r');
    fs.readSync(fd, buf, 0, lerBytes, tam - lerBytes);
    const linhas = buf.toString('utf8').split(/\r?\n/).reverse();
    for (const l of linhas) {
      let j;
      try { j = JSON.parse(l); } catch { continue; }
      const u = j?.usage || j?.tokenUsage || j?.metadata?.usage || j;
      if (!u || typeof u !== 'object') continue;
      const e = Number(u.inputTokens ?? u.input_tokens ?? u.promptTokenCount ?? 0);
      const c = Number(u.cache_read_tokens ?? u.cachedContentTokenCount ?? u.cache_read_input_tokens ?? u.cacheReadTokens ?? 0);
      if (e || c) return e + c;
    }
  } catch { /* sem transcrição legível */ } finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch { /* ok */ }
  }
  return 0;
}

function ultimoModeloDe(arquivo) {
  const alvo = caminhoTranscript(arquivo);
  if (!alvo) return '';
  try {
    const linhas = fs.readFileSync(alvo, 'utf8').trim().split(/\r?\n/).slice(-40).reverse();
    for (const l of linhas) {
      let j;
      try { j = JSON.parse(l); } catch { continue; }
      if (j?.model) return String(j.model);
    }
  } catch { /* sem transcrição ainda */ }
  return '';
}

function acharSub(cfg, e) {
  const id = e.conversationId;
  if (!id || !cfg.ativo) return null;
  const existente = lerEstado(cfg.principal).agentes[id];
  if (existente) return existente;
  const entrada = String(e.lastUserInput || '');
  if (MARCA.test(entrada)) return vincular(cfg, id, null, entrada);
  const tr = lerTextoInicio(e.transcriptPath);
  if (MARCA.test(tr)) return vincular(cfg, id, null, tr);
  return null;
}

function extrairCaminho(args) {
  return args.Path || args.TargetFile || args.AbsolutePath || args.SearchPath || args.SearchDirectory || args.DirectoryPath || args.File || args.path;
}

function extrairFaixa(args) {
  const ini = Number(args.StartLine) || 0;
  const fim = Number(args.EndLine) || 0;
  if (!ini && !fim) return undefined;
  return { ini: ini || 1, qtd: fim ? Math.max(1, fim - (ini || 1) + 1) : undefined };
}

// O Antigravity guarda a saída de comando demorado ou longo em brain/<conversa>/.system_generated. Só a da própria conversa.
function saidaPropria(caminho, id) {
  const m = caminho && id && caminho.replace(/\\/g, '/').match(/\/brain\/([^/]+)\/\.system_generated\/(?:tasks|steps)\/.+$/);
  return m && m[1] === id ? caminho : undefined;
}

const injetar = (texto) => ({ injectSteps: [{ systemMessage: { systemMessage: texto } }] });

const dirBaseDe = (e) => e.cwd || e.workspacePaths?.[0] || process.cwd();

export function configDe(e) {
  const cfg = lerConfig(dirBaseDe(e));
  return !cfg.ativo && e.workspacePaths?.[0] ? lerConfig(e.workspacePaths[0]) : cfg;
}

// O projeto vem sempre na entrada: o `{ projeto }` que o servidor de hooks passa só interessa ao Claude.
export function tratar(e) {
  const evento = e.hookEventName;
  const dirBase = dirBaseDe(e);
  const cfg = configDe(e);
  const call = e.toolCall || {};
  const args = call.args || {};

  if (evento === 'PreToolUse') {
    const acao = acaoDe(call.name);
    const v = acharSub(cfg, e);
    const sub = Boolean(v);
    const negar = (m) => ({ decision: 'deny', reason: `[kit] ${m}` });

    if (!sub && acao === 'delegar' && cfg.ativo) {
      const agente = args.TypeName || args.Role || 'self';
      const prompt = String(args.Prompt || '');
      const r = preparar({ cfg, agente, prompt, ia: 'antigravity', cli: comandoCli(), sessao: e.conversationId });
      if (r.negar) return negar(r.negar);
      const modeloCfg = r.modelo || cfg.ias?.antigravity?.[papelDe(agente)];
      const modeloPai = String(e.modelName || '').trim() || ultimoModeloDe(e.transcriptPath);
      const modeloSub = modeloSubagenteAntigravity(modeloCfg, modeloPai);
      const overwrite = {};
      if (r.prompt !== prompt) overwrite.Prompt = r.prompt;
      if (modeloSub) overwrite.Model = modeloSub;
      return Object.keys(overwrite).length ? { decision: 'allow', overwrite } : {};
    }

    const alvo = extrairCaminho(args);
    const caminho = alvo ? path.resolve(dirBase, alvo) : undefined;
    const faixa = extrairFaixa(args);
    const m = antes({
      cfg, ia: 'antigravity', agenteId: e.conversationId, agente: v?.agente, sub, acao, faixa,
      comando: args.CommandLine || args.command, dir: dirBase, cli: comandoCli(),
      caminho, saida: saidaPropria(caminho, e.conversationId), inteiro: ['view_file', 'read_file'].includes(call.name) && !faixa,
    });
    if (m) return negar(m);
    return {};
  }

  if (evento === 'PostToolUse') {
    const v = cfg.ativo ? acharSub(cfg, e) : null;
    if (call.name === 'send_message' && !e.error && cfg.ativo) {
      const msg = desembrulhar(args.Message || args.message);
      if (v && msg) {
        formatarPendentes(cfg, e.conversationId);
        encerrar(cfg, e.conversationId, msg, { uso: usoDe(e.transcriptPath) });
      }
      return {};
    }
    const f = extrairCaminho(args);
    const avisos = [];
    if (acaoDe(call.name) === 'shell' && !e.error && cfg.ativo) {
      const resultado = typeof e.result === 'string' ? e.result : '';
      let falhou; let exitOk; let saidaTextoOk;
      if (resultado) {
        // contrato real: só vale o cabeçalho "Command exited with code N" no começo
        const mCab = resultado.match(/^Command exited with code (-?\d+)/);
        exitOk = Boolean(mCab) && Number(mCab[1]) === 0 && !/running as a background task/i.test(resultado.split('\n')[0]);
        falhou = !exitOk;
        saidaTextoOk = false;
      } else {
        const brutoExit = e.toolResult?.exitCode ?? e.toolResult?.exit_code ?? e.response?.exitCode ?? e.response?.exit_code;
        const temExit = brutoExit !== undefined && brutoExit !== null;
        exitOk = temExit && typeof brutoExit === 'number' && brutoExit === 0;
        const saidaCmd = String(e.toolResult?.output || e.toolResult || e.response?.output || e.output || '');
        saidaTextoOk = saidaCmd.trim().length > 0 && saidaCmd.trim() !== '[object Object]';
        const bg = /running as a background task/i.test(saidaCmd);
        const mExit = saidaCmd.match(/exited with code (-?\d+)/i);
        falhou = bg || (mExit && Number(mExit[1]) !== 0) || (temExit && !exitOk);
      }
      if (!falhou && (exitOk || saidaTextoOk)) {
        registrarProvaComando(cfg, { comando: args.CommandLine || args.command, raiz: v?.worktree || dirBase, sessao: e.conversationId });
      }
    }
    const avisoEdit = ehEdicao(call.name) && f && !e.error ? depoisDeEditar(path.resolve(dirBase, f), e.conversationId) : null;
    if (avisoEdit) avisos.push(avisoEdit);
    if (!v && cfg.ativo && e.conversationId && e.transcriptPath) {
      const avisoCtx = verificarPressaoContexto(cfg, { sessao: e.conversationId, tokens: contextoAtualDe(e.transcriptPath) });
      if (avisoCtx) avisos.push(avisoCtx);
    }
    return avisos.length ? { overwriteResult: `${typeof e.result === 'string' ? e.result : ''}\n\n[kit] ${avisos.join('\n')}` } : {};
  }

  if (evento === 'PreInvocation') {
    if (acharSub(cfg, e)) return {};
    if (Number(e.invocationNum || 0) !== 0) return {};
    const entrada = String(e.lastUserInput || '');
    const modeloAtual = String(e.modelName || '').trim() || ultimoModeloDe(e.transcriptPath);
    const ver = verificarModeloComando({ cfg, ia: 'antigravity', texto: entrada, modeloAtual });
    if (ver?.bloquear) {
      return {
        injectSteps: [{ errorMessage: { userMessage: `[kit] ${ver.bloquear}` } }],
        terminationBehavior: 'terminate',
      };
    }
    const partes = [ver?.aviso ? `[kit] ${ver.aviso}` : '', cfg.ativo ? aoPedir(cfg, entrada) : ''].filter(Boolean);
    return partes.length ? injetar(partes.join('\n\n')) : {};
  }

  if (!cfg.ativo) return evento === 'Stop' ? { decision: 'allow' } : {};

  if (evento === 'SessionStart') {
    if (acharSub(cfg, e)) return {};
    const txt = aoIniciar(cfg);
    return txt ? injetar(txt) : {};
  }

  if (evento === 'Stop') {
    if (e.continuationActive || e.fullyIdle === false) return { decision: 'allow' };
    if (e.terminationReason && e.terminationReason !== 'NO_TOOL_CALL') return { decision: 'allow' };
    const v = acharSub(cfg, e);
    if (v) {
      // Build ou suíte em segundo plano ainda rodando: o subagente pausou o turno esperando a notificação, não terminou sem veredito.
      const base = perfilDe(v.agente).base;
      const esperandoBg = !v.veredito && (
        (base === 'construtor' && travaAtiva(travaDoBuild(v.worktree || cfg.raiz), 12 * 60e3))
        || (base === 'verificador' && travaAtiva(travaDosTestes(cfg.principal), TRAVA_VELHA))
      );
      if (esperandoBg) return { decision: 'allow' };
      formatarPendentes(cfg, e.conversationId);
      const respEvento = extrairTexto(e.lastAssistantMessage || e.response || e.output);
      const respTranscript = ultimaRespostaDe(e.transcriptPath);
      const resposta = respEvento && (!respTranscript || !respTranscript.includes(respEvento))
        ? [respTranscript, respEvento].filter(Boolean).join('\n')
        : respTranscript;
      const r = encerrar(cfg, e.conversationId, resposta, { uso: usoDe(e.transcriptPath), cobrar: true });
      return r?.cobrar ? { decision: 'continue', reason: `[kit] ${r.cobrar.texto}` } : { decision: 'allow' };
    }
    const estado = lerEstado(cfg.principal);
    const vivos = Object.values(estado.agentes).some(emAndamento);
    if (vivos) return { decision: 'allow' };
    formatarPendentes(cfg, e.conversationId);
    const r = precisaTestar(cfg, e.conversationId) ? rodarSuite(cfg, { sessao: e.conversationId }) : null;
    if (r?.status === 'FALHOU') return { decision: 'continue', reason: `[kit] ${motivoFalha(r.texto)}` };
    const build = pedirBuild(cfg, e.conversationId, comandoCli());
    return build ? { decision: 'continue', reason: `[kit] ${build}` } : { decision: 'allow' };
  }

  return {};
}

const anotarErro = (e, onde, erro) => {
  try { registrarErro(lerConfig(e.cwd || e.workspacePaths?.[0]), 'antigravity', onde, erro); } catch { /* sem onde registrar */ }
};

// Vinculado, ou com a marca do despacho mas ainda sem vínculo (o erro pode ter sido justamente ao vincular). Na dúvida, é.
function pareceSub(e) {
  try {
    const c = configDe(e);
    if (!c.ativo) return false;
    return Boolean(lerEstado(c.principal).agentes[e.conversationId]) || MARCA.test(String(e.lastUserInput || '')) || MARCA.test(lerTextoInicio(e.transcriptPath));
  } catch { return true; }
}

// Erro do kit: trava o subagente, mas não o agente principal.
export function falhar(e, erro) {
  anotarErro(e, `${e.hookEventName || ''} ${e.toolCall?.name || ''}`.trim(), erro);
  if (e.hookEventName === 'PreToolUse' && pareceSub(e)) return { decision: 'deny', reason: `[kit] erro interno: ${erro.message}. Devolva ao orquestrador` };
  return e.hookEventName === 'Stop' ? { decision: 'allow' } : {};
}

// O curl já consumiu a entrada e não teve resposta do servidor: sem saber qual era a chamada, não dá para liberar.
async function semEntrada(evento) {
  if (evento === 'Stop') return { decision: 'allow' };
  try {
    const { esquecerServidorCaido } = await import('../../nucleo/servidor-hooks.mjs');
    await esquecerServidorCaido();
  } catch (erro) { anotarErro({}, `${evento} servidor`, erro); }
  return { decision: 'deny', reason: '[kit] o servidor de hooks não respondeu. Repita a mesma chamada, sem mudar nada' };
}

async function manterServidor(e) {
  if (e.hookEventName !== 'SessionStart' && !(e.hookEventName === 'PreInvocation' && Number(e.invocationNum || 0) === 0)) return;
  try {
    const { garantirServidor } = await import('../../nucleo/servidor-hooks.mjs');
    if (await garantirServidor() === 'falhou') throw new Error('o servidor de hooks não subiu');
  } catch (erro) { anotarErro(e, `${e.hookEventName} servidor`, erro); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  let e = {};
  let r;
  let bruto = '';
  try { bruto = fs.readFileSync(0, 'utf8').trim(); } catch (erro) { anotarErro(e, 'ler entrada', erro); }
  if (!bruto && ['PreToolUse', 'Stop'].includes(process.argv[2])) r = await semEntrada(process.argv[2]);
  else {
    try {
      if (bruto) e = JSON.parse(bruto);
      await manterServidor(e);
      r = tratar(e);
    } catch (erro) {
      r = falhar(e, erro);
    }
  }
  process.stdout.write(JSON.stringify(r ?? {}));
}
