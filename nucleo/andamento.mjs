// Onde o projeto parou: usado no início da sessão, em /andamento e ao concluir task.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { lerFila, lerPendentes, porMigrar } from './aprendizados.mjs';
import { candidatos } from './arquivo.mjs';
import { faltaBuild } from './build.mjs';
import { barras, ehDocumento, mesmo, noCheckout } from './caminhos.mjs';
import { editadaDesde, registrarEdicao, revisorAprovou, textoVencida } from './despacho.mjs';
import { atualizar, emAndamento, lerEstado, lerPendencias } from './estado.mjs';
import { disjuntor, listarMelhorias } from './melhorias.mjs';
import { vault } from './obsidian.mjs';
import { acharTask, direta, listarTasks, marcarFeitas, prontas, reabrirTask, revisaoDispensavel } from './tarefas.mjs';

export function resumo(cfg, { curto = false } = {}) {
  const t = listarTasks(cfg);
  const e = lerEstado(cfg.principal);
  const abertas = t.filter((x) => !x.feita);
  const l = [];
  if (cfg.erro) l.push(`CONFIG COM ERRO (valendo o padrão): ${cfg.erro}`);
  const parada = disjuntor(cfg, { estado: e });
  if (parada) l.push(parada.texto);
  if (cfg.legado) l.push('Config do kit antigo (.claude/sdd.json). Para migrar: kit migrar');
  if (!cfg.comandos.test) l.push('Sem comando de teste no config: rode /iniciar');
  l.push(`Tasks: ${t.length - abertas.length}/${t.length} concluídas`);
  const prox = prontas(cfg);
  if (prox.length) l.push(`Próximas: ${prox.map((x) => `${x.id} ${x.titulo}`).join(' · ')}`);
  const rod = Object.entries(e.rodadas).filter(([id]) => abertas.some((x) => x.id === id));
  if (rod.length) l.push(`Rodadas reprovadas: ${rod.map(([id, n]) => `${id}=${n}`).join(' · ')}`);
  const vivos = Object.values(e.agentes).filter(emAndamento);
  if (vivos.length) l.push(`Em andamento: ${vivos.map((a) => `${a.agente}${a.task ? ` ${a.task}` : ''} (${a.ia})`).join(' · ')}`);
  const fila = lerFila(cfg.principal).length;
  const pend = lerPendentes(cfg).length;
  if (fila >= cfg.limites.fila) l.push(`Fila de aprendizados: ${fila}. Rode kit aprendizados processar`);
  else if (fila && !curto) l.push(`Fila de aprendizados: ${fila}`);
  if (pend) l.push(`Aprendizados esperando aprovação: ${pend} (kit aprendizados)`);
  const v = vault(cfg);
  if (v.erro) l.push(`Conhecimento sem onde salvar: ${v.erro}`);
  else if (!curto) {
    const m = porMigrar(cfg);
    const n = m.aprovados.length + m.pendentes.length;
    if (n) l.push(`Aprendizados fora do Obsidian: ${n} (kit conhecimento migrar)`);
  }
  const crit = lerPendencias(cfg.principal);
  if (crit.length) l.push(`Decisões críticas pendentes: ${crit.map((x) => x.id).join(', ')} (kit pendencias)`);
  if (!curto) {
    if (e.testes) l.push(`Última suíte: ${e.testes.status} em ${new Date(e.testes.inicio).toLocaleString('pt-BR')}${Object.entries(e.sujo).some(([f, q]) => q >= e.testes.inicio && noCheckout(cfg.raiz, f)) ? ' (há edição depois dela)' : ''}`);
    if (e.build) l.push(`Último build: ${e.build.status} em ${new Date(e.build.inicio).toLocaleString('pt-BR')}`);
    const mel = listarMelhorias();
    const voltaram = mel.filter((x) => x.voltou).length;
    if (mel.length) l.push(`Falhas e sugestões sobre o kit: ${mel.length}${voltaram ? `, ${voltaram} VOLTARAM depois de corrigidas` : ''} (kit melhorias)`);
    const arq = candidatos(cfg).filter((c) => !c.pendentes.length);
    if (arq.length) l.push(`Prontos para arquivar: ${arq.map((c) => c.nome).join(', ')}`);
  }
  return l.join('\n');
}

