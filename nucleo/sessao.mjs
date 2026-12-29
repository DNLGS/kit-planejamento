// Verificação de modelo da sessão principal e lançador interativo por comando/papel.
import { execFileSync, spawnSync } from 'node:child_process';
import { lerModelo } from './config.mjs';
import { detectarIa, verificarIa } from './rodar.mjs';

export const PAPEL_DO_COMANDO = {
  planejar: 'planejar',
  novo: 'planejar',
  investigar: 'planejar',
  executar: 'orquestrar',
  revisar: 'revisar',
};

// Comandos em que a sessão principal faz triagem, arquitetura, pesquisa ou investigação:
// rodar num modelo mais fraco degrada o plano inteiro, mesmo com subagentes configurados.
export const COMANDOS_TRAVA_MODELO = new Set(['planejar', 'novo', 'investigar']);

const RANK_ESFORCO = { none: 0, low: 1, medium: 2, high: 3, xhigh: 4, max: 5 };
const ESFORCOS_RE = /^(none|low|medium|high|xhigh|max)$/;

export function comandoDoPrompt(texto) {
  const limpo = String(texto || '').replace(/^\s*<USER_REQUEST>\s*/i, '').trim();
  const m = limpo.match(/^\/(?:kit-)?(planejar|novo|investigar|executar|revisar)(?=\s|$)/i);
  if (!m) return null;
  return {
    comando: m[1].toLowerCase(),
    forcar: /(?:^|\s)--(?:forcar|ignorar-modelo)(?=\s|$)/i.test(limpo),
  };
}

function normalizarAgy(valor) {
  const parsed = lerModelo(String(valor || '').trim());
  if (!parsed?.modelo) return { base: '', esforco: '' };
  let bruto = parsed.modelo.trim().toLowerCase();
  let esforco = (parsed.esforco || '').trim().toLowerCase();

  // Casos especiais do Orchestrator no Antigravity
  if (bruto === 'gemini-pro-orchestrator-neon' || /^orchestrator\s*\(\s*neon\s*\)$/.test(bruto)) {
    return { base: 'orchestrator-neon', esforco };
  }
  if (bruto === 'gemini-pro-orchestrator' || /^orchestrator\s*\(\s*carbon\s*\)$/.test(bruto)) {
    return { base: 'orchestrator-carbon', esforco };
  }

  // Esforço entre parênteses: "Gemini Neon (High)"
  const paren = bruto.match(/\(\s*(none|low|medium|high|xhigh|max)\s*\)\s*$/);
  if (paren) {
    if (!esforco) esforco = paren[1];
    bruto = bruto.slice(0, paren.index).trim();
  }

  const tokens = bruto.split(/[\s()._-]+/).filter(Boolean);
  // Esforço no sufixo de ID CLI: "gemini-4-neon-high"
  if (!esforco && tokens.length > 1 && ESFORCOS_RE.test(tokens[tokens.length - 1])) {
    esforco = tokens.pop();
  }
  // Remove número de geração logo após "gemini" (ex.: gemini-4-neon -> gemini-neon)
  if (tokens[0] === 'gemini' && tokens.length >= 3 && /^\d+$/.test(tokens[1])) {
    tokens.splice(1, 1);
  }
  return { base: tokens.join('-'), esforco };
}

function casaPresetAgy(atualBase, preset) {
  if (!atualBase || atualBase === 'auto') return false;
  if (atualBase === preset) return true;
  if (preset === 'pro') {
    return /(?:^|-)(neon|carbon|argon|opus|orchestrator|pro)(?:-|$)/.test(atualBase)
      && !/(?:^|-)(helium|hydrogen|flash|lite|haiku)(?:-|$)/.test(atualBase);
  }
  if (preset === 'flash') {
    return /(?:^|-)(helium|hydrogen|sonnet|flash)(?:-|$)/.test(atualBase)
      && !/(?:^|-)(lite|haiku)(?:-|$)/.test(atualBase);
  }
  if (preset === 'flash_lite' || preset === 'flash-lite') {
    return /(?:^|-)(lite|haiku)(?:-|$)/.test(atualBase);
  }
  return false;
}

function familiaClaude(s) {
  const m = String(s || '').toLowerCase().match(/(?:^|[-/])(opus|sonnet|haiku|fable)(?:$|[-/])/);
  return m ? m[1] : '';
}

