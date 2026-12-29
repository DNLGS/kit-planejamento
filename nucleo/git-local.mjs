// Cria um repositório Git local sobre projetos SVN (ou sem Git) para liberar diff, grep, commits locais e worktrees.
// Tudo que é exclusão fica em .git/info/exclude (sem criar .gitignore solto na cópia SVN) e core.autocrlf=false preserva CRLF.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { temGit, temSvn } from './caminhos.mjs';
import { gravarConfig, lerJson } from './config.mjs';

const MARCA_EXCLUDE = '# kit-agentes: exclusoes locais (copia SVN)';

export const EXCLUIR_LOCAL = [
  MARCA_EXCLUDE,
  '.svn/',
  '.worktrees/',
  '.kit/estado.json',
  '.kit/*.lock',
  '.kit/*.tmp',
  '.kit/fila/',
  '.kit/base/',
  '.kit/relatorio-testes.md',
  '.kit/erros.log',
  '.kit/pendencias.json',
  '.kit/pausar.flag',
  '# segredos nunca entram no commit base local',
  '.env',
  '.env.*',
  '!.env.example',
  '*.pem',
  '*.key',
  '*.pfx',
  '*.p12',
  '*.jks',
  '*.keystore',
  '# artefatos gerados, binarios pesados e temporarios (Delphi, .NET, Node, Python)',
  '__history/',
  '__recovery/',
  'node_modules/',
  'bin/',
  'obj/',
  'dist/',
  'build/',
  '.vs/',
  '__pycache__/',
  '.venv/',
  '*.dcu',
  '*.bpl',
  '*.dcp',
  '*.exe',
  '*.dll',
  '*.lib',
  '*.res',
  '*.map',
  '*.rsm',
  '*.drc',
  '*.local',
  '*.identcache',
  '*.stat',
  '*.tvsconfig',
  '*.~*',
  '*.bak',
  '*.log',
  '*.fdb',
  '*.gdb',
  '*.fbk',
  '*.zip',
  '*.rar',
  '*.7z',
].join('\n');

function git(raiz, args) {
  return execFileSync('git', ['-C', raiz, ...args], {
    encoding: 'utf8',
    maxBuffer: 50e6,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  }).trim();
}

function identidadeGit(raiz) {
  try {
    git(raiz, ['var', 'GIT_COMMITTER_IDENT']);
    git(raiz, ['var', 'GIT_AUTHOR_IDENT']);
    return [];
  } catch {
    return ['-c', 'user.name=kit-agentes', '-c', 'user.email=kit-agentes@localhost'];
  }
}

export function criarGitLocal(raiz, { simular = false } = {}) {
  const dir = path.resolve(raiz || process.cwd());
  if (temGit(dir)) return { criado: false, jaExistia: true, passos: ['repositório git já existe'] };

  const svn = temSvn(dir);
  const passos = [
    `git init -b main em ${dir}`,
    'configurar core.autocrlf=false e core.quotepath=false (preserva CRLF/Windows-1252)',
    'gravar exclusões em .git/info/exclude (.svn/, binários, gerados e segredos; sem criar .gitignore na pasta)',
    `commit inicial local ("chore: base local git${svn ? ' sobre copia SVN' : ''}")`,
  ];
  const cfgArq = path.join(dir, '.kit', 'config.json');
  const temCfg = fs.existsSync(cfgArq);
  if (temCfg && svn) passos.push('definir publicarAoConcluir: false em .kit/config.json');
  if (simular) return { criado: false, simular: true, svn, passos };

  try {
    execFileSync('git', ['--version'], { stdio: 'ignore', windowsHide: true, timeout: 5000 });
  } catch {
    throw new Error('git não encontrado no PATH: instale o Git para criar o repositório local');
  }

  git(dir, ['init', '-q', '-b', 'main']);
  git(dir, ['config', 'core.autocrlf', 'false']);
  git(dir, ['config', 'core.quotepath', 'false']);

  const excludeArq = path.join(dir, '.git', 'info', 'exclude');
  fs.mkdirSync(path.dirname(excludeArq), { recursive: true });
  const atual = fs.existsSync(excludeArq) ? fs.readFileSync(excludeArq, 'utf8') : '';
  if (!atual.includes(MARCA_EXCLUDE)) {
    const sep = atual && !atual.endsWith('\n') ? '\n' : '';
    fs.writeFileSync(excludeArq, `${atual}${sep}${EXCLUIR_LOCAL}\n`);
  }

  git(dir, ['add', '-A']);
  const ident = identidadeGit(dir);
  const msg = svn ? 'chore: base local git sobre copia SVN' : 'chore: base local git';
  git(dir, [...ident, 'commit', '-q', '--allow-empty', '-m', msg]);

  if (temCfg && svn) {
    const lido = lerJson(cfgArq);
    if (lido.valor && lido.valor.publicarAoConcluir !== false) {
      gravarConfig(dir, { ...lido.valor, publicarAoConcluir: false });
    }
  }

  return { criado: true, svn, passos };
}
