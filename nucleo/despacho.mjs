// Ciclo de vida de um subagente: preparar o pedido, vincular, conferir cada ação e encerrar.
// Os adaptadores só traduzem os eventos de cada IA para estas funções.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { anotarPendentes, colher, concluirFila, conferirRetorno, enfileirar, filaEmUso, hashFila, itensEmUso, lerDoEscriba, lerFila, processarFila } from './aprendizados.mjs';
import { registrarAtividade } from './atividade.mjs';
import { barras, casa, lerLista, mesmo, noCheckout, relativo } from './caminhos.mjs';
import { raizPrincipal } from './config.mjs';
import { registrarExecucao } from './custo.mjs';
import { decidir, PERFIS, perfilDe } from './escopo.mjs';
import { atualizar, emAndamento, lerEstado } from './estado.mjs';
import { disjuntor, registrar } from './melhorias.mjs';
import { vault } from './obsidian.mjs';
import { montar, salvarBaseSemGit } from './pacote.mjs';
import { decidirGateLeitor } from './procurar.mjs';
import { checarDiff } from './revisao-rapida.mjs';
import { acharTask, ehRiscoAlto, impeditivos, revisaoDispensavel, revisaoLeve, semTestador, validar } from './tarefas.mjs';
import { acompanhar, conferirRelato, retomar } from './vigia.mjs';

const DIA = 24 * 3600e3;
const MARCA = /\[kit:([0-9a-f]{8})\]/;
// Aceita "TASK: x", "- TASK: x" e "**TASK:** x".
const campo = (texto, nome) => texto.match(new RegExp(`^[\\s>*_-]*${nome}[*_]*:[*_]*[ \\t]*(.+)$`, 'm'))?.[1].trim();
// A palavra pode vir com "FINAL", em negrito ou no meio da linha. O modelo copiado sem escolher ("APROVADO | REPROVADO") não vale.
const NOME_VEREDITO = 'VEREDITO(?:[ \\t]+(?:FINAL|GERAL))?';
const VEREDITO = new RegExp(`(?:^\\W*${NOME_VEREDITO}\\W+|\\b${NOME_VEREDITO}\\**:\\W*)(APROVADO|REPROVADO)\\b(?!\\s*\\|\\s*REPROVADO)(\\W+AMBIENTE\\b)?`, 'gim');
const SEM_DONO = '?';

export const doKit = (agente) => Object.keys(PERFIS).some((p) => agente === p || String(agente).startsWith(`${p}-`));

// Agente que o projeto já tinha (ciot-agent.md): vale como programador, com as mesmas travas.
const proprio = (cfg, agente) => /^[\w-]+$/.test(agente)
  && ['.claude', '.opencode', '.agents'].some((d) => fs.existsSync(path.join(cfg.principal, d, 'agents', `${agente}.md`)));

