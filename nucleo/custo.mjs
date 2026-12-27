// Tempo e reprovações de cada execução de subagente, de todos os projetos, em ~/.kit-agentes/custo.jsonl.
import fs from 'node:fs';
import path from 'node:path';
import { INSTALADO } from './config.mjs';
import { anexar } from './melhorias.mjs';

const arquivo = () => path.join(INSTALADO(), 'custo.jsonl');

// v: agente do estado. Nunca lança: medir não pode atrapalhar o encerramento.
export function registrarExecucao(cfg, v, { veredito, ambiente, local }) {
  if (process.env.KIT_SEM_REGISTRO) return;
  try {
    const reg = { id: v.id, quando: new Date().toISOString(), projeto: path.basename(cfg.principal), task: v.task, agente: v.agente, ia: v.ia, ms: Date.now() - v.inicio, veredito, ambiente };
    if (local && typeof local === 'object') reg.local = local;
    anexar(arquivo(), reg);
  } catch { /* sem onde registrar */ }
}

// O fim do mesmo agente pode chegar mais de uma vez: vale o último tempo e o último veredito informado.
function lerExecucoes() {
  const porId = new Map();
  for (const linha of fs.existsSync(arquivo()) ? fs.readFileSync(arquivo(), 'utf8').split('\n') : []) {
    try {
      const x = JSON.parse(linha);
      const antes = porId.get(x.id);
      porId.set(x.id, x.veredito || !antes ? x : { ...x, veredito: antes.veredito, ambiente: antes.ambiente });
    } catch { /* linha vazia ou cortada */ }
  }
  return [...porId.values()].sort((a, b) => a.quando.localeCompare(b.quando));
}

function somar(mapa, chave, base, x) {
  if (!mapa.has(chave)) mapa.set(chave, { ...base, vezes: 0, ms: 0, reprovacoes: 0 });
  const g = mapa.get(chave);
  g.vezes++;
  g.ms += x.ms;
  return g;
}

// A reprovação conta para o último programador da task antes dela; falha de ambiente não é culpa de ninguém.
export function custos({ projeto = null, task = '' } = {}) {
  const tasks = new Map();
  const agentes = new Map();
  const modelosLocais = new Map();
  const autor = new Map();
  for (const x of lerExecucoes().filter((e) => (!projeto || e.projeto === projeto) && (!task || e.task === task))) {
    const a = somar(agentes, `${x.agente}|${x.ia}`, { agente: x.agente, ia: x.ia }, x);
    if (x.local?.modelo) {
      const ml = somar(modelosLocais, `${x.local.modelo}|${x.agente}`, { modelo: x.local.modelo, agente: x.agente, fallbacks: 0, passos: 0, picoContexto: 0 }, x);
      if (x.local.usouFallback) ml.fallbacks++;
      ml.passos += Number(x.local.passos || 0);
      if (Number(x.local.picoContexto || 0) > ml.picoContexto) ml.picoContexto = Number(x.local.picoContexto);
    }
    if (!x.task) continue;
    const k = `${x.projeto}|${x.task}`;
    const t = somar(tasks, k, { projeto: x.projeto, task: x.task, agentes: new Map() }, x);
    somar(t.agentes, x.agente, { agente: x.agente }, x);
    if (!['leitor', 'testador', 'revisor', 'verificador', 'construtor', 'planejador', 'escriba'].includes(x.agente)) autor.set(k, a);
    if (x.veredito !== 'REPROVADO' || x.ambiente) continue;
    t.reprovacoes++;
    if (autor.has(k)) autor.get(k).reprovacoes++;
  }
  const pior = (a, b) => b.reprovacoes - a.reprovacoes || b.ms - a.ms;
  return {
    tasks: [...tasks.values()].map((t) => ({ ...t, agentes: [...t.agentes.values()] })).sort(pior),
    agentes: [...agentes.values()].sort(pior),
    locais: [...modelosLocais.values()].sort(pior),
  };
}
