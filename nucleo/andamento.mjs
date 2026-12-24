// Onde o projeto parou: usado no início da sessão, em /andamento e ao concluir task.
import fs from 'node:fs';
import { lerFila, lerPendentes, porMigrar } from './aprendizados.mjs';
import { candidatos } from './arquivo.mjs';
import { faltaBuild } from './build.mjs';
import { mesmo, noCheckout } from './caminhos.mjs';
import { atualizar, lerEstado } from './estado.mjs';
import { disjuntor, listarMelhorias } from './melhorias.mjs';
import { vault } from './obsidian.mjs';
import { lerPendencias } from './rodar.mjs';
import { acharTask, direta, listarTasks, marcarFeitas, prontas } from './tarefas.mjs';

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
  const vivos = Object.values(e.agentes).filter((a) => !a.fim && Date.now() - a.inicio < 2 * 3600e3);
  if (vivos.length) l.push(`Em andamento: ${vivos.map((a) => `${a.agente}${a.task ? ` ${a.task}` : ''} (${a.ia})`).join(' · ')}`);
  const fila = lerFila(cfg.principal).length;
  const pend = lerPendentes(cfg).length;
  if (fila >= cfg.limites.fila) l.push(`Fila de aprendizados: ${fila}. Acione o escriba`);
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
    if (!['PASSOU', 'INCOMPLETO'].includes(e.testes?.status)) faltas.push(`suíte não está verde (${e.testes?.status || 'não rodou'})`);
    else if (!mesmo(e.testes.raiz, cfg.raiz)) faltas.push(`suíte verde foi em ${e.testes.raiz}; rode aqui, já com tudo integrado`);
    else if (Object.entries(e.sujo).some(([f, q]) => q >= e.testes.inicio && noCheckout(cfg.raiz, f))) faltas.push('houve edição depois da última suíte');
  }
  const build = faltaBuild(cfg, e);
  if (build) faltas.push(build);
  return faltas;
}

// O que impede concluir a task agora. Vazio = nada.
export function faltasDe(cfg, t) {
  const e = lerEstado(cfg.principal);
  const faltas = faltaVerde(cfg);
  const ruim = Object.entries(e.vereditos[t.id] || {}).find(([, v]) => v.veredito === 'REPROVADO');
  if (ruim) faltas.push(`${ruim[0]} reprovou (resolva e delegue a ele de novo com "TASK: ${t.id}")`);
  if (!e.vereditos[t.id]?.revisor && !direta(t)) faltas.push('sem revisão');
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
  atualizar(cfg.principal, (x) => { delete x.rodadas[id]; delete x.reprocessos[id]; delete x.vereditos[id]; });
  return `${id} concluída${faltas.length ? ` (forçada: ${forcar}; pendências: ${faltas.join('; ')})` : ''}`;
}
