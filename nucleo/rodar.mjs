// Execução contínua em sessões novas: roda um lote por sessão (contexto limpo), pula decisões críticas e resume no fim.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { faltasDe } from './andamento.mjs';
import { autocorrigirKit, modoAutoAplicar } from './autocorrigir.mjs';
import { barras } from './caminhos.mjs';
import { executarComLimite } from './comlimite.mjs';
import { INSTALADO, lerJson, lerModelo } from './config.mjs';
import { custoDesde } from './custo.mjs';
import { atualizar, garantirPasta } from './estado.mjs';
import { usaLocal } from './local.mjs';
import { disjuntor, listarMelhorias } from './melhorias.mjs';
import { notificarSemEsperar } from './notificar.mjs';
import { acharTask, ehRiscoAlto, listarTasks, sobrepoe } from './tarefas.mjs';

const arquivoPendencias = (raiz) => path.join(raiz, '.kit', 'pendencias.json');
export const arquivoPausa = (raiz) => path.join(raiz, '.kit', 'pausar.flag');
export const estaPausado = (raiz) => fs.existsSync(arquivoPausa(raiz));

export function pausarRodar(raiz, ativo = true) {
  const dir = garantirPasta(raiz);
  const f = path.join(dir, 'pausar.flag');
  if (ativo) fs.writeFileSync(f, `${new Date().toISOString()}\n`);
  else fs.rmSync(f, { force: true });
  return ativo;
}