export function modelosEquivalentes(ia, atual, esperado) {
  const a = String(atual || '').trim();
  const e = String(esperado || '').trim();
  if (!e || e === 'inherit') return true;
  if (!a) return true;
  if (a.toLowerCase() === e.toLowerCase()) return true;

  if (ia === 'antigravity') {
    if (a.toLowerCase() === 'auto') return false;
    const na = normalizarAgy(a);
    const ne = normalizarAgy(e);
    if (!na.base || !ne.base) return false;
    if (['pro', 'flash', 'flash-lite', 'flash_lite'].includes(ne.base)) {
      return casaPresetAgy(na.base, ne.base);
    }
    if (na.base !== ne.base) return false;
    if (ne.esforco && na.esforco) {
      return (RANK_ESFORCO[na.esforco] ?? -1) >= (RANK_ESFORCO[ne.esforco] ?? 99);
    }
    return true;
  }

  if (ia === 'claude') {
    const pa = lerModelo(a);
    const pe = lerModelo(e);
    const ma = (pa?.modelo || '').toLowerCase();
    const me = (pe?.modelo || '').toLowerCase();
    if (!ma || !me) return false;
    if (ma === me || ma.startsWith(`${me}-`)) return true;
    // Apelido curto (opus/sonnet/haiku/fable) casa com o ID completo da mesma família.
    if (/^(opus|sonnet|haiku|fable)$/.test(me)) return familiaClaude(ma) === me;
    return false;
  }

  // OpenCode e demais: compara base (provider/id) ignorando esforço quando o atual não o informa.
  const pa = lerModelo(a);
  const pe = lerModelo(e);
  return (pa?.modelo || '').toLowerCase() === (pe?.modelo || '').toLowerCase();
}

export function verificarModeloComando({ cfg, ia, texto, modeloAtual }) {
  const cmd = comandoDoPrompt(texto);
  if (!cmd || !COMANDOS_TRAVA_MODELO.has(cmd.comando) || cmd.forcar) return null;

  const papel = PAPEL_DO_COMANDO[cmd.comando];
  const esperado = cfg?.ias?.[ia]?.[papel];
  if (!esperado || esperado === 'inherit') {
    return {
      aviso: `/kit-${cmd.comando} sem modelo fixo configurado para "${papel}". Configure globalmente com /kit-configurar-global (ou no terminal: kit configurar-global ${ia} ${papel} "<modelo>") para evitar rodar em modelo mais fraco.`,
    };
  }

  const atual = String(modeloAtual || '').trim();
  if (!atual) return null;
  if (modelosEquivalentes(ia, atual, esperado)) return null;

  return {
    bloquear: `/kit-${cmd.comando} exige o modelo configurado para "${papel}": ${esperado}, mas esta sessão está em ${atual}. Troque o modelo (/model) ou inicie pelo terminal: kit ${cmd.comando} "<pedido>" (para ignorar uma vez, adicione --forcar).`,
  };
}

let cacheModelosAgy = null;
export function listarModelosAgy({ executar = execFileSync } = {}) {
  if (cacheModelosAgy && executar === execFileSync) return cacheModelosAgy;
  try {
    const out = executar('agy', ['models'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10000, windowsHide: true });
    const lista = String(out || '').split(/\r?\n/).map((l) => {
      const m = l.trim().match(/^(\S+)\s+(.+)$/);
      return m ? { id: m[1].trim(), nome: m[2].trim() } : null;
    }).filter(Boolean);
    if (executar === execFileSync && lista.length) cacheModelosAgy = lista;
    return lista;
  } catch {
    return [];
  }
}

export function resolverModeloCli(ia, valor, { esforco = '', modelosAgy = null } = {}) {
  const parsed = lerModelo(String(valor || '').trim());
  let modelo = parsed?.modelo || '';
  const esf = esforco || parsed?.esforco || '';
  if (!modelo || modelo === 'inherit') return { modelo: '', esforco: esf };

  if (ia === 'antigravity') {
    // Se já é ID de CLI (ex.: gemini-4-neon-high), devolve direto.
    if (/^(?:gemini|claude)-[\w.-]+$/i.test(modelo)) return { modelo, esforco: esf };
    const lista = modelosAgy ?? listarModelosAgy();
    const alvo = normalizarAgy(modelo);
    const exato = lista.find((m) => m.nome.toLowerCase() === modelo.toLowerCase() || m.id.toLowerCase() === modelo.toLowerCase());
    if (exato) return { modelo: exato.id, esforco: esf };
    const porNorm = lista.find((m) => {
      const nm = normalizarAgy(m.id);
      if (['pro', 'flash', 'flash-lite', 'flash_lite'].includes(alvo.base)) {
        return casaPresetAgy(nm.base, alvo.base);
      }
      return nm.base === alvo.base && (!alvo.esforco || nm.esforco === alvo.esforco);
    });
    if (porNorm) return { modelo: porNorm.id, esforco: esf };
  }

  return { modelo, esforco: esf };
}

