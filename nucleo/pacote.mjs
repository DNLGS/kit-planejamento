// Monta o que o subagente recebe junto com o pedido: task, regras, aprendizados e mapa dos arquivos.
// Assim ele começa sabendo onde olhar e não precisa varrer o projeto.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { buscar, carregar, formatar, pegarFila } from './aprendizados.mjs';
import { comandosDe, perfilDe } from './escopo.mjs';
import { barras, ehTeste, lerTexto } from './caminhos.mjs';
import { mapa, textoDoMapa } from './mapa.mjs';
import { direta, proximoId } from './tarefas.mjs';

const MODELOS = path.join(import.meta.dirname, '..', 'textos', 'modelos');

const ler = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '');

function docs(cfg, nome) {
  const d = path.join(cfg.raiz, cfg.docsDir);
  const sub = path.join(d, nome.toLowerCase());
  const partes = fs.existsSync(sub) ? fs.readdirSync(sub).filter((f) => f.endsWith('.md')).map((f) => ler(path.join(sub, f))) : [];
  return [ler(path.join(d, `${nome}.md`)), ...partes].join('\n');
}

// Texto das regras (AR-01, SE-03...) e critérios (CA-02) citados na task.
export function citados(cfg, texto) {
  const ids = [...new Set(texto.match(/\b(AR|QC|ST|CO|GO|SE|CA)-\d+\b/g) || [])];
  if (!ids.length) return '';
  const regras = docs(cfg, 'CONSTITUTION').split(/\r?\n/);
  const spec = `${docs(cfg, 'SPEC')}\n`;
  return ids.map((id) => {
    if (!id.startsWith('CA-')) return regras.find((l) => l.startsWith(`- ${id}:`));
    const i = spec.search(new RegExp(`^###\\s+${id}\\b`, 'm'));
    return i < 0 ? null : spec.slice(i).split(/\n(?=#{1,3}\s)/)[0].replace(/```\n?/g, '').trim();
  }).filter(Boolean).join('\n');
}

// Começo de um teste que já existe na mesma pasta, para o testador seguir a ferramenta e o estilo do projeto.
function testeVizinho(raiz, task) {
  for (const a of task.escrita.filter((x) => x.teste)) {
    const dir = path.join(raiz, path.dirname(a.caminho));
    if (!fs.existsSync(dir)) continue;
    const irmao = fs.readdirSync(dir).find((f) => f !== path.basename(a.caminho) && path.extname(f) === path.extname(a.caminho) && ehTeste(barras(path.join(path.dirname(a.caminho), f))));
    if (irmao) return { rel: barras(path.join(path.dirname(a.caminho), irmao)), texto: lerTexto(path.join(dir, irmao)).split(/\r?\n/).slice(0, 30).join('\n') };
  }
  return null;
}

function diff(raiz, arquivos) {
  const git = (...a) => execFileSync('git', ['-C', raiz, ...a], { encoding: 'utf8', maxBuffer: 20e6, stdio: ['ignore', 'pipe', 'ignore'] });
  try {
    const alvo = arquivos.length ? ['--', ...arquivos] : [];
    const novos = git('ls-files', '--others', '--exclude-standard', ...alvo).split('\n').filter(Boolean);
    const texto = `${git('diff', 'HEAD', ...alvo)}${novos.map((f) => `\n--- novo: ${f}\n${ler(path.join(raiz, f)).slice(0, 8000)}`).join('')}`;
    if (texto.trim()) return texto;
    return git('show', '--format=%h %s', 'HEAD', ...alvo);
  } catch {
    return '';
  }
}

export function montar({ cfg, agente, task, worktree, liberados = [], cli, nivel }) {
  const perfil = perfilDe(agente);
  const raiz = worktree || cfg.raiz;
  const partes = [];
  if (worktree) partes.push(`PASTA: ${worktree}\nTrabalhe só nela, com caminhos absolutos. Comandos: cd "${worktree}" && <comando>`);

  if (task) {
    partes.push(`# TASK\n${task.texto}`);
    const c = citados(cfg, task.texto);
    if (c) partes.push(`# REGRAS CITADAS\n${c}`);
    if (!['verificador', 'escriba'].includes(perfil.base)) {
      const a = buscar(`${task.titulo} ${task.campos.OBJ || ''} ${task.campos.LIB || ''} ${task.escrita.map((x) => path.basename(x.caminho)).join(' ')}`, carregar(cfg));
      if (a.length) partes.push(`# DO OBSIDIAN (já registrado; não repita o que está em falha)\n${formatar(a)}`);
    }
  }

  if (['task', 'docs'].includes(perfil.le) && perfil.base !== 'escriba') {
    const vistos = new Set();
    const mapas = [...(task ? [...task.leitura, ...task.escrita] : []), ...liberados].map((a) => {
      const abs = path.join(raiz, a.caminho);
      const k = `${a.caminho}:${a.faixa}`;
      if (vistos.has(k) || !fs.existsSync(abs) || fs.statSync(abs).isDirectory()) return null;
      vistos.add(k);
      return textoDoMapa(`${a.caminho}${a.faixa ? `:${a.faixa.join('-')}` : ''}`, mapa(abs, { faixa: a.faixa }));
    }).filter(Boolean);
    if (mapas.length) partes.push(`# MAPA (linha: declaração)\n${mapas.join('\n')}`);
  }

  const escreveTudo = perfil.base === 'programador' && direta(task);
  if (escreveTudo) partes.push('# TASK DIRETA\nVocê escreve também o teste: primeiro ele, falhando, depois o código. Não enfraqueça teste que já existe.');
  if (task && (perfil.base === 'testador' || escreveTudo)) {
    const v = testeVizinho(raiz, task);
    if (v) partes.push(`# TESTE VIZINHO (copie o estilo): ${v.rel}\n${v.texto}`);
  }

  if (perfil.base === 'planejador') {
    const modelo = ['completo', 'enxuto', 'direto'].find((n) => String(nivel).toLowerCase().includes(n));
    const comandos = Object.entries(cfg.comandos).filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join(' · ');
    partes.push(`docsDir: ${cfg.docsDir}\nPRÓXIMO ID: ${proximoId(cfg)}\nCOMANDOS DO PROJETO: ${comandos || 'nenhum'}`);
    if (modelo) partes.push(ler(path.join(MODELOS, `${modelo}.md`)).trim());
  }

  if (perfil.base === 'escriba') {
    const fila = pegarFila(cfg.principal || cfg.raiz);
    partes.push(`# FILA DE APRENDIZADOS (${fila.length})\n${fila.map((x) => `- ${x.tipo}: ${x.texto} [${[x.task, x.agente, x.data].filter(Boolean).join(' · ')}]`).join('\n')}`);
    const blocos = carregar(cfg);
    const ja = new Map(fila.flatMap((x) => buscar(x.texto, blocos, 2)).map((r) => [r.texto, r]));
    if (ja.size) partes.push(`# JÁ NO OBSIDIAN (não repita)\n${[...ja.values()].slice(0, 10).map((r) => r.texto.slice(0, 300)).join('\n\n')}`);
  }

  const comandos = Object.entries(comandosDe(perfil, { cfg, task, cli })).map(([k, c]) => `${k}: ${c}`);
  if (comandos.length) partes.push(`# COMANDOS PERMITIDOS (só estes, um por vez)\n${comandos.join('\n')}`);

  if (perfil.suite && cfg.comandos.coverage) partes.push(`COBERTURA MÍNIMA: ${cfg.coberturaMinima}%`);

  let corpo = partes.join('\n\n');
  const teto = cfg.limites.pacote;
  if (corpo.length > teto) corpo = `${corpo.slice(0, teto)}\n… pacote cortado em ${teto} caracteres`;

  if (perfil.base === 'revisor') {
    const d = diff(raiz, (task ? task.escrita : liberados).map((a) => a.caminho));
    if (d) corpo += `\n\n# DIFF\n${d.slice(0, 24000)}${d.length > 24000 ? '\n… diff cortado; leia o resto por faixa nos arquivos do escopo' : ''}`;
  }
  return corpo;
}
