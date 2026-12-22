// Task em paralelo: uma worktree em .worktrees/, dentro do projeto (a sessão não acessa pasta de fora), e a branch kit/T-xxx, que também serve de reserva entre IAs.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { casa } from './caminhos.mjs';
import { registrarEdicao } from './despacho.mjs';
import { lerEstado } from './estado.mjs';
import { acharTask, direta } from './tarefas.mjs';

const git = (dir, ...a) => {
  try {
    return execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).replace(/\s+$/, '');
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
  if (git(cfg.principal, 'branch', '--list', branch(id))) throw new Error(`${branch(id)} já existe: ${id} está reservada por outra sessão ou IA, em ${pastaDe(cfg, id)}`);
  const destino = pastaDe(cfg, id);
  ignorar(cfg.principal);
  git(cfg.principal, 'worktree', 'add', '-b', branch(id), destino);
  // Sem isso, projeto Node não roda na worktree. shortcut: só node_modules da raiz; monorepo precisa instalar na worktree.
  const nm = path.join(cfg.principal, 'node_modules');
  if (fs.existsSync(nm) && !fs.existsSync(path.join(destino, 'node_modules'))) fs.symlinkSync(nm, path.join(destino, 'node_modules'), 'junction');
  return destino;
}

function remover(cfg, id, forcar) {
  const destino = pastaDe(cfg, id);
  const nm = path.join(destino, 'node_modules');
  // Solta o atalho antes: remover a pasta com ele dentro poderia apagar o node_modules de verdade.
  if (fs.lstatSync(nm, { throwIfNoEntry: false })?.isSymbolicLink()) fs.unlinkSync(nm);
  git(cfg.principal, 'worktree', 'remove', ...(forcar ? ['--force'] : []), destino);
  git(cfg.principal, 'branch', '-D', branch(id));
}

// Commit único da task no checkout principal. Só entra o que está em ARQ.
export function integrar(cfg, id, { forcar = '', sessao } = {}) {
  const t = acharTask(cfg, id);
  const destino = pastaDe(cfg, id);
  if (!t || !fs.existsSync(destino)) throw new Error(`${id}: worktree não encontrada em ${destino}`);
  const semRevisao = !direta(t) && lerEstado(cfg.principal).vereditos[id]?.revisor?.veredito !== 'APROVADO';
  if (semRevisao && !forcar) throw new Error(`${id}: falta revisão aprovada. Se o revisor já aprovou e o veredito não foi gravado, use --forcar "<motivo>"`);
  const todas = mudancas(destino).filter((f) => f !== 'node_modules');
  const fora = todas.filter((f) => !t.escrita.some((a) => casa(a.caminho, f)));
  if (fora.length) throw new Error(`${id}: arquivo fora de ARQ: ${fora.join(', ')}. Corrija ARQ ou remova o arquivo`);
  if (todas.length) {
    git(destino, 'add', '--', ...todas);
    git(destino, 'commit', '-m', `${id}: ${t.titulo}`);
  }
  const commits = git(cfg.principal, 'rev-list', '--reverse', `HEAD..${branch(id)}`).split('\n').filter(Boolean);
  if (!commits.length) throw new Error(`${id}: nada para integrar`);
  try {
    git(cfg.principal, 'cherry-pick', ...commits);
  } catch (e) {
    try { git(cfg.principal, 'cherry-pick', '--abort'); } catch { /* não chegou a começar */ }
    throw new Error(`${id} não integrada, nada foi alterado no checkout. ${e.message}`);
  }
  // O código mudou no checkout principal sem passar pelas ferramentas de edição: falta testar tudo junto.
  for (const f of git(cfg.principal, 'diff', '--name-only', `HEAD~${commits.length}`, 'HEAD').split('\n').filter(Boolean)) registrarEdicao(cfg, path.join(cfg.principal, f), sessao);
  remover(cfg, id, true);
  return `${id} integrada em ${git(cfg.principal, 'rev-parse', '--short', 'HEAD')}${semRevisao ? ` (forçada: ${forcar})` : ''}. Falta rodar a suíte com tudo junto`;
}

// O que mudou na worktree, para o orquestrador conferir sem sair da pasta dele.
export function ver(cfg, id) {
  const destino = pastaDe(cfg, id);
  const novos = mudancas(destino).filter((f) => f !== 'node_modules');
  git(destino, 'add', '--intent-to-add', '--', ...novos);
  return `${novos.join('\n') || 'sem mudança'}\n\n${git(destino, 'diff', 'HEAD', '--', ...novos)}`.slice(0, 20000);
}

export function descartar(cfg, id) {
  remover(cfg, id, true);
  return `${id}: worktree e branch removidas`;
}