function alterados(raiz) {
  try {
    const git = (...a) => execFileSync('git', ['-C', raiz, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).split('\n').filter(Boolean);
    const locais = [...git('diff', '--name-only', '--relative', 'HEAD'), ...git('ls-files', '--others', '--exclude-standard')];
    return (locais.length ? locais : git('show', '--name-only', '--relative', '--format=', 'HEAD')).map((caminho) => ({ caminho, faixa: null }));
  } catch {
    return [];
  }
}

// Valida e completa o pedido feito a um subagente. Devolve { prompt } ou { negar: motivo }.
export function preparar(pedido) {
  const r = prepararPedido(pedido);
  if (r.negar && !r.disjuntor) registrar(pedido.cfg, { tipo: 'bloqueio', texto: r.negar, alvo: `delegar ${pedido.agente}`, ia: pedido.ia });
  if (r.negar) registrarAtividade(pedido.cfg, { tipo: 'bloqueio', ia: pedido.ia, agente: pedido.agente, detalhe: r.negar, extra: { acao: 'delegar' } });
  return r;
}

const AGENTES_SEM_LLM = new Set(['construtor', 'verificador']);
const agentesLlm = () => Object.keys(PERFIS).filter((p) => !AGENTES_SEM_LLM.has(p));
const ORCAMENTO_PAPEIS = new Set(['testador', 'programador', 'revisor']);

// Pasta órfã (sem .git ou de outro projeto) não conta como worktree.
function pastaWorktree(cfg, id) {
  const legado = path.join(path.dirname(cfg.principal), `wt-${path.basename(cfg.principal)}-${id}`);
  const padrao = path.join(cfg.principal, '.worktrees', id);
  return [legado, padrao].find((p) => fs.existsSync(path.join(p, '.git')) && mesmo(raizPrincipal(p), cfg.principal)) || null;
}

// Papel ligado em local.papeis: a nuvem só entra depois que o agente local falhou (no código, só em risco baixo, ou após reprovação).
// Só o texto do prompt não segurava: as sessões abriam o subagente da própria IA.
const PAPEL_LOCAL = { testador: 'testar', programador: 'programar', leitor: 'ler', escriba: 'anotar' };
// Leitor e escriba não dependem de task: a falha do local libera a nuvem só por este tempo.
const LIBERACAO_LOCAL_MS = 15 * 60e3;
const SEM_TASK_LOCAL = new Set(['leitor', 'escriba']);
function barrarNuvem({ cfg, agente, base, ia, task, estado, cli, pasta, ler, id }) {
  const papel = PAPEL_LOCAL[base];
  const local = cfg.local || {};
  if (ia === 'ollama' || !papel || !doKit(agente) || !local.ativo || !local.papeis?.includes(papel)) return '';
  const nome = agente === `${base}-forte` ? base : agente;
  const modelo = local.modelosPorPapel?.[papel] || local.modelosPorPapel?.[nome] || local.modelo;
  const cmd = cli || 'kit';
  if (SEM_TASK_LOCAL.has(base)) {
    if (Date.now() - (estado.falhouLocal?.[papel] || 0) < LIBERACAO_LOCAL_MS) return '';
    const lerSemAspas = ler?.replace(/["`]/g, '');
    const opcoes = `${lerSemAspas ? `--ler "${lerSemAspas}" ` : ''}${pasta ? `--pasta "${pasta}" ` : ''}${id ? `--task ${id} ` : ''}`;
    const semLocal = base === 'leitor' ? `use ${cmd} procurar e leitura por faixa` : 'a fila fica guardada: siga e avise o usuário no fim';
    return `"${papel}" é do agente local (${modelo}). Rode: ${cmd} local ${nome} ${opcoes}"${base === 'leitor' ? '<pergunta>' : 'organize a fila'}". `
      + `Se ele falhar 1 vez, a nuvem é liberada. Provedor fora do ar → ${cmd} local ligar; não ligou → ${semLocal}`;
  }
  if (ehRiscoAlto(task)) return '';
  if (estado.rodadas[task.id] || estado.falhouLocal?.[task.id]) return '';
  // Teste ruim não reprova na conferência do kit: no testador, valem as vezes em que o modelo respondeu.
  const limite = cfg.limites?.maxTestadorPorTask ?? 2;
  if (base === 'testador' && limite > 0 && (estado.testadorLocal?.[task.id] || 0) >= limite) return '';
  return `${task.id} é RISCO: baixo e "${papel}" é do agente local (${modelo}). Rode: ${cmd} local ${nome} --task ${task.id} ${pasta ? `--pasta "${pasta}" ` : ''}"<instrução>". `
    + `Se ele falhar 1 vez, a nuvem é liberada nesta task. Provedor fora do ar → ${cmd} local ligar; não ligou → pare e avise o usuário`;
}

// semModelo: edição pronta (TROCAR) que o kit aplica sozinho. Não gasta modelo, então não entra no limite de delegações nem em reprocessos.
function prepararPedido({ cfg, agente, prompt, ia, cli, sessao, semModelo = false }) {
  const texto = String(prompt || '');
  if (!doKit(agente) && !proprio(cfg, agente)) {
    return cfg.agentesLiberados.includes(agente) ? { prompt: texto }
      : { negar: `agente "${agente}" não é do kit. Use: ${agentesLlm().join(', ')}. Para build/verificação: ${cli || 'kit'} compilar / ${cli || 'kit'} verificar. Para busca objetiva: ${cli || 'kit'} procurar` };
  }
  const perfil = perfilDe(agente);
  const campoTask = campo(texto, 'TASK') || '';
  const ids = [...new Set(campoTask.match(/T-\d+[a-z]?/g) || [])];
  const id = ids[0];
  const pastaBruta = campo(texto, 'PASTA')?.replace(/^["'`]|["'`]$/g, '');
  if (ia !== 'ollama' && AGENTES_SEM_LLM.has(perfil.base)) {
    const cmd = cli || 'kit';
    const pastaOpt = pastaBruta ? ` --pasta "${pastaBruta}"` : '';
    if (perfil.base === 'construtor') {
      return { negar: `construtor não usa mais subagente LLM: rode diretamente \`${cmd} compilar${id ? ` --task ${id}` : ''}${pastaOpt}\` (compila, grava a prova no estado e devolve o veredito)` };
    }
    return { negar: `verificador não usa mais subagente LLM: rode diretamente \`${cmd} verificar${id ? ` ${id}` : ''}${pastaOpt}\` (roda suíte, lint, cobertura e PRONTO, e grava o veredito)` };
  }
  if (perfil.base === 'escriba' && vault(cfg).erro) return { negar: `${vault(cfg).erro}. A fila fica guardada até lá` };
  const tasksResolvidas = ids.map((tid) => ({ tid, t: acharTask(cfg, tid) }));
  const ausente = tasksResolvidas.find((x) => !x.t);
  if (ausente) return { negar: `${ausente.tid} não existe em ${cfg.docsDir}/` };
  const tasksLote = perfil.base === 'revisor' ? tasksResolvidas.map((x) => x.t) : (tasksResolvidas[0]?.t ? [tasksResolvidas[0].t] : []);
  const task = tasksLote[0] || null;
  if (!task && ['teste', 'codigo'].includes(perfil.escreve)) return { negar: `${perfil.base} só trabalha com task. Comece o pedido com "TASK: T-xxx" (crie a task antes, mesmo em correção pequena)` };

  if (!task && ['revisor', 'verificador'].includes(perfil.base)) {
    const citadas = [...new Set(texto.match(/\bT-\d+[a-z]?\b/g) || [])].filter((x) => acharTask(cfg, x)?.feita === false);
    if (perfil.base === 'revisor' && citadas.length) {
      return { negar: `o pedido cita ${citadas[0]} sem o campo TASK, e o veredito não seria gravado. Comece com "TASK: ${citadas[0]}"; se não é revisão de task, tire o ID do texto` };
    }
    if (perfil.base === 'verificador' && citadas.length === 1) {
      return { negar: `o pedido cita ${citadas[0]} sem o campo TASK, e o veredito e os comandos de PRONTO não seriam aplicados. Comece com "TASK: ${citadas[0]}"; se não é verificação de uma única task, tire o ID do texto` };
    }
  }

  const estado = lerEstado(cfg.principal);
  const parada = disjuntor(cfg, { taskId: id, estado });
  if (parada) return { negar: parada.texto, disjuntor: true };
  if (ia !== 'ollama' && perfil.base === 'escriba') {
    const filaAtual = lerFila(cfg.principal);
    if (!filaAtual.length) return { negar: 'fila de aprendizados está vazia; não chame o agente escriba' };
    if (estado.filaTriada?.hash !== hashFila(filaAtual)) {
      const tri = processarFila(cfg);
      if (tri.erro) return { negar: `${tri.erro}. A fila fica guardada até lá` };
      if (!tri.precisaLlm) {
        return { negar: `fila de aprendizados resolvida sem LLM (${tri.pendentes} pendente(s), ${tri.descartados} descartado(s), 0 restante(s)): não é necessário chamar o agente escriba. Confira com \`${cli || 'kit'} aprendizados\`` };
      }
    }
  }
  const barrarSemTask = () => barrarNuvem({ cfg, agente, base: perfil.base, ia, estado, cli, pasta: pastaBruta, ler: campo(texto, 'LER'), id });
  if (perfil.base === 'escriba') {
    const nuvem = barrarSemTask();
    if (nuvem) return { negar: nuvem };
  }
  if (task && ['teste', 'codigo'].includes(perfil.escreve)) {
    const p = impeditivos(validar(cfg, task));
    if (p.length) return { negar: `${id} não está pronta para executar:\n- ${p.join('\n- ')}\nCorrija a task e tente de novo` };
    if (perfil.base === 'testador' && semTestador(task, cfg)) {
      return { negar: `${id}: task sem etapa de testador (TDD integrado). Delegue direto ao programador para escrever o teste e o código` };
    }
    const n = estado.rodadas[id] || 0;
    if (n >= cfg.limites.rodadas) return { negar: `${id}: ${n} rodadas reprovadas. Pare e mostre ao usuário o que falhou. Com o OK dele: ${cli} rodadas ${id} --zerar` };
    if (n >= 2 && agente === 'programador' && cfg.ias[ia]?.['programar.forte']) return { negar: `${id}: ${n} rodadas reprovadas. Use o agente programador-forte` };
    const nuvem = barrarNuvem({ cfg, agente, base: perfil.base, ia, task, estado, cli, pasta: pastaBruta });
    if (nuvem) return { negar: nuvem };
  }

  let worktree = pastaBruta;
  if (worktree) {
    worktree = path.resolve(cfg.raiz, worktree);
    if (mesmo(worktree, cfg.raiz)) worktree = null;
    else if (!fs.existsSync(worktree) || !mesmo(raizPrincipal(worktree), cfg.principal)) return { negar: `PASTA ${worktree}: não é worktree deste projeto` };
  }
  if (!worktree && tasksLote.length === 1 && task) {
    const wtAtiva = pastaWorktree(cfg, task.id);
    if (wtAtiva && !mesmo(wtAtiva, cfg.raiz)) worktree = wtAtiva;
  }
  if (perfil.base === 'revisor' && tasksLote.length > 1) {
    const comWt = tasksLote.filter((t) => pastaWorktree(cfg, t.id));
    if (comWt.length) {
      return { negar: `lote de revisão contém task(s) com worktree aberta (${comWt.map((t) => t.id).join(', ')}). Revise cada worktree com "PASTA: <caminho>" ou integre antes de revisar em lote` };
    }
  }
  if (id && !semModelo && ORCAMENTO_PAPEIS.has(perfil.base)) {
    const cont = estado.delegacoes?.[id] || {};
    const maxTestador = cfg.limites?.maxTestadorPorTask ?? 2;
    const maxRevisor = cfg.limites?.maxRevisorPorTask ?? 3;
    const maxTotal = cfg.limites?.maxDelegacoesPorTask ?? 6;
    const cmd = cli || 'kit';
    if (maxTestador > 0 && perfil.base === 'testador' && (cont.testador || 0) >= maxTestador) {
      return { negar: `${id}: limite de ${maxTestador} delegação(ões) ao testador atingido. Pare e escale com CRITICO: ou rode \`${cmd} rodadas ${id} --zerar\`` };
    }
    if (maxRevisor > 0 && perfil.base === 'revisor' && (cont.revisor || 0) >= maxRevisor) {
      return { negar: `${id}: limite de ${maxRevisor} delegação(ões) ao revisor atingido. Pare e escale com CRITICO: ou rode \`${cmd} rodadas ${id} --zerar\`` };
    }
    if (maxTotal > 0 && (cont.total || 0) >= maxTotal) {
      return { negar: `${id}: limite de ${maxTotal} delegações na task atingido. Pare e escale com CRITICO: ou rode \`${cmd} rodadas ${id} --zerar\`` };
    }
  }
  if (perfil.base === 'revisor' && tasksLote.length) {
    const alvo = path.resolve(worktree || cfg.raiz);
    const sujoAlvo = Object.entries(estado.sujo || {}).filter(([k]) => {
      const rel = path.relative(alvo, path.resolve(k));
      return rel && !rel.startsWith('..') && !path.isAbsolute(rel);
    });
    const todasAprovadas = tasksLote.every((t) => {
      if (!revisorAprovou(estado, t, alvo)) return false;
      const quando = horaDaRevisao(estado.vereditos[t.id].revisor);
      return !sujoAlvo.some(([, ts]) => (ts || 0) > quando);
    });
    if (todasAprovadas) {
      return { negar: `${tasksLote.map((t) => t.id).join(', ')} já aprovada(s) pelo revisor sem edição posterior. Siga para \`${cli || 'kit'} fechar\`` };
    }
  }
  if (task && !worktree && ['teste', 'codigo'].includes(perfil.escreve)) {
    const outro = Object.values(estado.agentes).find((a) => emAndamento(a) && !a.worktree && a.task && a.task !== id && a.escreve && !acharTask(cfg, a.task)?.feita);
    if (outro) return { negar: `${outro.task} ainda está em andamento neste checkout. Para rodar em paralelo crie uma worktree e informe "PASTA: <caminho>"` };
  }

  let liberados = lerLista(campo(texto, 'LER'));
  let gateLeitor = null;
  if (ia !== 'ollama' && perfil.base === 'leitor') {
    gateLeitor = decidirGateLeitor({ cfg, prompt: texto, liberados, worktree, cli: cli || 'kit', estado });
    if (!gateLeitor.permitir) return { negar: gateLeitor.motivo };
  }
  if (perfil.base === 'leitor') {
    const nuvem = barrarSemTask();
    if (nuvem) return { negar: nuvem };
  }
  if (perfil.base === 'revisor' && !task && !liberados.length) liberados = alterados(worktree || cfg.raiz);
  const despacho = {
    id: randomBytes(4).toString('hex'), agente, ia, sessao: sessao || null, task: id || null,
    ...(tasksLote.length > 1 ? { tasks: tasksLote.map((t) => t.id) } : {}),
    worktree: worktree || null, liberados,
    escreve: ['teste', 'codigo'].includes(perfil.escreve), quando: Date.now(),
  };
  if (task && despacho.escreve) salvarBaseSemGit(cfg, task, worktree || cfg.raiz);
  let revisaoPrevia = null;
  if (perfil.base === 'revisor' && tasksLote.length && ia !== 'ollama') {
    const ignorarPedido = lerLista(campo(texto, 'IGNORAR'));
    try { revisaoPrevia = checarDiff(cfg, { tasks: tasksLote, pasta: worktree || '', outrasPermitidas: ignorarPedido, gravarEstado: false }); } catch { /* segue sem prévia */ }
    if (revisaoPrevia && !revisaoPrevia.ok) {
      const bloq = revisaoPrevia.bloqueantes || [];
      // Task já commitada: "REPROVADO" por diff vazio contradiria o pedido de revisar os arquivos como estão.
      if (bloq.length && bloq.every((b) => b.startsWith('nenhuma alteração encontrada'))) {
        revisaoPrevia.texto = `SEM DIFF: nenhuma alteração encontrada para ${tasksLote.map((t) => t.id).join(', ')} (já commitada?). Não é reprovação: confira os arquivos de ARQ como estão.`;
      }
      const foraArq = (revisaoPrevia.arquivosForaArq || []).length > 0;
      const bloqSeg = bloq.some((b) => /segredo|\.bak|c[oó]pia|config.*lint|lint.*config|eslint|prettier|tsconfig/i.test(b));
      if (foraArq || bloqSeg) {
        return { negar: `revisão prévia reprovou (sem abrir LLM):\n- ${bloq.join('\n- ')}` };
      }
    }
    if (revisaoPrevia && revisaoPrevia.ok && !revisaoPrevia.precisaRevisorLlm) {
      const dispensar = (tasksLote.length === 1 && revisaoDispensavel(task, cfg))
        || (tasksLote.every((t) => revisaoDispensavel(t, cfg)) && ['nunca', 'sem-llm'].includes(cfg.execucao?.revisaoBaixoRisco));
      if (dispensar) {
        try { checarDiff(cfg, { tasks: tasksLote, pasta: worktree || '', outrasPermitidas: ignorarPedido, gravarEstado: true }); } catch { /* segue */ }
        return { negar: `${tasksLote.map((t) => t.id).join(', ')} já aprovada(s) pelo checar-diff sem LLM. Siga para \`${cli || 'kit'} fechar\`` };
      }
    }
  }
  const metaPacote = {};
  const pacote = montar({
    cfg, ia, agente, task, tasks: tasksLote, worktree, liberados, cli, nivel: campo(texto, 'NIVEL'),
    buscaPrevia: gateLeitor?.buscaPrevia || null,
    rodarPreviaLeitor: Boolean(gateLeitor?.rodarPrevia),
    consultaLeitor: perfil.base === 'leitor' ? texto : '',
    revisaoPrevia,
    meta: metaPacote,
  });
  if (metaPacote.diffCortado) despacho.diffCortado = true;
  atualizar(cfg.principal, (e) => {
    e.despachos = [...e.despachos.filter((d) => Date.now() - d.quando < DIA), despacho];
    if (id && !semModelo && ORCAMENTO_PAPEIS.has(perfil.base)) {
      const d = ((e.delegacoes ||= {})[id] ||= {});
      d.total = (d.total || 0) + 1;
      d[perfil.base] = (d[perfil.base] || 0) + 1;
    }
    if (id && !semModelo && despacho.escreve) {
      // 1ª delegação de cada perfil de escrita (testador/programador) na task é fluxo normal; só retrabalho soma em reprocessos.
      const chavePapel = `${id}:${perfil.base}`;
      const iniciados = (e.iniciados ||= {});
      if (iniciados[chavePapel]) e.reprocessos[id] = (e.reprocessos[id] || 0) + 1;
      else iniciados[chavePapel] = 1;
    }
  });
  registrarAtividade(cfg, {
    tipo: 'delegar', ia, agente, task: id || '',
    detalhe: worktree ? `delegado em worktree ${path.basename(worktree)}` : 'delegado',
    extra: worktree ? { worktree: path.basename(worktree) } : null,
  });
  // Só vem preenchido quando o adaptador deve trocar o modelo que o agente tem escrito.
  const modelo = perfil.base === 'revisor' && revisaoLeve(tasksLote, estado) ? cfg.ias[ia]?.['revisar.leve'] : '';
  return { prompt: `${texto}\n\n[kit:${despacho.id}]\n${pacote}`, ...(modelo && { modelo }) };
}

// Liga a sessão/ID do subagente ao despacho. O texto traz a marca; sem ela, só vale se houver um único despacho pendente do agente.
// dono: processo do agente, só quando ele vive num processo próprio (local). O hook das outras IAs morre a cada evento.
export function vincular(cfg, agenteId, agente, texto, { dono } = {}) {
  let novo = null;
  const v = atualizar(cfg.principal, (e) => {
    const marca = String(texto || '').match(MARCA)?.[1];
    if (e.agentes[agenteId] && (!marca || e.agentes[agenteId].id === marca)) return e.agentes[agenteId];
    const candidatos = marca ? e.despachos.filter((d) => d.id === marca) : e.despachos.filter((d) => d.agente === agente);
    if (candidatos.length !== 1) return e.agentes[agenteId] || null;
    e.despachos = e.despachos.filter((d) => d !== candidatos[0]);
    for (const [k, a] of Object.entries(e.agentes)) if (Date.now() - a.inicio > DIA) delete e.agentes[k];
    e.agentes[agenteId] = { ...candidatos[0], inicio: Date.now(), linhas: 0, ...(dono && { dono }) };
    novo = e.agentes[agenteId];
    return novo;
  });
  if (novo) {
    registrarAtividade(cfg, {
      tipo: 'inicio', ia: novo.ia, agente: novo.agente, agenteId, task: novo.task || '',
      detalhe: novo.worktree ? `iniciado em ${path.basename(novo.worktree)}` : 'iniciado',
    });
  }
  return v;
}

// acao: ler | buscar | listar | editar | criar | shell | web | mcp | delegar | outra. Devolve null ou o motivo do bloqueio.
// saida: arquivo fora do projeto em que a IA guardou a saída de um comando deste mesmo agente.
export function conferir(pedido) {
  const { cfg, ia, agenteId, agente, acao, caminho, faixa, comando, dir, cli, saida } = pedido;
  if (!doKit(agente) && cfg.agentesLiberados.includes(agente)) return null;
  const v = lerEstado(cfg.principal).agentes[agenteId];
  if (!v) return 'subagente sem pacote do kit. Devolva ao orquestrador: FALTA: refazer a delegação com TASK: T-xxx';
  pedido._task = v.task || '';
  pedido._agente = v.agente || agente;
  const extraLiberados = Array.isArray(v.tasks) && v.tasks.length > 1
    ? v.tasks.slice(1).flatMap((tid) => { const t = acharTask(cfg, tid); return t ? [...t.escrita, ...t.leitura] : []; })
    : [];
  const ctx = {
    cfg, ia: ia || v.ia, agente: v.agente, task: v.task ? acharTask(cfg, v.task) : null, liberados: [...(v.liberados || []), ...extraLiberados], saida, worktree: v.worktree,
    dir, linhasLidas: v.linhas, cli, acao, caminho, faixa, comando,
  };
  const motivo = decidir(ctx);
  // "fim" preenchido e ainda agindo: o orquestrador retomou o mesmo agente.
  const precisa = (!motivo && ctx.linhas) || (v.fim && acao !== 'outra');
  const conta = precisa || motivo || ['editar', 'criar', 'shell'].includes(acao);
  // Leitura do arquivo inteiro pelo revisor: é o que prova que ele viu a última edição.
  const releu = !motivo && acao === 'ler' && pedido.inteiro === true && caminho && !faixa?.ini && !faixa?.qtd
    && perfilDe(v.agente).base === 'revisor' && cabeInteiro(path.resolve(dir || cfg.raiz, caminho));
  if (!conta && !releu) return null;
  let parou = null;
  try {
    atualizar(cfg.principal, (e) => {
      const a = e.agentes[agenteId];
      if (!a) return;
      if (a.fim && acao !== 'outra') { delete a.fim; delete a.contado; delete a.registrado; delete a.usoRegistrado; retomar(a); }
      if (!motivo) a.linhas += ctx.linhas || 0;
      if (conta) parou = acompanhar(cfg, e, a, { ia, acao, comando, caminho, faixa, motivo });
      if (releu && !parou) (a.lidos ||= {})[chaveLido(dir || cfg.raiz, caminho)] = Date.now();
    });
  } catch (erro) {
    // Só a contagem do vigia e a leitura do revisor: estado ocupado não pode recusar uma ação permitida.
    if (precisa) throw erro;
  }
  if (!parou) return motivo;
  pedido._caixa = parou.caixa;
  return parou.texto;
}

// Fim do subagente: guarda ANOTAR na fila (o que é do kit vai para a caixa de melhorias) e conta as rodadas reprovadas.
// extra.cobrar: dá para falar com o agente agora. Devolve em "cobrar" o que dizer a ele, uma vez por assunto.
// extra.gravou: quem executa o agente (local) já sabe se algum arquivo mudou.
// extra.falhou: o kit conferiu o trabalho do agente local e reprovou; libera a nuvem nesta task.
// extra.respondeu: o modelo local rodou de fato (não foi edição pronta nem queda do provedor).
export function encerrar(cfg, agenteId, resposta, extra = {}) {
  const texto = String(resposta || '');
  const v = lerEstado(cfg.principal).agentes[agenteId];
  if (!v) return null;
  const base = perfilDe(v.agente).base;
  const julga = ['revisor', 'verificador', 'construtor'].includes(base);
  const achado = julga ? [...texto.matchAll(VEREDITO)].at(-1) : null;
  const lido = achado?.[1].toUpperCase() || null;
  const semVeredito = Boolean(julga && !lido && !v.veredito);
  let veredito = lido;
  let problema = null;
  let cobrar = false;
  let anotar = false;
  let registrarAgora = false;
  let registrarUso = false;
  const temUso = Boolean(extra.uso && (extra.uso.entrada || extra.uso.saida || extra.uso.cache || extra.uso.gravacao || extra.uso.custoUsd));
  const notasBrutas = base === 'escriba' ? [] : colher(texto);
  let notas = [];
  atualizar(cfg.principal, (e) => {
    const a = e.agentes[agenteId];
    if (!a) return;
    const vereditoAntes = a.veredito || null;
    if (extra.gravou !== undefined) a.gravou = extra.gravou ? 1 : 0;
    if (SEM_TASK_LOCAL.has(base)) {
      // A nuvem que roda consome a liberação; a falha do local a abre.
      // Falha posterior ao início deste agente ainda não foi consumida por ele.
      if (v.ia !== 'ollama' && !(e.falhouLocal?.[PAPEL_LOCAL[base]] > v.inicio)) delete e.falhouLocal?.[PAPEL_LOCAL[base]];
      if (extra.falhou) (e.falhouLocal ||= {})[PAPEL_LOCAL[base]] = Date.now();
    } else if (extra.falhou && v.task) (e.falhouLocal ||= {})[v.task] = 1;
    if (extra.respondeu && v.task && base === 'testador') (e.testadorLocal ||= {})[v.task] = (e.testadorLocal[v.task] || 0) + 1;
    problema = conferirRelato(cfg, e, a, { texto, veredito: lido, semVeredito });
    if (problema?.tipo === 'prova') {
      // Aprovação que o registro desmente não entra: valeria como prova para concluir a task.
      veredito = null;
      a.semProva = true;
    } else if (lido) delete a.semProva;
    if (problema) {
      a.cobrou ||= [];
      a.anotou ||= [];
      cobrar = Boolean(extra.cobrar) && !a.cobrou.includes(problema.tipo);
      if (cobrar) a.cobrou.push(problema.tipo);
      anotar = (cobrar || problema.tipo !== 'veredito') && !a.anotou.includes(problema.tipo);
      if (anotar) a.anotou.push(problema.tipo);
    }
    if (notasBrutas.length) {
      a.notasColhidas ||= [];
      for (const n of notasBrutas) {
        const k = `${n.tipo}:${n.texto}`;
        if (!a.notasColhidas.includes(k)) {
          a.notasColhidas.push(k);
          notas.push(n);
        }
      }
    }
    const mudouVeredito = Boolean(veredito && veredito !== vereditoAntes);
    // Só registra fim/custo uma vez por rodada (send_message + Stop não duplicam), ou quando um veredito novo chega depois.
    registrarAgora = !a.registrado || mudouVeredito;
    registrarUso = Boolean(temUso && !a.usoRegistrado);
    if (registrarAgora) a.registrado = true;
    if (registrarUso) a.usoRegistrado = true;
    // Falha de ambiente (banco, porta, variável) impede concluir, mas não é rodada do programador.
    const reprovadoAgora = veredito === 'REPROVADO' && !achado[2] && !a.contado;
    a.fim = Date.now();
    if (veredito) a.veredito = veredito;
    if (!v.task || !veredito) return;
    const idsAlvo = Array.isArray(v.tasks) && v.tasks.length > 1 && base === 'revisor' ? v.tasks : [v.task];
    const reprovadasEspecificas = veredito === 'REPROVADO' && idsAlvo.length > 1
      ? new Set([...texto.matchAll(/^\W*BLOQUEANTE\b[^\r\n]*?\b(T-\d+[a-z]?)\b/gim)].map((m) => m[1]))
      : null;
    const raiz = a.worktree || cfg.raiz;
    for (const tid of idsAlvo) {
      const verTask = reprovadasEspecificas?.size ? (reprovadasEspecificas.has(tid) ? 'REPROVADO' : 'APROVADO') : veredito;
      (e.vereditos[tid] ||= {})[base] = { veredito: verTask, quando: Date.now(), ...(base === 'revisor' && a.inicio && { desde: releuEdicoes(cfg, e, a, acharTask(cfg, tid), raiz) ? Date.now() : a.inicio }) };
      if (verTask === 'REPROVADO' && !achado[2] && !a.contado) {
        e.rodadas[tid] = (e.rodadas[tid] || 0) + 1;
      }
    }
    if (reprovadoAgora) a.contado = true;
  });
  const itens = notas.filter((x) => x.tipo !== 'kit');
  for (const x of notas) if (x.tipo === 'kit') registrar(cfg, { tipo: 'sugestao', texto: x.texto, ia: v.ia, agente: v.agente });
  if (itens.length) enfileirar(cfg.principal, itens, { task: v.task, agente: v.agente, data: new Date().toISOString().slice(0, 10) });
  if (anotar) registrar(cfg, { tipo: problema.tipo === 'veredito' ? 'sem veredito' : 'vigia', texto: problema.caixa, alvo: v.task || '', ia: v.ia, agente: v.agente });
  if (problema) registrarAtividade(cfg, { tipo: 'vigia', ia: v.ia, agente: v.agente, agenteId, task: v.task || '', detalhe: problema.caixa });
  if (registrarAgora || registrarUso) {
    registrarExecucao(cfg, v, { veredito: veredito || v.veredito, ambiente: Boolean(achado?.[2]), local: extra.local, uso: extra.uso });
  }
  if (registrarAgora) {
    registrarAtividade(cfg, {
      tipo: 'fim', ia: v.ia, agente: v.agente, agenteId, task: v.task || '',
      detalhe: veredito ? `VEREDITO: ${veredito}${achado?.[2] ? ' AMBIENTE' : ''}` : 'encerrado',
      extra: { ms: Date.now() - v.inicio, veredito, ambiente: Boolean(achado?.[2]), ...(extra.local || {}) },
    });
  }
  // Por último: se o Obsidian falhar, o agente já está encerrado e a fila continua guardada.
  // Sem fila em uso é evento repetido. A fila só esvazia se veio anotação válida ou se ele disse que descartou todas.
  let escriba;
  if (base === 'escriba' && filaEmUso(cfg.principal)) {
    const temVereditoOk = /(?:^\W*VEREDITO\W+|\bVEREDITO\**:\W*)(APROVADO|OK)\b/im.test(texto);
    const novos = lerDoEscriba(texto);
    if (novos.length && (temVereditoOk || /^\W*PENDENTES\W+[1-9]\d*\b/im.test(texto))) {
      const r = conferirRetorno(cfg, itensEmUso(cfg.principal), novos);
      const entraram = anotarPendentes(cfg, r.entram);
      concluirFila(cfg.principal);
      escriba = { entraram, recusadas: r.recusadas, semNota: r.semNota };
    } else if (temVereditoOk && /^\W*PENDENTES\W+0\b/im.test(texto)) {
      const r = conferirRetorno(cfg, itensEmUso(cfg.principal), novos);
      const entraram = anotarPendentes(cfg, r.entram);
      concluirFila(cfg.principal);
      escriba = { entraram, recusadas: r.recusadas, semNota: r.semNota };
    }
  }
  // Escriba local que respondeu e não esvaziou a fila também falhou.
  if (base === 'escriba' && v.ia === 'ollama' && extra.respondeu && filaEmUso(cfg.principal)) {
    atualizar(cfg.principal, (e) => { (e.falhouLocal ||= {})[PAPEL_LOCAL[base]] = Date.now(); });
  }
  return { anotados: itens.length, veredito, semVeredito, cobrar: cobrar ? problema : null, ...(escriba && { escriba }) };
}

// "sujo" vale para todas as sessões (concluir); "editou" diz de quem é a edição, para a suíte só segurar quem mexeu.
// "editadoEm" não é limpo pela suíte: é o que vence a aprovação. "revisadaEm" = ID da task cuja revisão já viu esta versão
// (integração da worktree): não vence a dela, só a das outras. "antes" = última edição que não veio dessa task.
export const registrarEdicao = (cfg, caminho, sessao, { revisadaEm = '' } = {}) => atualizar(cfg.principal, (e) => {
  const agora = Date.now();
  // Mais velha que toda aprovação guardada e que todo revisor registrado (o encerrado pode ser retomado) não vence nenhuma.
  const revisoes = [
    ...[...Object.values(e.vereditos).map((v) => v.revisor), ...Object.values(e.revisoesRapidas)].filter(Boolean).map(horaDaRevisao),
    ...Object.values(e.agentes).filter((a) => a.inicio && perfilDe(a.agente).base === 'revisor').map((a) => a.inicio),
  ];
  const corte = revisoes.length ? Math.min(...revisoes) : agora;
  for (const [f, q] of Object.entries(e.editadoEm)) if (q.quando <= corte) delete e.editadoEm[f];
  const anterior = e.editadoEm[barras(caminho)];
  const antes = !anterior ? 0 : revisadaEm && anterior.de === revisadaEm ? anterior.antes : anterior.quando;
  e.editadoEm[barras(caminho)] = { quando: agora, de: revisadaEm, antes };
  // Subagente com sessão própria (OpenCode, Antigravity): a edição é de quem o chamou.
  const dona = e.agentes[sessao]?.sessao || sessao || SEM_DONO;
  e.sujo[barras(caminho)] = agora;
  // A suíte limpa "editou"; o build precisa do próprio registro.
  for (const mapa of [e.editou, e.semBuild]) {
    (mapa[dona] ||= {})[barras(caminho)] = agora;
    for (const [s, arquivos] of Object.entries(mapa)) if (Object.values(arquivos).every((q) => agora - q > DIA)) delete mapa[s];
  }
});

// A revisão vale para o código do início dela: edição enquanto o revisor lia também a vence.
const horaDaRevisao = (v) => v.desde ?? v.quando ?? 0;

// [caminho, hora] dos arquivos de ARQ que mudaram neste checkout depois de "quando". A integração da própria task não conta.
function editadosDesde(e, t, raiz, quando) {
  return Object.entries(e.editadoEm || {})
    .map(([f, q]) => [f, q.de && q.de === t.id ? q.antes : q.quando])
    .filter(([f, hora]) => {
      if (hora <= (quando || 0) || !noCheckout(raiz, f)) return false;
      const rel = relativo(raiz, f);
      return t.escrita.some((a) => casa(a.caminho, rel));
    });
}

export const editadaDesde = (e, t, raiz, quando) => editadosDesde(e, t, raiz, quando).length > 0;

// Windows não diferencia maiúsculas.
function chaveLido(raiz, caminho) {
  const abs = barras(path.resolve(raiz, caminho));
  return process.platform === 'win32' ? abs.toLowerCase() : abs;
}

// Acima disto a ferramenta de leitura de alguma IA corta o arquivo ou a linha sem avisar o hook.
function cabeInteiro(abs) {
  try {
    if (fs.statSync(abs).size > 40000) return false;
    const linhas = fs.readFileSync(abs, 'utf8').replace(/\r?\n$/, '').split(/\r?\n/);
    return linhas.length <= 800 && linhas.every((l) => l.length <= 2000);
  } catch {
    return false; // sem conferir o tamanho, a leitura não prova nada
  }
}

// O revisor leu inteiro, depois da última edição, tudo o que mudou em ARQ desde que começou?
function releuEdicoes(cfg, e, a, t, raiz) {
  // Na worktree ele só vê a cópia: edição no checkout principal continua sem revisão.
  // A sessão pode estar em .claude/worktrees: o checkout principal é outra pasta ainda.
  if (t && [cfg.raiz, cfg.principal].some((r) => r && !mesmo(r, raiz) && editadaDesde(e, t, r, a.inicio))) return false;
  const editados = t ? editadosDesde(e, t, raiz, a.inicio) : [];
  return editados.length > 0 && editados.every(([f, hora]) => a.lidos?.[chaveLido(raiz, f)] > hora);
}

export function revisorAprovou(e, t, raiz) {
  const v = e.vereditos?.[t.id]?.revisor;
  return v?.veredito === 'APROVADO' && !editadaDesde(e, t, raiz, horaDaRevisao(v));
}

export const textoVencida = (id) => `houve edição depois da revisão (delegue ao revisor de novo com "TASK: ${id}")`;

// Edições que a sessão responde: as dela e as sem dono conhecido.
export const edicoesDe = (e, sessao, mapa = e.editou) => [...new Set([SEM_DONO, sessao || SEM_DONO])].map((s) => mapa[s] || {});