export function papelParaComando(comando) {
  return PAPEL_DO_COMANDO[comando] || 'orquestrar';
}

export function modeloParaComando(cfg, ia, comando) {
  const ias = cfg?.ias?.[ia] || {};
  const papel = papelParaComando(comando);
  const direto = ias[papel];
  if (direto && direto !== 'inherit') return { papel, valor: direto };
  // Para revisar, se não definiu revisar, cai para orquestrar antes de herdar.
  if (comando === 'revisar' && ias.orquestrar && ias.orquestrar !== 'inherit') {
    return { papel: 'orquestrar', valor: ias.orquestrar };
  }
  return { papel, valor: '' };
}

export function montarComandoInterativo({ ia, comando, pedido = '', modelo = '', esforco = '', modelosAgy = null }) {
  const prompt = pedido ? `/kit-${comando} ${pedido}`.trim() : `/kit-${comando}`;
  const res = resolverModeloCli(ia, modelo, { esforco, modelosAgy });
  const win = process.platform === 'win32';

  if (ia === 'antigravity') {
    const args = [
      ...(res.modelo ? ['--model', res.modelo] : []),
      ...(res.esforco ? ['--effort', res.esforco] : []),
      '-i', prompt,
    ];
    return { bin: 'agy', args, shell: false, modelo: res.modelo, esforco: res.esforco, prompt };
  }
  if (ia === 'claude') {
    const args = [
      ...(res.modelo ? ['--model', res.modelo] : []),
      ...(res.esforco ? ['--effort', res.esforco] : []),
      prompt,
    ];
    return { bin: 'claude', args, shell: win, modelo: res.modelo, esforco: res.esforco, prompt };
  }
  if (ia === 'opencode') {
    const modeloOc = res.modelo && res.esforco && !String(modelo).includes('#') ? `${res.modelo}#${res.esforco}` : (modelo || res.modelo);
    const args = [
      '--agent', 'orquestrador',
      ...(modeloOc ? ['--model', modeloOc] : []),
      '--prompt', prompt,
    ];
    return { bin: 'opencode', args, shell: win, modelo: modeloOc, esforco: '', prompt };
  }
  throw new Error(`IA não suportada: ${ia}. Use: antigravity, claude ou opencode`);
}

export function iniciarSessaoInterativa(cfg, { comando, pedido = '', ia = '', modelo = '', esforco = '', simular = false, cwd = process.cwd(), modelosAgy = null, verificar = verificarIa, executar = spawnSync } = {}) {
  const escolhida = detectarIa(ia);
  const info = modeloParaComando(cfg, escolhida, comando);
  const valorModelo = modelo || info.valor;
  const exigeModelo = COMANDOS_TRAVA_MODELO.has(comando);

  if (exigeModelo && !valorModelo) {
    throw new Error(`nenhum modelo configurado para "${info.papel}" em ${escolhida}. Configure globalmente: kit configurar-global ${escolhida} ${info.papel} "<modelo>" (ou passe --modelo)`);
  }

  const plano = montarComandoInterativo({ ia: escolhida, comando, pedido, modelo: valorModelo, esforco, modelosAgy });

  if (simular) {
    return {
      status: 0,
      ia: escolhida,
      papel: info.papel,
      ...plano,
      texto: `SIMULAÇÃO (${escolhida} · papel ${info.papel} · modelo ${plano.modelo || 'padrão da IA'}${plano.esforco ? ` · esforço ${plano.esforco}` : ''})\n${plano.bin} ${plano.args.map((a) => (/\s/.test(a) ? JSON.stringify(a) : a)).join(' ')}`,
    };
  }

  if (verificar) verificar(escolhida);
  const env = { ...process.env };
  delete env.CLAUDECODE;
  delete env.CLAUDE_CODE_ENTRYPOINT;
  delete env.CLAUDE_CODE_SESSION_ID;
  delete env.ANTIGRAVITY_CONVERSATION_ID;

  const r = executar(plano.bin, plano.args, { cwd, env, stdio: 'inherit', shell: plano.shell });
  if (r.error) throw new Error(`não foi possível iniciar ${plano.bin}: ${r.error.message}`);
  return { status: r.status ?? 0, ia: escolhida, papel: info.papel, ...plano };
}