// O que falta para a suíte e o build valerem como prova do código atual. Vazio = verde.
export function faltaVerde(cfg) {
  const e = lerEstado(cfg.principal);
  const faltas = [];
  if (cfg.comandos.test) {
    // "e.testes" é a última de qualquer pasta: outra sessão rodando a dela não desfaz a suíte verde daqui.
    const daqui = (p) => mesmo(p.raiz, cfg.raiz);
    const s = e.testes && !daqui(e.testes) && e.provas.suite?.find(daqui) || e.testes;
    if (!['PASSOU', 'INCOMPLETO'].includes(s?.status)) faltas.push(`suíte não está verde (${s?.status || 'não rodou'})`);
    else if (!daqui(s)) faltas.push(`suíte verde foi em ${s.raiz}; rode aqui, já com tudo integrado`);
    else if (Object.entries(e.sujo).some(([f, q]) => q >= s.inicio && noCheckout(cfg.raiz, f))) faltas.push('houve edição depois da última suíte');
  }
  const build = faltaBuild(cfg, e);
  if (build) faltas.push(build);
  return faltas;
}

// Checagem determinística (kit checar-diff) aprovada e mais recente que qualquer edição no checkout.
export function revisaoRapidaValida(cfg, e, t) {
  if (!revisaoDispensavel(t, cfg)) return false;
  const r = e.revisoesRapidas?.[t.id];
  if (!r?.ok || r.precisaRevisorLlm) return false;
  const mudouDepois = Object.entries(e.sujo || {}).some(([f, q]) => q > r.quando && noCheckout(cfg.raiz, f));
  return !mudouDepois && !editadaDesde(e, t, cfg.raiz, r.quando);
}

// O que impede concluir a task agora. Vazio = nada.
export function faltasDe(cfg, t) {
  const e = lerEstado(cfg.principal);
  const faltas = faltaVerde(cfg);
  const ruim = Object.entries(e.vereditos[t.id] || {}).find(([, v]) => v.veredito === 'REPROVADO');
  if (ruim) {
    const como = ruim[0] === 'verificador'
      ? `rode kit verificar ${t.id}`
      : ruim[0] === 'construtor'
        ? `rode kit compilar --task ${t.id}`
        : `delegue a ele de novo com "TASK: ${t.id}"`;
    faltas.push(`${ruim[0]} reprovou (resolva e ${como})`);
  }
  const revisor = e.vereditos[t.id]?.revisor;
  // REPROVADO já foi acusado acima.
  if (revisor?.veredito !== 'REPROVADO' && !direta(t) && !revisorAprovou(e, t, cfg.raiz) && !revisaoRapidaValida(cfg, e, t)) {
    faltas.push(revisor ? textoVencida(t.id) : 'sem revisão');
  }
  return faltas;
}

// Só marca a task se a suíte e o build passaram depois da última edição e ninguém reprovou por último.
export function concluir(cfg, id, { forcar = '' } = {}) {
  const t = acharTask(cfg, id);
  if (!t) throw new Error(`${id} não existe`);
  if (t.feita) return `${id} já estava concluída`;
  const faltas = faltasDe(cfg, t);
  if (faltas.length && !forcar) throw new Error(`${id} não concluída: ${faltas.join('; ')}. Com OK do usuário: --forcar "<motivo>"`);
  const { md, marcadas } = marcarFeitas(fs.readFileSync(t.arquivo, 'utf8'), [id]);
  if (!marcadas.length) throw new Error(`${id}: falta a linha "- [ ] Concluída" na task`);
  fs.writeFileSync(t.arquivo, md);
  try { fs.rmSync(path.join(cfg.principal, '.kit', 'base', id), { recursive: true, force: true }); } catch { /* ok */ }
  atualizar(cfg.principal, (x) => { delete x.rodadas[id]; delete x.reprocessos[id]; delete x.vereditos[id]; if (x.revisoesRapidas) delete x.revisoesRapidas[id]; if (x.delegacoes) delete x.delegacoes[id]; if (x.falhouLocal) delete x.falhouLocal[id]; if (x.testadorLocal) delete x.testadorLocal[id]; if (x.iniciados) for (const k of Object.keys(x.iniciados)) if (k.startsWith(`${id}:`)) delete x.iniciados[k]; });
  return `${id} concluída${faltas.length ? ` (forçada: ${forcar}; pendências: ${faltas.join('; ')})` : ''}`;
}

