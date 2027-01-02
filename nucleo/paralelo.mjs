// Task em paralelo: uma worktree em .worktrees/, dentro do projeto (a sessão não acessa pasta de fora), e a branch kit/T-xxx, que também serve de reserva entre IAs.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { casa, mesmo } from './caminhos.mjs';
import { editadaDesde, registrarEdicao, revisorAprovou, textoVencida } from './despacho.mjs';
import { lerEstado } from './estado.mjs';
import { acharTask, direta, revisaoDispensavel } from './tarefas.mjs';

const git = (dir, ...a) => {
  try {
    return execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).replace(/\s+$/, '');
  } catch (e) {
    throw new Error(`git ${a[0]}: ${(e.stderr || e.message).trim()}`);
  }
};
export function pastaDe(cfg, id) {
  // Até a 2.1 ficava ao lado do projeto: worktree já aberta lá continua valendo.
  const antiga = path.join(path.dirname(cfg.principal), `wt-${path.basename(cfg.principal)}-${id}`);
  return fs.existsSync(antiga) ? antiga : path.join(cfg.principal, '.worktrees', id);
}
const branch = (id) => `kit/${id}`;

// "git status" → caminhos relativos ao repositório, sem perder nome com espaço ou renomeado.
const mudancas = (dir) => git(dir, 'status', '--porcelain', '-z', '--no-renames', '--untracked-files=all').split('\0').filter(Boolean).map((l) => l.slice(3));

const TIPO_LINK = process.platform === 'win32' ? 'junction' : 'dir';
const ehAtalho = (f) => Boolean(fs.lstatSync(f, { throwIfNoEntry: false })?.isSymbolicLink());
const doModules = (f) => /^node_modules(\/|$)/.test(f);
const GERADO = /(^|\/)(node_modules|dist|build|lib|out|bin|obj|coverage)\//i;

// Arquivo de ARQ que o .gitignore esconde: não aparece no "git status", ficaria fora do commit e sumiria com a worktree.
// Pasta ou curinga em ARQ pode conter saída de build: essa não conta. Citado pelo nome, conta sempre.
function ignorados(dir, task) {
  if (!task?.escrita.length) return [];
  const alvos = task.escrita.map((a) => (/[*?]/.test(a.caminho) ? `:(glob)${a.caminho}` : `:(literal)${a.caminho}`));
  return git(dir, 'ls-files', '--others', '--ignored', '--exclude-standard', '-z', '--', ...alvos).split('\0')
    .filter((f) => f && !doModules(f) && (!GERADO.test(f) || task.escrita.some((a) => mesmo(a.caminho, f))));
}

