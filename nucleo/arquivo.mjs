// Arquivo morto: tira do caminho o plano que já foi 100% concluído. Move, nunca apaga.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { barras } from './caminhos.mjs';
import { lerTasks } from './tarefas.mjs';

const base = (cfg) => path.join(cfg.raiz, cfg.docsDir);
const slug = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50);

// Candidatos: planos/<x>.md ou planos/<x>/, tasks/<x>.md e cada "## Sprint" já fechada dentro do TASKS.md.
export function candidatos(cfg) {
  const d = base(cfg);
  const lista = [];
  const avaliar = (nome, origem, tasks, extra = {}) => {
    if (tasks.length) lista.push({ nome, origem, ids: tasks.map((t) => t.id), pendentes: tasks.filter((t) => !t.feita).map((t) => t.id), ...extra });
  };
  for (const sub of ['planos', 'tasks']) {
    const p = path.join(d, sub);
    for (const f of fs.existsSync(p) ? fs.readdirSync(p) : []) {
      const abs = path.join(p, f);
      const arquivos = fs.statSync(abs).isDirectory() ? fs.readdirSync(abs, { recursive: true }).map((x) => path.join(abs, String(x))) : [abs];
      avaliar(f.replace(/\.md$/, ''), abs, arquivos.filter((x) => x.endsWith('.md')).flatMap((x) => lerTasks(fs.readFileSync(x, 'utf8'), x)));
    }
  }
  const unico = path.join(d, 'TASKS.md');
  if (fs.existsSync(unico)) {
    for (const [grupo, tasks] of Map.groupBy(lerTasks(fs.readFileSync(unico, 'utf8'), unico), (t) => t.grupo)) if (grupo) avaliar(slug(grupo), unico, tasks, { grupo });
  }
  return lista;
}

function mover(cfg, de, para) {
  fs.mkdirSync(path.dirname(para), { recursive: true });
  try {
    execFileSync('git', ['-C', cfg.raiz, 'mv', de, para], { stdio: 'ignore', windowsHide: true });
  } catch {
    fs.renameSync(de, para); // fora do git ou ainda não versionado
  }
}

// Documentos vivos que ainda citam o caminho antigo: "docs/x.md:12". Quem arquiva decide o que fazer com cada um.
function referencias(cfg, antigo) {
  const d = base(cfg);
  const citado = barras(path.relative(d, antigo)).replace(/\.md$/, '');
  const re = new RegExp(`(?<![\\w-])${citado.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`);
  return fs.readdirSync(d, { recursive: true }).map((f) => barras(f)).filter((f) => f.endsWith('.md') && !f.startsWith('arquivo/'))
    .flatMap((f) => fs.readFileSync(path.join(d, f), 'utf8').split('\n').flatMap((l, i) => (re.test(l) ? [`${cfg.docsDir}/${f}:${i + 1}`] : [])));
}

// avisar recebe o que foi junto e o que ainda aponta para o caminho antigo.
export function arquivar(cfg, nome, avisar = () => {}) {
  const c = candidatos(cfg).find((x) => x.nome === nome);
  if (!c) throw new Error(`plano "${nome}" não encontrado`);
  if (c.pendentes.length) throw new Error(`"${nome}" tem task pendente: ${c.pendentes.join(', ')}`);
  const mes = new Date().toISOString().slice(0, 7);
  const morto = path.join(base(cfg), 'arquivo');
  const ext = c.grupo || fs.statSync(c.origem).isFile() ? '.md' : '';
  const titulo = /^\d{4}-\d{2}/.test(c.nome) ? c.nome : `${mes}-${c.nome}`;
  let destino = path.join(morto, `${titulo}${ext}`);
  for (let i = 2; fs.existsSync(destino); i++) destino = path.join(morto, `${titulo}-${i}${ext}`);

  if (c.grupo) {
    const linhas = fs.readFileSync(c.origem, 'utf8').split('\n');
    const ini = linhas.findIndex((l) => l.replace(/\r$/, '') === `## ${c.grupo}`);
    let fim = linhas.findIndex((l, i) => i > ini && /^##\s/.test(l));
    if (fim < 0) fim = linhas.length;
    fs.mkdirSync(morto, { recursive: true });
    fs.writeFileSync(destino, linhas.slice(ini, fim).join('\n'));
    fs.writeFileSync(c.origem, [...linhas.slice(0, ini), ...linhas.slice(fim)].join('\n'));
  } else {
    // tasks/S-2.md ao lado de tasks/S-2/ é a visão geral do mesmo plano. Com task dentro é outro plano, com pendências próprias.
    const irmao = `${c.origem}.md`;
    const vaiJunto = !ext && fs.existsSync(irmao) && !lerTasks(fs.readFileSync(irmao, 'utf8'), irmao).length;
    mover(cfg, c.origem, destino);
    if (vaiJunto) {
      let para = `${destino}.md`;
      for (let i = 2; fs.existsSync(para); i++) para = `${destino}-geral-${i}.md`;
      mover(cfg, irmao, para);
      avisar(`foi junto: ${barras(path.relative(cfg.raiz, irmao))} → ${barras(path.relative(cfg.raiz, para))}`);
    }
    const citam = referencias(cfg, c.origem);
    if (citam.length) avisar(`ainda citam o caminho antigo, corrija: ${citam.join(' · ')}`);
  }
  const indice = path.join(morto, 'INDICE.md');
  if (!fs.existsSync(indice)) fs.writeFileSync(indice, '# Arquivo morto\n\n| Mês | Plano | Tasks |\n|---|---|---|\n');
  fs.appendFileSync(indice, `| ${mes} | [${c.nome}](${path.basename(destino)}) | ${c.ids.join(', ')} |\n`);
  return barras(path.relative(cfg.raiz, destino));
}