// Reverte uma task concluída com segurança (git revert, nunca reset --hard) e reabre o checkbox no plano.
export function desfazer(cfg, id, { semGit = false, simular = false, sessao } = {}) {
  const t = acharTask(cfg, id);
  if (!t) {
    const arq = listarTasks(cfg, { arquivadas: true }).find((x) => x.id === id);
    if (arq) throw new Error(`${id} está arquivada em ${barras(path.relative(cfg.raiz, arq.arquivo))}. Mova o plano de volta antes de desfazer`);
    throw new Error(`${id} não existe`);
  }
  if (!t.feita) throw new Error(`${id} ainda não está concluída`);

  const git = (...a) => execFileSync('git', ['-C', cfg.raiz, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();
  const commits = [];
  if (!semGit) {
    let sujo = '';
    try {
      sujo = git('status', '--porcelain', '--untracked-files=no');
    } catch (e) { throw new Error(`repositório git indisponível (use --sem-git para só reabrir a task): ${(e.stderr || e.message).trim()}`); }
    if (sujo) throw new Error('há alterações sem commit neste checkout. Faça commit ou limpe antes de desfazer (ou use --sem-git)');
    const reId = new RegExp(`\\b${id}\\b`, 'i');
    const log = git('log', '-n', '100', '--no-merges', '--format=%H%x09%s');
    for (const l of log.split(/\r?\n/).filter(Boolean)) {
      const [sha, ...resto] = l.split('\t');
      const assunto = resto.join('\t');
      if (/^Revert\s/i.test(assunto)) continue;
      if (reId.test(assunto)) commits.push({ sha, assunto });
    }
  }

  if (simular) {
    return [
      'SIMULAÇÃO, nada foi alterado',
      ...(commits.length ? commits.map((c) => `reverteria commit ${c.sha.slice(0, 7)} (${c.assunto})`) : [semGit ? 'sem alteração no git (--sem-git)' : `nenhum commit citando ${id} encontrado (só reabriria a task)`]),
      `reabriria ${id} em ${barras(path.relative(cfg.raiz, t.arquivo))}`,
    ].join('\n');
  }

  const revertidos = [];
  const ident = (() => {
    try { git('var', 'GIT_COMMITTER_IDENT'); git('var', 'GIT_AUTHOR_IDENT'); return []; } catch { return ['-c', 'user.name=kit-agentes', '-c', 'user.email=kit-agentes@localhost']; }
  })();
  for (const c of commits) {
    const antes = git('rev-parse', 'HEAD');
    try {
      git(...ident, 'revert', '--no-edit', c.sha);
    } catch (e) {
      try { git('revert', '--abort'); } catch { /* ok */ }
      throw new Error(`conflito ao reverter ${c.sha.slice(0, 7)} (${c.assunto}): revert abortado, nada foi alterado. ${(e.stderr || e.message).trim()}`);
    }
    revertidos.push(c.sha.slice(0, 7));
    for (const f of git('diff', '--name-only', '--relative', '-z', antes, 'HEAD').split('\0')) {
      if (f && !ehDocumento(f, cfg.docsDir)) registrarEdicao(cfg, path.join(cfg.raiz, f), sessao);
    }
  }

  const { md, reaberta } = reabrirTask(fs.readFileSync(t.arquivo, 'utf8'), id);
  if (reaberta) fs.writeFileSync(t.arquivo, md);
  try { fs.rmSync(path.join(cfg.principal, '.kit', 'base', id), { recursive: true, force: true }); } catch { /* ok */ }
  atualizar(cfg.principal, (x) => { delete x.rodadas[id]; delete x.reprocessos[id]; delete x.vereditos[id]; if (x.revisoesRapidas) delete x.revisoesRapidas[id]; if (x.delegacoes) delete x.delegacoes[id]; if (x.falhouLocal) delete x.falhouLocal[id]; if (x.testadorLocal) delete x.testadorLocal[id]; if (x.iniciados) for (const k of Object.keys(x.iniciados)) if (k.startsWith(`${id}:`)) delete x.iniciados[k]; });
  return `${id} desfeita e reaberta em ${barras(path.relative(cfg.raiz, t.arquivo))}${revertidos.length ? ` (revert: ${revertidos.join(', ')})` : ''}`;
}