// Dependência é atalho para a do checkout principal. Pacote do próprio monorepo (workspace) aponta para a cópia da worktree:
// senão build e teste daqui usariam o código do checkout principal, sem o que a task mudou.
// shortcut: só node_modules da raiz; o de dentro de cada pacote precisa ser instalado na worktree.
function ligarModulos(principal, destino) {
  const de = path.join(principal, 'node_modules');
  const para = path.join(destino, 'node_modules');
  if (!fs.existsSync(de) || fs.existsSync(para)) return;
  const raiz = fs.realpathSync.native(principal);
  // Caminho do pacote no projeto, se a entrada for atalho para uma pasta dele que também existe na worktree.
  const workspace = (f) => {
    if (!ehAtalho(f) || !fs.existsSync(f)) return null;
    const rel = path.relative(raiz, fs.realpathSync.native(f));
    if (!rel || path.isAbsolute(rel) || /^(\.\.|node_modules|\.worktrees)([\\/]|$)/.test(rel)) return null;
    return fs.existsSync(path.join(destino, rel, 'package.json')) ? rel : null;
  };
  const filhos = (dir) => fs.readdirSync(dir).map((n) => path.join(dir, n)).filter((f) => fs.statSync(f, { throwIfNoEntry: false })?.isDirectory());
  const escopo = (f) => path.basename(f).startsWith('@') && !ehAtalho(f);
  const topo = filhos(de);
  const pacotes = new Map(topo.flatMap((f) => (escopo(f) ? filhos(f) : [f])).flatMap((f) => { const rel = workspace(f); return rel ? [[f, rel]] : []; }));
  if (!pacotes.size) { fs.symlinkSync(de, para, TIPO_LINK); return; }

  const ligar = (f) => fs.symlinkSync(pacotes.has(f) ? path.join(destino, pacotes.get(f)) : f, path.join(para, path.relative(de, f)), TIPO_LINK);
  fs.mkdirSync(para);
  for (const f of topo) {
    const dentro = escopo(f) ? filhos(f) : [];
    if (!dentro.some((x) => pacotes.has(x))) { ligar(f); continue; }
    fs.mkdirSync(path.join(para, path.basename(f)));
    dentro.forEach(ligar);
  }
  // Pacote que é importado já compilado (dist fora do git) quebraria até o primeiro build: começa com a compilação do principal.
  for (const rel of new Set(pacotes.values())) {
    const manifesto = fs.readFileSync(path.join(destino, rel, 'package.json'), 'utf8');
    for (const saida of ['dist', 'build', 'lib', 'out']) {
      const [origem, copia] = [principal, destino].map((r) => path.join(r, rel, saida));
      if (new RegExp(`"(\\./)?${saida}/`).test(manifesto) && fs.existsSync(origem) && !fs.existsSync(copia)) fs.cpSync(origem, copia, { recursive: true });
    }
  }
}

// Solta os atalhos antes de remover a pasta: apagar com eles dentro poderia apagar o node_modules de verdade.
function soltarModulos(nm) {
  if (ehAtalho(nm)) { fs.unlinkSync(nm); return; }
  if (!fs.existsSync(nm)) return;
  for (const n of fs.readdirSync(nm)) {
    const f = path.join(nm, n);
    if (ehAtalho(f)) fs.unlinkSync(f);
    else if (n.startsWith('@')) soltarModulos(f);
  }
}

// Só neste clone, sem mexer no .gitignore do projeto.
function ignorar(raiz) {
  const f = path.resolve(raiz, git(raiz, 'rev-parse', '--git-path', 'info/exclude'));
  const atual = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '';
  if (/^\/?\.worktrees\/?$/m.test(atual)) return;
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, `${atual}${atual && !atual.endsWith('\n') ? '\n' : ''}/.worktrees/\n`);
}

// Vitest e Jest entram em pasta com ponto: a suíte daqui rodaria também os testes da worktree.
export function avisoRunner(cfg) {
  const ler = (f) => fs.readFileSync(path.join(cfg.principal, f), 'utf8');
  const nomes = fs.readdirSync(cfg.principal).filter((f) => /^(package\.json|(vite|vitest|jest)\.config\.\w+)$/.test(f));
  const runner = nomes.includes('package.json') && ler('package.json').match(/"(vitest|jest)"\s*:/)?.[1];
  return runner && !nomes.some((f) => ler(f).includes('.worktrees')) ? `AVISO: exclua ".worktrees/" na config do ${runner}; senão a suíte deste checkout roda também os testes da worktree` : '';
}