export function lerPendencias(raiz) {
  try {
    const v = JSON.parse(fs.readFileSync(arquivoPendencias(raiz), 'utf8'));
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

function gravarPendencias(raiz, lista) {
  const dir = garantirPasta(raiz);
  const f = path.join(dir, 'pendencias.json');
  if (!lista.length) { fs.rmSync(f, { force: true }); return; }
  fs.writeFileSync(f, `${JSON.stringify(lista, null, 2)}\n`);
}

export function registrarPendencia(raiz, { id, titulo = '', motivo, recomendacao = '' }) {
  const atual = lerPendencias(raiz).filter((p) => p.id !== id);
  atual.push({
    id,
    titulo: String(titulo || '').trim(),
    motivo: String(motivo || 'decisão crítica pendente').trim(),
    recomendacao: String(recomendacao || '').trim(),
    quando: new Date().toISOString(),
  });
  gravarPendencias(raiz, atual);
  return atual;
}

export function removerPendencia(raiz, alvo) {
  const atual = lerPendencias(raiz);
  if (alvo === 'todas') { gravarPendencias(raiz, []); return atual.length; }
  const resto = atual.filter((p) => p.id !== alvo);
  gravarPendencias(raiz, resto);
  return atual.length - resto.length;
}

function casaAlvo(cfg, t, alvo) {
  if (!alvo) return true;
  if (/^T-\d+[a-z]?$/i.test(alvo)) return t.id.toUpperCase() === alvo.toUpperCase();
  const q = alvo.toLowerCase();
  const rel = barras(path.relative(cfg.raiz, t.arquivo)).toLowerCase();
  return t.grupo.toLowerCase().includes(q) || path.basename(t.arquivo, '.md').toLowerCase().includes(q) || rel.includes(q);
}

// Frase solta como alvo filtraria tudo e a fila acabaria "pronta" sem executar nada.
function conferirAlvo(cfg, alvo) {
  if (!alvo) return;
  const todas = listarTasks(cfg, { arquivadas: true });
  if (todas.some((t) => casaAlvo(cfg, t, alvo))) return;
  const abertas = todas.filter((t) => !t.feita).map((t) => t.id);
  throw new Error(`alvo "${alvo}" não casa com nenhuma task, sprint ou plano: nada foi executado. Use um só (T-012, S-1 ou nome do plano) ou deixe vazio para todas. Abertas: ${abertas.join(', ') || 'nenhuma'}`);
}

// Próximo lote executável respeitando alvo, dependências e tasks puladas por decisão crítica.
export function selecionarLote(cfg, { alvo = '', pular = new Set() } = {}) {
  const todas = listarTasks(cfg, { arquivadas: true });
  const feitas = new Set(todas.filter((t) => t.feita).map((t) => t.id));
  const lote = [];
  for (const t of todas) {
    if (t.feita || pular.has(t.id) || !casaAlvo(cfg, t, alvo)) continue;
    if (!t.dep.every((d) => feitas.has(d))) continue;
    if (lote.length < cfg.limites.paralelo && !lote.some((o) => sobrepoe(o, t))) lote.push(t);
  }
  return lote;
}

const ehRiscoBaixo = (t) => /^\s*baixo\b/i.test(t?.campos?.RISCO || '');

// Agrupa cadeia sequencial (T-001 -> T-002 -> T-003) do mesmo plano e explicitamente de RISCO baixo na mesma sessão CLI para cortar cold-starts.
export function selecionarBloco(cfg, { alvo = '', pular = new Set(), maxTasks = 1 } = {}) {
  const lote = selecionarLote(cfg, { alvo, pular });
  if (lote.length !== 1 || maxTasks <= 1 || !ehRiscoBaixo(lote[0]) || ehRiscoAlto(lote[0])) return lote;
  const todas = listarTasks(cfg, { arquivadas: true });
  const feitas = new Set(todas.filter((t) => t.feita).map((t) => t.id));
  const bloco = [lote[0]];
  const noBloco = new Set([lote[0].id]);
  feitas.add(lote[0].id);
  const arquivoBase = lote[0].arquivo;
  while (bloco.length < maxTasks) {
    const prox = todas.find((t) => !t.feita && !noBloco.has(t.id) && !pular.has(t.id)
      && casaAlvo(cfg, t, alvo)
      && t.arquivo === arquivoBase
      && ehRiscoBaixo(t)
      && !ehRiscoAlto(t)
      && t.dep.length > 0
      && t.dep.some((d) => noBloco.has(d))
      && t.dep.every((d) => feitas.has(d)));
    if (!prox) break;
    bloco.push(prox);
    noBloco.add(prox.id);
    feitas.add(prox.id);
  }
  return bloco;
}

export function dependentesDe(cfg, bloqueadas, alvo = '') {
  const abertas = listarTasks(cfg).filter((t) => !t.feita && casaAlvo(cfg, t, alvo));
  const travadas = new Set(bloqueadas);
  let mudou = true;
  while (mudou) {
    mudou = false;
    for (const t of abertas) {
      if (travadas.has(t.id)) continue;
      if (t.dep.some((d) => travadas.has(d))) { travadas.add(t.id); mudou = true; }
    }
  }
  return abertas.filter((t) => travadas.has(t.id) && !bloqueadas.has(t.id));
}

export function colherCriticos(saida) {
  const achados = [];
  const re = /^\W*CRITICO:\s*(T-\d+[a-z]?)\s*[—–-]\s*([^|\r\n]+?)(?:\s*\|\s*RECOMENDA[CÇ][AÃ]O:\s*(.+))?$/gim;
  for (const m of String(saida || '').matchAll(re)) {
    // Como no plano: T-042b, não T-042B. Com a caixa trocada, a mesma pendência entraria duas vezes.
    achados.push({ id: `T-${m[1].slice(2).toLowerCase()}`, motivo: m[2].trim(), recomendacao: (m[3] || '').trim() });
  }
  return achados;
}

export function detectarIa(preferida = '') {
  if (preferida) return preferida;
  if (process.env.ANTIGRAVITY_CONVERSATION_ID || process.env.ANTIGRAVITY_LS_ADDRESS) return 'antigravity';
  if (process.env.CLAUDECODE || process.env.CLAUDE_CODE_ENTRYPOINT) return 'claude';
  if (process.env.OPENCODE) return 'opencode';
  const reg = lerJson(path.join(INSTALADO(), 'instalado.json')).valor;
  for (const ia of ['antigravity', 'claude', 'opencode']) if (reg?.ias?.includes(ia)) return ia;
  return 'antigravity';
}

export function promptDoLote(lote, { cli, semCommits = false } = {}) {
  const ids = lote.map((t) => t.id).join(' ');
  const lista = lote.map((t) => `${t.id}: ${t.titulo}`).join(' | ');
  const encadeado = lote.length > 1 && lote.some((t, i) => i > 0 && t.dep.some((d) => lote.slice(0, i).some((x) => x.id === d)));
  return [
    `/kit-executar ${ids}${semCommits ? ' sem commits' : ''}`,
    '',
    encadeado
      ? `MODO AUTÔNOMO (bloco sequencial na mesma sessão — sem cold-start extra). Execute em ordem: ${lote.map((t) => t.id).join(' → ')} (${lista}).`
      : `MODO AUTÔNOMO (sessão nova, contexto limpo). Execute SOMENTE este lote: ${lista}.`,
    'Regras adicionais desta execução:',
    '- NÃO replaneje tasks já válidas, NÃO mexa em tasks fora deste lote e NÃO invente regra de negócio ausente: se faltar definição de negócio sem desempate, registre CRITICO: em vez de alterar o plano.',
    '- Não peça confirmação ao usuário. Decisões técnicas não críticas: escolha a melhor opção (padrão do projeto > mais simples > mais reversível), registre em DECISOES e siga.',
    '- Autonomia operacional no projeto: se um agente bater em bloqueio legítimo ou devolver `FALTA:` evidente (ex.: arquivo auxiliar como `.lpi`/`.csproj`/índice faltando em `ARQ`, contrato/referência faltando em `LER` ou `leituraLivre`, ou comando fixo documentado nas regras do projeto faltando em `comandosExtras` / `comandos` do `.kit/config.json`), corrija a task ou o `.kit/config.json` autonomamente (rode `sincronizar` se alterou agentes/modelos, revalide com `validar`) e re-delegue. Não transforme erro de config/escopo do projeto em `CRITICO:`.',
    `- Ao terminar o lote, prefira \`${cli} fechar ${ids}${semCommits ? ' --sem-commits' : ' --commit "<mensagem>"'}\` (um único comando que checa diff, compila reaproveitando prova, verifica, conclui, processa aprendizados, arquiva e commita), seguido de \`${cli} publicar\` no fim, salvo se "sem commits" foi pedido.`,
    `- Ollama não ligou (${cli} local ligar falhou): não execute nada, não use a nuvem no lugar e não registre pendência. Escreva no final uma linha exata: AMBIENTE: <motivo>`,
    '- Se alguma task exigir DECISÃO CRÍTICA (ação destrutiva/irreversível, dinheiro/produção/segurança com risco de dano, ambiguidade sem desempate ou 3 rodadas reprovadas):',
    '  1) NÃO execute nem chute essa task.',
    `  2) Registre imediatamente: ${cli} pendencias registrar <T-xxx> "<o que precisa decidir>" "<sua recomendacao>"`,
    '  3) Escreva no final uma linha exata: CRITICO: <T-xxx> — <o que precisa decidir> | RECOMENDACAO: <sua recomendacao>',
    '  4) Siga executando as demais tasks deste lote que não dependam dela.',
  ].join('\n');
}

// Confere antes do laço se a CLI da IA está no PATH e (no Claude) com login ativo: falha de ambiente não vira pendência da task.
export function verificarIa(ia, { executar = spawnSync } = {}) {
  const win = process.platform === 'win32';
  const bin = { antigravity: 'agy', claude: 'claude', opencode: 'opencode' }[ia];
  if (!bin) throw new Error(`IA não suportada em rodar: ${ia}. Use: antigravity, claude ou opencode`);
  const ver = executar(bin, ['--version'], { shell: win && bin !== 'agy', encoding: 'utf8', timeout: 15000, windowsHide: true });
  if (ver.error || ver.status !== 0) {
    throw new Error(`CLI "${bin}" não encontrada ou indisponível no PATH. Instale a CLI de ${ia} ou rode com outra IA (--ia antigravity|claude|opencode).`);
  }
  if (ia === 'claude') {
    const auth = executar('claude', ['auth', 'status'], { shell: win, encoding: 'utf8', timeout: 15000, windowsHide: true });
    const saida = `${auth.stdout || ''}${auth.stderr || ''}`.trim();
    let deslogado = auth.error || auth.status !== 0;
    if (!deslogado) {
      try { deslogado = JSON.parse(saida).loggedIn === false; } catch { deslogado = /"loggedIn"\s*:\s*false|\bnot\s+logged\s+in\b/i.test(saida); }
    }
    if (deslogado) throw new Error('CLI "claude" sem login ativo (auth status loggedIn: false). Rode "claude auth login" no terminal e tente novamente.');
  }
}

export function executarSessaoCli({ ia, prompt, cwd, modelo = '', esforco = '', minutos = 0, executar = executarComLimite }) {
  const env = { ...process.env };
  delete env.CLAUDECODE;
  delete env.CLAUDE_CODE_ENTRYPOINT;
  delete env.CLAUDE_CODE_SESSION_ID;
  delete env.ANTIGRAVITY_CONVERSATION_ID;
  const win = process.platform === 'win32';
  const parsed = lerModelo(modelo);
  const mod = parsed?.modelo || '';
  const esf = esforco || parsed?.esforco || '';

  if (ia === 'antigravity') {
    const args = ['-p', prompt, '--mode', 'auto', '--dangerously-skip-permissions', ...(mod ? ['--model', mod] : []), ...(esf ? ['--effort', esf] : [])];
    const r = executar('agy', args, { minutos, cwd, env, encoding: 'utf8', maxBuffer: 20e6, windowsHide: true });
    return { status: r.status ?? (r.error ? 1 : 0), saida: `${r.stdout || ''}${r.stderr || ''}${r.error ? `\n${r.error.message}` : ''}` };
  }
  if (ia === 'claude') {
    // Sem isto o "claude -p" encerra o subagente em segundo plano 10 min depois do último turno e a task fica pela metade.
    // 0 = sem limite, nos dois lados. Fonte: code.claude.com/docs/en/headless
    env.CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS ??= String(minutos * 60e3);
    const args = ['-p', '--permission-mode', 'auto', ...(mod ? ['--model', mod] : []), ...(esf ? ['--effort', esf] : [])];
    const r = executar('claude', args, { minutos, cwd, env, input: prompt, shell: win, encoding: 'utf8', maxBuffer: 20e6, windowsHide: true });
    return { status: r.status ?? (r.error ? 1 : 0), saida: `${r.stdout || ''}${r.stderr || ''}${r.error ? `\n${r.error.message}` : ''}` };
  }
  if (ia === 'opencode') {
    const modeloOc = mod && esf && !modelo.includes('#') ? `${mod}#${esf}` : modelo;
    const tmp = path.join(os.tmpdir(), `kit-rodar-${process.pid}-${Date.now()}.md`);
    fs.writeFileSync(tmp, prompt);
    try {
      const args = ['run', '--agent', 'orquestrador', '--auto', ...(modeloOc ? ['--model', modeloOc] : []), '--file', tmp, 'Siga exatamente as instrucoes do arquivo anexado.'];
      const r = executar('opencode', args, { minutos, cwd, env, shell: win, encoding: 'utf8', maxBuffer: 20e6, windowsHide: true });
      return { status: r.status ?? (r.error ? 1 : 0), saida: `${r.stdout || ''}${r.stderr || ''}${r.error ? `\n${r.error.message}` : ''}` };
    } finally {
      try { fs.rmSync(tmp, { force: true }); } catch { /* ok */ }
    }
  }
  throw new Error(`IA não suportada em rodar: ${ia}. Use: antigravity, claude ou opencode`);
}

// Pelo CLI porque a espera é assíncrona e o laço não é. Devolve '' (pode seguir) ou o motivo para parar.
export function ligarLocal(cfg, { executar = spawnSync } = {}) {
  if (!usaLocal(cfg)) return '';
  const r = executar(process.execPath, [path.join(import.meta.dirname, '..', 'cli.mjs'), 'local', 'ligar'], { cwd: cfg.raiz, encoding: 'utf8', timeout: 90000, windowsHide: true });
  if (r.status === 0) return '';
  return `${r.stdout || ''}${r.stderr || ''}`.trim() || r.error?.message || 'Ollama não ligou';
}

const ERRO_PERMISSAO = /permission check failed|user denied permission/i;
// Só no começo da linha: resposta que apenas cita a mensagem não é limite de uso.
const LIMITE_USO = /^\W*(You['’]ve hit your\b.{0,40}\blimit\b|Claude AI usage limit reached)/i;
const AMBIENTE = /^\W*AMBIENTE:\W*(\S.*)$/;

function erroAmbienteSessao(res, { concluiuNoLote = false } = {}) {
  const texto = String(res.saida || '').trim();
  const linhas = texto.split(/\r?\n/).filter((l) => l.trim());
  const perm = linhas.find((l) => ERRO_PERMISSAO.test(l));
  if (perm) return `CLI negou permissão na sessão não-interativa: ${perm.trim().slice(0, 240)}`;
  const limite = linhas.find((l) => LIMITE_USO.test(l));
  if (limite) return `Limite de uso da IA atingido: ${limite.trim().slice(0, 240)}. Rode de novo depois desse horário ou com outra IA (--ia).`;
  const ambiente = linhas.map((l) => l.match(AMBIENTE)?.[1]).find(Boolean);
  if (ambiente) return `Ambiente: ${ambiente.trim().slice(0, 240)}`;
  if (!res.status && !texto && !concluiuNoLote) return 'CLI encerrou com código 0 e saída vazia sem executar a task.';
  return '';
}

function headAtual(raiz) {
  try { return execFileSync('git', ['-C', raiz, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).trim(); } catch { return ''; }
}

// Sessão que publica de dentro de uma worktree atualiza só a pasta dela: aqui a task ainda pareceria aberta.
// Só avança em checkout limpo e sem commit próprio; qualquer outra situação fica como está.
function trazerPublicado(raiz) {
  const git = (...a) => execFileSync('git', ['-C', raiz, ...a], { env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' }, encoding: 'utf8', timeout: 60e3, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).trim();
  try {
    git('rev-parse', '--abbrev-ref', '@{u}');
    if (git('status', '--porcelain', '--untracked-files=no')) return;
    git('fetch', '--quiet');
    git('merge', '--ff-only', '--quiet', '@{u}');
  } catch { /* sem remoto, sem rede ou com commit próprio: vale o que está no disco */ }
}

function commitsDesde(raiz, antes) {
  if (!antes) return [];
  try {
    return execFileSync('git', ['-C', raiz, 'log', '--oneline', `${antes}..HEAD`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).trim().split('\n').filter(Boolean);
  } catch { return []; }
}

export function formatarResumo({ concluidas, pendencias, aguardando, commits, rodadas, limite, interrompidoPorLimite, interrompidoPorDisjuntor, interrompidoPorErro, interrompidoPorPausa, interrompidoPorOrcamento, cli }) {
  const linhas = ['# RESUMO DA EXECUÇÃO AUTÔNOMA'];
  if (interrompidoPorDisjuntor) linhas.push(`⚠️ ${interrompidoPorDisjuntor}`);
  if (interrompidoPorErro) linhas.push(`⚠️ ${interrompidoPorErro}`);
  if (interrompidoPorPausa) linhas.push('⏸️ Execução pausada a pedido do usuário (pausa limpa entre lotes).');
  if (interrompidoPorOrcamento) linhas.push(`⏱️ ${interrompidoPorOrcamento}`);
  linhas.push(`Sessões executadas: ${rodadas}${interrompidoPorLimite ? ` (parou no limite de ${limite})` : ''}`);
  linhas.push(`Concluídas: ${concluidas.length}${concluidas.length ? ` — ${concluidas.map((t) => `${t.id} (${t.titulo})`).join(' · ')}` : ''}`);
  if (commits.length) linhas.push(`Commits:\n${commits.map((c) => `- ${c}`).join('\n')}`);

  if (pendencias.length) {
    linhas.push(`\n## DECISÕES CRÍTICAS PENDENTES (${pendencias.length})`);
    for (const p of pendencias) {
      linhas.push(`- ${p.id}${p.titulo ? ` (${p.titulo})` : ''}: ${p.motivo}${p.recomendacao ? `\n  Recomendação: ${p.recomendacao}` : ''}`);
    }
    if (aguardando.length) linhas.push(`Tasks aguardando essas decisões: ${aguardando.map((t) => t.id).join(', ')}`);
    linhas.push(`Depois de decidir: ${cli} pendencias resolver <T-xxx> (ou "todas") e rode novamente.`);
  } else {
    linhas.push(`\n## DECISÕES CRÍTICAS PENDENTES\n${interrompidoPorErro || interrompidoPorDisjuntor ? 'Nenhuma (execução interrompida antes de concluir a fila).' : 'Nenhuma. Tudo pronto.'}`);
  }
  return linhas.join('\n');
}

export function rodarFila(cfg, { ia = '', alvo = '', modelo = '', esforco = '', limite = 20, minutos = cfg.limites.minutosPorSessao, minutosTotal = cfg.limites.minutosTotaisRodar || 0, custoMax = cfg.limites.custoMaximoRodar || 0, tasksPorSessao, semCommits = false, simular = false, semAutocorrigir = false, cli = 'kit', log = () => {}, executarSessao = executarSessaoCli, verificar = null, autocorrigir = null, prepararLocal = null, notificarFn = notificarSemEsperar } = {}) {
  conferirAlvo(cfg, alvo);
  const escolhida = detectarIa(ia);
  const modeloEfetivo = modelo || cfg.ias?.[escolhida]?.orquestrar || '';
  const maxPorSessao = tasksPorSessao !== undefined
    ? Math.max(1, Number(tasksPorSessao) || 1)
    : (cfg.execucao?.perfil === 'rigoroso' ? 1 : Math.max(1, Number(cfg.execucao?.tasksPorSessao ?? 3)));
  const pular = new Set(lerPendencias(cfg.principal).map((p) => p.id));
  const concluidas = [];
  const headInicial = headAtual(cfg.raiz);
  const inicioFila = Date.now();
  const inicioIso = new Date(inicioFila).toISOString();
  const nomeProj = path.basename(cfg.principal);
  let rodadas = 0;

  if (simular) {
    const lote = selecionarBloco(cfg, { alvo, pular, maxTasks: maxPorSessao });
    return {
      concluidas,
      pendencias: lerPendencias(cfg.principal),
      aguardando: dependentesDe(cfg, pular, alvo),
      rodadas: 0,
      texto: lote.length
        ? `SIMULAÇÃO (${escolhida}): próximo lote = ${lote.map((t) => `${t.id} ${t.titulo}`).join(' · ')}${pular.size ? `\nPuladas por pendência crítica: ${[...pular].join(', ')}` : ''}`
        : `SIMULAÇÃO (${escolhida}): nenhuma task pronta para executar${pular.size ? ` (pendências críticas: ${[...pular].join(', ')})` : ''}.`,
    };
  }

  const checar = verificar ?? (executarSessao === executarSessaoCli ? verificarIa : null);
  const ligar = prepararLocal ?? (executarSessao === executarSessaoCli ? ligarLocal : null);
  const autoCfg = cfg.autocorrigir || { ativo: true, maxTentativas: 1, autoAplicar: 'tudo' };
  const maxAuto = semAutocorrigir || autoCfg.ativo === false ? 0 : Math.max(0, Number(autoCfg.maxTentativas ?? 1));
  const modoAuto = modoAutoAplicar(autoCfg.autoAplicar ?? 'tudo');
  const fnAuto = autocorrigir ?? (executarSessao === executarSessaoCli && maxAuto > 0
    ? (motivo) => autocorrigirKit({ cfg, ia: escolhida, modelo: modeloEfetivo, cli, motivoDisjuntor: motivo, executarSessao: (o) => executarSessao({ ...o, esforco, minutos }), log })
    : null);
  let tentativasAuto = 0;
  let verificado = false;
  let interrompidoPorDisjuntor = '';
  let interrompidoPorErro = '';
  let interrompidoPorPausa = false;
  let interrompidoPorOrcamento = '';
  let autocorrecaoPronta = false;

  const isolarReprocessos = (parada) => {
    if (semAutocorrigir || autoCfg.ativo === false || modoAuto === 'nunca') return false;
    if (parada.temProblemasKit || !parada.estourosReprocessos?.length) return false;
    const ids = [];
    for (const { id: tid, n } of parada.estourosReprocessos) {
      ids.push(tid);
      pular.add(tid);
      if (!lerPendencias(cfg.principal).some((p) => p.id === tid)) {
        const t = acharTask(cfg, tid);
        registrarPendencia(cfg.principal, {
          id: tid,
          titulo: t?.titulo || '',
          motivo: `task atingiu ${n} reprocessos (disjuntor)`,
          recomendacao: 'Revise o bloqueio ou divida a task, resolva a pendência e rode novamente.',
        });
      }
    }
    atualizar(cfg.principal, (e) => {
      for (const tid of ids) {
        delete e.reprocessos[tid];
        delete e.rodadas[tid];
        if (e.iniciados) for (const k of Object.keys(e.iniciados)) if (k.startsWith(`${tid}:`)) delete e.iniciados[k];
      }
    });
    log(`[disjuntor] task(s) com reprocessos excessivos movida(s) para pendências (${ids.join(', ')}); retomando a fila.`);
    return !disjuntor(cfg);
  };

  const tentarCurarDisjuntor = (parada) => {
    // Disjuntor disparou só por reprocessos de task e sem melhorias abertas do kit: isola a task e continua a fila.
    if (!parada.temProblemasKit && parada.estourosReprocessos?.length && !listarMelhorias({ projeto: nomeProj }).length) {
      if (isolarReprocessos(parada)) return true;
    }
    if (!fnAuto || tentativasAuto >= maxAuto) return false;
    if (checar && !verificado) { checar(escolhida); verificado = true; }
    tentativasAuto++;
    log(`[autocorreção ${tentativasAuto}/${maxAuto}] Disjuntor disparou — tentando corrigir o kit automaticamente...`);
    const r = fnAuto(parada.texto);
    if (r?.ok && !disjuntor(cfg)) {
      log(`[autocorreção] ${r.motivo || 'Disjuntor liberado.'} Retomando a fila.`);
      return true;
    }
    const restante = disjuntor(cfg);
    if (restante && isolarReprocessos(restante)) return true;
    if (r?.aguardaAprovacao) autocorrecaoPronta = true;
    interrompidoPorDisjuntor = r?.aguardaAprovacao ? `Fila parada: ${r.motivo}` : `${parada.texto}\nAutocorreção não resolveu: ${r?.motivo || 'disjuntor continuou ativo'}`;
    log(interrompidoPorDisjuntor);
    return false;
  };

  while (rodadas < limite) {
    if (estaPausado(cfg.principal)) {
      interrompidoPorPausa = true;
      pausarRodar(cfg.principal, false);
      log('⏸️ Pausa limpa solicitada (.kit/pausar.flag). Encerrando antes do próximo lote.');
      break;
    }
    if (minutosTotal > 0 && (Date.now() - inicioFila) >= minutosTotal * 60e3) {
      interrompidoPorOrcamento = `Tempo total da fila atingiu o teto de ${minutosTotal} min.`;
      log(`⏱️ ${interrompidoPorOrcamento}`);
      break;
    }
    if (custoMax > 0) {
      const gasto = custoDesde(nomeProj, inicioIso);
      if (gasto >= custoMax) {
        interrompidoPorOrcamento = `Custo estimado da fila ($${gasto.toFixed(4)}) atingiu o teto de $${custoMax}.`;
        log(`⏱️ ${interrompidoPorOrcamento}`);
        break;
      }
    }
    const paradaAntes = disjuntor(cfg);
    if (paradaAntes) {
      if (tentarCurarDisjuntor(paradaAntes)) continue;
      if (!interrompidoPorDisjuntor) {
        interrompidoPorDisjuntor = paradaAntes.texto;
        log(paradaAntes.texto);
      }
      break;
    }
    const lote = selecionarBloco(cfg, { alvo, pular, maxTasks: maxPorSessao });
    if (!lote.length) break;
    if (checar && !verificado) { checar(escolhida); verificado = true; }
    // A cada lote: o Ollama pode cair no meio da fila.
    const semLocal = ligar?.(cfg);
    if (semLocal) {
      interrompidoPorErro = semLocal;
      log(`⚠️ ${semLocal}`);
      break;
    }
    rodadas++;
    log(`[sessão ${rodadas}/${limite} · ${escolhida}] ${lote.map((t) => t.id).join(', ')}`);
    const prompt = promptDoLote(lote, { cli, semCommits });
    const res = executarSessao({ ia: escolhida, prompt, cwd: cfg.raiz, modelo: modeloEfetivo, esforco, minutos });

    for (const c of colherCriticos(res.saida)) {
      const t = acharTask(cfg, c.id);
      if (!lerPendencias(cfg.principal).some((p) => p.id === c.id)) {
        registrarPendencia(cfg.principal, { id: c.id, titulo: t?.titulo || '', motivo: c.motivo, recomendacao: c.recomendacao });
      }
    }

    const paradaDepois = disjuntor(cfg);
    const pendenciasAgora = new Set(lerPendencias(cfg.principal).map((p) => p.id));
    if (lote.some((t) => acharTask(cfg, t.id)?.feita === false)) trazerPublicado(cfg.raiz);
    let concluiuNoLote = false;
    const naoConcluidas = [];
    for (const t of lote) {
      const atual = acharTask(cfg, t.id);
      if (!atual || atual.feita) {
        concluidas.push(t);
        removerPendencia(cfg.principal, t.id);
        concluiuNoLote = true;
      } else {
        naoConcluidas.push({ t, atual });
      }
    }
    if (paradaDepois) {
      if (tentarCurarDisjuntor(paradaDepois)) continue;
      if (!interrompidoPorDisjuntor) {
        interrompidoPorDisjuntor = paradaDepois.texto;
        log(paradaDepois.texto);
      }
      break;
    }
    const erroSessao = naoConcluidas.some(({ t }) => !pendenciasAgora.has(t.id))
      ? erroAmbienteSessao(res, { concluiuNoLote })
      : '';
    if (erroSessao) {
      interrompidoPorErro = erroSessao;
      log(`⚠️ ${erroSessao}`);
      break;
    }
    for (const { t, atual } of naoConcluidas) {
      pular.add(t.id);
      if (!pendenciasAgora.has(t.id)) {
        // A recusa do concluir diz o que falta; o fim da resposta costuma falar de outra coisa.
        const faltas = faltasDe(cfg, atual).join('; ');
        const resumoErro = String(res.saida || '').trim().split(/\r?\n/).filter((l) => l.trim()).slice(-2).join(' | ').slice(0, 240);
        registrarPendencia(cfg.principal, {
          id: t.id,
          titulo: t.titulo,
          motivo: res.status ? `sessão falhou (código ${res.status}): ${resumoErro || 'sem saída'}` : `sessão encerrou sem concluir a task: ${faltas || `nada impede, só faltou rodar concluir ${t.id}`}`,
          recomendacao: 'Revise o bloqueio ou a task e rode novamente após ajustar.',
        });
      }
    }
  }

  const interrompidoPorLimite = !interrompidoPorDisjuntor && !interrompidoPorErro && !interrompidoPorPausa && !interrompidoPorOrcamento && rodadas >= limite && selecionarLote(cfg, { alvo, pular }).length > 0;
  const pendencias = lerPendencias(cfg.principal);
  const bloqueadas = new Set([...pular, ...pendencias.map((p) => p.id)]);
  const aguardando = dependentesDe(cfg, bloqueadas, alvo);
  const commits = commitsDesde(cfg.raiz, headInicial);
  const texto = formatarResumo({ concluidas, pendencias, aguardando, commits, rodadas, limite, interrompidoPorLimite, interrompidoPorDisjuntor, interrompidoPorErro, interrompidoPorPausa, interrompidoPorOrcamento, cli });
  if (notificarFn) {
    const evento = autocorrecaoPronta ? 'autocorrecao' : interrompidoPorDisjuntor ? 'disjuntor' : interrompidoPorErro ? 'erro' : pendencias.length ? 'critico' : 'fim';
    notificarFn(cfg, {
      evento,
      titulo: `Kit · ${nomeProj} (${evento})`,
      mensagem: `${concluidas.length} concluída(s), ${pendencias.length} pendência(s). ${interrompidoPorErro || interrompidoPorDisjuntor || interrompidoPorOrcamento || ''}`.trim(),
    });
  }
  return { concluidas, pendencias, aguardando, commits, rodadas, interrompidoPorLimite, interrompidoPorDisjuntor, interrompidoPorErro, interrompidoPorPausa, interrompidoPorOrcamento, texto };
}