export function criar(cfg, id) {
  if (!acharTask(cfg, id)) throw new Error(`${id} não existe`);
  const sujos = mudancas(cfg.principal).filter((f) => !casa(cfg.docsDir, f) && !/^\.(kit|claude|opencode)\//.test(f));
  if (sujos.length) throw new Error(`há mudança sem commit (${sujos.slice(0, 5).join(', ')}): a worktree não a enxergaria. Faça commit ou execute em sequência`);
  git(cfg.principal, 'worktree', 'prune');
  const destino = pastaDe(cfg, id);
  if (git(cfg.principal, 'branch', '--list', branch(id))) {
    if (!fs.existsSync(destino) && git(cfg.principal, 'rev-list', '--count', `HEAD..${branch(id)}`) === '0') {
      git(cfg.principal, 'branch', '-D', branch(id));
    } else {
      throw new Error(`${branch(id)} já existe: ${id} está reservada por outra sessão ou IA, em ${destino}`);
    }
  }
  ignorar(cfg.principal);
  git(cfg.principal, 'worktree', 'add', '-b', branch(id), destino);
  ligarModulos(cfg.principal, destino); // sem isso, projeto Node não roda na worktree
  return destino;
}

function remover(cfg, id, forcar) {
  const destino = pastaDe(cfg, id);
  soltarModulos(path.join(destino, 'node_modules'));
  git(cfg.principal, 'worktree', 'remove', ...(forcar ? ['--force'] : []), destino);
  git(cfg.principal, 'branch', '-D', branch(id));
}

// Commit único da task no checkout principal. Só entra o que está em ARQ.
export function integrar(cfg, id, { forcar = '', sessao } = {}) {
  const t = acharTask(cfg, id);
  const destino = pastaDe(cfg, id);
  if (!t || !fs.existsSync(destino)) throw new Error(`${id}: worktree não encontrada em ${destino}`);
  const estado = lerEstado(cfg.principal);
  const rapida = estado.revisoesRapidas?.[id];
  const rapidaOk = revisaoDispensavel(t, cfg) && Boolean(rapida?.ok && !rapida.precisaRevisorLlm) && !editadaDesde(estado, t, destino, rapida.quando);
  const semRevisao = !direta(t) && !rapidaOk && !revisorAprovou(estado, t, destino);
  if (semRevisao && !forcar && estado.vereditos[id]?.revisor?.veredito === 'APROVADO') throw new Error(`${id}: ${textoVencida(id)}`);
  if (semRevisao && !forcar) throw new Error(`${id}: falta revisão aprovada. Se o revisor já aprovou e o veredito não foi gravado, use --forcar "<motivo>"`);
  const todas = mudancas(destino).filter((f) => !doModules(f));
  const fora = todas.filter((f) => !t.escrita.some((a) => casa(a.caminho, f)));
  if (fora.length) throw new Error(`${id}: arquivo fora de ARQ: ${fora.join(', ')}. Corrija ARQ ou remova o arquivo`);
  const escondidos = ignorados(destino, t);
  if (escondidos.length) throw new Error(`${id}: arquivo de ARQ ignorado pelo .gitignore: ${escondidos.join(', ')}. Ficaria fora do commit e seria apagado com a worktree. É da task → git -C "${destino}" add -f -- <arquivo> e integre de novo (depois ajuste o .gitignore); não é → remova o arquivo`);
  if (todas.length) {
    // -f: a lista já é do "git status"; sem ele o git recusa o ignorado que foi incluído de propósito.
    git(destino, 'add', '-f', '--', ...todas);
    const ident = (() => {
      try { git(destino, 'var', 'GIT_COMMITTER_IDENT'); git(destino, 'var', 'GIT_AUTHOR_IDENT'); return []; }
      catch { return ['-c', 'user.name=kit-agentes', '-c', 'user.email=kit-agentes@localhost']; }
    })();
    git(destino, ...ident, 'commit', '-m', `${id}: ${t.titulo}`);
  }
  for (const ref of ['MERGE_HEAD', 'CHERRY_PICK_HEAD']) {
    let pendente = false;
    try { pendente = Boolean(git(cfg.principal, 'rev-parse', '-q', '--verify', ref)); } catch { /* não há operação pendente */ }
    if (pendente) throw new Error(`${id}: há operação git pendente (${ref}) no checkout principal. Conclua ou aborte antes de integrar`);
  }
  const commits = git(cfg.principal, 'rev-list', '--reverse', '--parents', `HEAD..${branch(id)}`).split('\n').filter(Boolean).map((l) => l.split(' '));
  if (!commits.length) throw new Error(`${id}: nada para integrar`);
  const antes = git(cfg.principal, 'rev-parse', 'HEAD');
  const base = git(cfg.principal, 'merge-base', 'HEAD', branch(id));
  const mudou = git(cfg.principal, 'diff', '--name-only', '--no-renames', '-z', base, branch(id)).split('\0').filter(Boolean);
  if (!mudou.length) throw new Error(`${id}: nada para integrar`);
  // Integração anterior que só não conseguiu apagar a pasta: o conteúdo já está aqui, e repetir daria commit vazio.
  const diferem = new Set(git(cfg.principal, 'diff', '--name-only', '--no-renames', '-z', 'HEAD', branch(id)).split('\0'));
  const jaEntrou = !mudou.some((f) => diferem.has(f));
  try {
    const ident = (() => {
      try { git(cfg.principal, 'var', 'GIT_COMMITTER_IDENT'); git(cfg.principal, 'var', 'GIT_AUTHOR_IDENT'); return []; }
      catch { return ['-c', 'user.name=kit-agentes', '-c', 'user.email=kit-agentes@localhost']; }
    })();
    // Vários commits, ou merge da base no meio: entra só o resultado, num commit único. Um a um, o merge e o que já está aqui dariam conflito.
    const [sha, ...pais] = commits[0];
    const unico = commits.length === 1 && pais.length === 1 ? sha
      : git(cfg.principal, ...ident, 'commit-tree', `${branch(id)}^{tree}`, '-p', base, '-m', `${id}: ${t.titulo}`);
    if (!jaEntrou) git(cfg.principal, ...ident, 'cherry-pick', unico);
  } catch (e) {
    try { git(cfg.principal, 'cherry-pick', '--abort'); } catch { /* não chegou a começar */ }
    throw new Error(`${id} não integrada, nada foi alterado no checkout. ${e.message}`);
  }
  // O código mudou no checkout principal sem passar pelas ferramentas de edição: falta testar tudo junto.
  // A revisão desta task já viu o código; a das outras que dividem o arquivo, não. Forçada sem revisão ou direta: ninguém viu.
  for (const f of git(cfg.principal, 'diff', '--name-only', antes, 'HEAD').split('\n').filter(Boolean)) registrarEdicao(cfg, path.join(cfg.principal, f), sessao, { revisadaEm: semRevisao || direta(t) ? '' : id });
  let aviso = '';
  // O commit já entrou: pasta presa por outro programa não pode virar erro de integração.
  try { remover(cfg, id, true); } catch (e) { aviso = `. AVISO: a worktree não foi removida (${e.message}). Feche o que usa ${destino} e rode worktree descartar ${id}`; }
  return `${id} ${jaEntrou ? 'já estava integrada' : 'integrada'} em ${git(cfg.principal, 'rev-parse', '--short', 'HEAD')}${semRevisao ? ` (forçada: ${forcar})` : ''}. Falta rodar a suíte com tudo junto${aviso}`;
}

// O que mudou na worktree, para o orquestrador conferir sem sair da pasta dele.
export function ver(cfg, id) {
  const destino = pastaDe(cfg, id);
  const novos = mudancas(destino).filter((f) => !doModules(f));
  git(destino, 'add', '-f', '--intent-to-add', '--', ...novos);
  const escondidos = ignorados(destino, acharTask(cfg, id));
  const aviso = escondidos.length ? `AVISO: ignorado pelo .gitignore, fora do diff e do commit: ${escondidos.join(', ')}\n\n` : '';
  return `${aviso}${novos.join('\n') || 'sem mudança'}\n\n${git(destino, 'diff', 'HEAD', '--', ...novos)}`.slice(0, 20000);
}

export function descartar(cfg, id) {
  remover(cfg, id, true);
  return `${id}: worktree e branch removidas`;
}
