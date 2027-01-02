import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { lerEstado } from '../nucleo/estado.mjs';
import { fecharLote } from '../nucleo/fechar.mjs';
import { criar, integrar, pastaDe } from '../nucleo/paralelo.mjs';
import { projeto } from './apoio.mjs';

const aprovarRevisor = (raiz, id) => {
  const estado = lerEstado(raiz);
  estado.vereditos[id] = { revisor: { veredito: 'APROVADO' } };
  fs.mkdirSync(path.join(raiz, '.kit'), { recursive: true });
  fs.writeFileSync(path.join(raiz, '.kit', 'estado.json'), JSON.stringify(estado, null, 2));
};

const git = (dir, ...a) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.autocrlf=false', ...a], {
  encoding: 'utf8',
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true,
}).trim();

function comDuasTasks(risco = 'fiscal') {
  return projeto({
    git: true,
    config: {
      comandos: { test: `${process.execPath} -e "process.exit(0)"`, build: '' },
    },
    arquivos: {
      '.env': null,
      'docs/planos/lote.md': `# Lote\n\n### T-001: Primeira task\n- [ ] Concluída\n- TIPO: api · DEP: nenhuma · RISCO: ${risco}\n- OBJ: criar a\n- LIB: nenhuma\n- ARQ: src/a.mjs (novo)\n- LER: src/cte.mjs\n- FAZER: 1) criar a\n- TESTES: ok\n- NUNCA: nada\n- PRONTO: ok\n\n### T-002: Segunda task\n- [ ] Concluída\n- TIPO: api · DEP: nenhuma · RISCO: ${risco}\n- OBJ: criar b\n- LIB: nenhuma\n- ARQ: src/b.mjs (novo)\n- LER: src/cte.mjs\n- FAZER: 1) criar b\n- TESTES: ok\n- NUNCA: nada\n- PRONTO: ok\n`,
    },
  });
}

const projetoLimpo = (opts = {}) => projeto({ git: true, ...opts, arquivos: { '.env': null, ...(opts.arquivos || {}) } });

test('criar() com branch órfã sem pasta e sem commits extras remove a branch e cria worktree', (t) => {
  const p = projetoLimpo();
  t.after(p.fim);
  git(p.raiz, 'branch', 'kit/T-012');
  assert.equal(git(p.raiz, 'branch', '--list', 'kit/T-012').replace(/^\*\s*/, '').trim(), 'kit/T-012');

  const destino = criar(p.cfg, 'T-012');
  assert.ok(fs.existsSync(destino));
  assert.equal(git(destino, 'rev-parse', '--abbrev-ref', 'HEAD'), 'kit/T-012');
});

test('criar() com branch órfã contendo commit não integrado lança erro preservando branch e commit', (t) => {
  const p = projetoLimpo();
  t.after(p.fim);
  git(p.raiz, 'checkout', '-qb', 'kit/T-012');
  fs.writeFileSync(path.join(p.raiz, 'src/extra.mjs'), 'export const extra = 1;\n');
  git(p.raiz, 'add', 'src/extra.mjs');
  git(p.raiz, 'commit', '-qm', 'extra nao integrado');
  const sha = git(p.raiz, 'rev-parse', 'HEAD');
  git(p.raiz, 'checkout', '-q', 'main');

  assert.throws(() => criar(p.cfg, 'T-012'), /kit\/T-012 já existe/);
  assert.equal(git(p.raiz, 'rev-parse', 'kit/T-012'), sha);
  assert.equal(git(p.raiz, 'rev-list', '--count', 'HEAD..kit/T-012'), '1');
});

test('integrar() sem user.name/user.email git globais commita e integra normalmente', (t) => {
  const p = projetoLimpo();
  t.after(p.fim);
  git(p.raiz, 'config', 'core.autocrlf', 'false');
  const destino = criar(p.cfg, 'T-012');
  fs.writeFileSync(path.join(destino, 'src/cfop.mjs'), 'export function validarCfop() { return ""; }\n');

  aprovarRevisor(p.cfg.principal, 'T-012');

  // Sem isto o git deduz a identidade pelo usuário e nome da máquina, e o fallback nunca é exercitado.
  git(p.raiz, 'config', 'user.useConfigOnly', 'true');
  const ambiente = {
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: path.join(p.raiz, '.git', 'sem-config-global'),
    GIT_AUTHOR_NAME: undefined,
    GIT_AUTHOR_EMAIL: undefined,
    GIT_COMMITTER_NAME: undefined,
    GIT_COMMITTER_EMAIL: undefined,
    EMAIL: undefined,
  };
  const definir = (vars) => {
    for (const [k, v] of Object.entries(vars)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };
  const anterior = Object.fromEntries(Object.keys(ambiente).map((k) => [k, process.env[k]]));
  t.after(() => definir(anterior));
  definir(ambiente);

  for (const ident of ['GIT_AUTHOR_IDENT', 'GIT_COMMITTER_IDENT']) {
    assert.throws(() => execFileSync('git', ['-C', destino, 'var', ident], { stdio: 'pipe', windowsHide: true }), `${ident} não pode existir na fixture`);
  }

  const msg = integrar(p.cfg, 'T-012');
  assert.match(msg, /T-012 integrada/);
  assert.ok(fs.existsSync(path.join(p.raiz, 'src/cfop.mjs')));
  assert.equal(git(p.raiz, 'log', '-1', '--format=%an <%ae> | %cn <%ce>'), 'kit-agentes <kit-agentes@localhost> | kit-agentes <kit-agentes@localhost>');
});

test('integrar() com MERGE_HEAD ou CHERRY_PICK_HEAD preso no principal falha com mensagem clara antes do cherry-pick', (t) => {
  const p = projetoLimpo();
  t.after(p.fim);
  const destino = criar(p.cfg, 'T-012');
  fs.writeFileSync(path.join(destino, 'src/cfop.mjs'), 'export function validarCfop() { return ""; }\n');

  aprovarRevisor(p.cfg.principal, 'T-012');

  const head = git(p.raiz, 'rev-parse', 'HEAD');
  const mergeHead = path.join(p.raiz, '.git', 'MERGE_HEAD');
  fs.writeFileSync(mergeHead, `${head}\n`);
  assert.throws(() => integrar(p.cfg, 'T-012'), /MERGE_HEAD/);
  fs.unlinkSync(mergeHead);

  const cpHead = path.join(p.raiz, '.git', 'CHERRY_PICK_HEAD');
  fs.writeFileSync(cpHead, `${head}\n`);
  assert.throws(() => integrar(p.cfg, 'T-012'), /CHERRY_PICK_HEAD/);
  fs.unlinkSync(cpHead);
});

// "a.mjs" é o primeiro do git status, com espaço antes do M: modificado sem git add.
function comPrimeiroModificado(arq) {
  const p = projeto({
    git: true,
    config: { comandos: { test: `"${process.execPath}" -e "process.exit(0)"`, build: '' } },
    arquivos: {
      '.env': null,
      'a.mjs': 'export const a = 1;\n',
      'src/b.mjs': 'export const b = 1;\n',
      'docs/planos/lote.md': `# Lote\n\n### T-001: Mudar a e b\n- [ ] Concluída\n- TIPO: api · DEP: nenhuma · RISCO: baixo\n- OBJ: mudar a e b\n- LIB: nenhuma\n- ARQ: ${arq}\n- LER: src/cte.mjs\n- CONTRATO: sem mudança\n- FAZER: 1) mudar\n- TESTES: nenhum\n- NUNCA: nada\n- PRONTO: ok\n`,
    },
  });
  git(p.raiz, 'config', 'core.autocrlf', 'false');
  git(p.raiz, 'add', 'a.mjs');
  git(p.raiz, 'commit', '-qm', 'a');
  fs.writeFileSync(path.join(p.raiz, 'a.mjs'), 'export const a = 2;\n');
  fs.writeFileSync(path.join(p.raiz, 'src/b.mjs'), 'export const b = 2;\n');
  aprovarRevisor(p.cfg.principal, 'T-001');
  return p;
}

test('fecharLote() com commit inclui o primeiro arquivo modificado do git status', (t) => {
  const p = comPrimeiroModificado('a.mjs · src/b.mjs');
  t.after(p.fim);
  const r = fecharLote(p.cfg, { ids: ['T-001'], commitMsg: 'muda a e b' });
  assert.equal(r.ok, true, r.texto);
  const nomes = git(p.raiz, 'show', '--name-only', '--format=', 'HEAD').split('\n');
  assert.ok(nomes.includes('a.mjs'), nomes.join(', '));
  assert.ok(nomes.includes('src/b.mjs'), nomes.join(', '));
  assert.doesNotMatch(r.texto, /FORA DO COMMIT/);
});

test('fecharLote() com commit deixa de fora o arquivo que não está em ARQ e mostra o nome completo', (t) => {
  const p = comPrimeiroModificado('src/b.mjs');
  t.after(p.fim);
  const r = fecharLote(p.cfg, { ids: ['T-001'], commitMsg: 'muda b' });
  assert.equal(r.ok, true, r.texto);
  const nomes = git(p.raiz, 'show', '--name-only', '--format=', 'HEAD').split('\n');
  assert.ok(nomes.includes('src/b.mjs'), nomes.join(', '));
  assert.ok(!nomes.includes('a.mjs'), nomes.join(', '));
  assert.match(r.texto, /FORA DO COMMIT: a\.mjs$/m);
});

test('fecharLote() com 2 worktrees precisando revisor emite delegações separadas com TASK: e PASTA:', (t) => {
  const p = comDuasTasks('fiscal');
  t.after(p.fim);
  const wt1 = criar(p.cfg, 'T-001');
  const wt2 = criar(p.cfg, 'T-002');
  fs.writeFileSync(path.join(wt1, 'src/a.mjs'), 'export const a = 1;\n');
  fs.writeFileSync(path.join(wt2, 'src/b.mjs'), 'export const b = 2;\n');

  const r = fecharLote(p.cfg, { ids: ['T-001', 'T-002'], semCommits: true });
  assert.equal(r.ok, false);
  assert.equal(r.etapaFalhou, 'revisor');
  assert.ok(!r.texto.includes('1 único agente `revisor`'));
  assert.ok(r.texto.includes(`TASK: T-001 · PASTA: ${wt1}`));
  assert.ok(r.texto.includes(`TASK: T-002 · PASTA: ${wt2}`));
});

test('fecharLote() com 2 tasks no mesmo checkout precisando revisor mantém instrução de 1 único revisor em lote', (t) => {
  const p = comDuasTasks('fiscal');
  t.after(p.fim);
  fs.writeFileSync(path.join(p.raiz, 'src/a.mjs'), 'export const a = 1;\n');
  fs.writeFileSync(path.join(p.raiz, 'src/b.mjs'), 'export const b = 2;\n');

  const r = fecharLote(p.cfg, { ids: ['T-001', 'T-002'], semCommits: true });
  assert.equal(r.ok, false);
  assert.equal(r.etapaFalhou, 'revisor');
  assert.ok(r.texto.includes('Delegue 1 único agente `revisor`'));
  assert.ok(!r.texto.includes('PASTA:'));
});

test('fecharLote() com commit vindo só de integrar(), commitMsg e publicarAoConcluir: true inclui PUBLICAR: na saída', (t) => {
  const p = projetoLimpo({
    config: {
      publicarAoConcluir: true,
      comandos: { test: `"${process.execPath}" -e "process.exit(0)"`, build: '' },
    },
    arquivos: {
      'docs/planos/lote.md': `# Lote\n\n### T-001: Primeira task\n- [ ] Concluída\n- TIPO: api · DEP: nenhuma · RISCO: baixo\n- OBJ: criar a\n- LIB: nenhuma\n- ARQ: src/a.mjs (novo)\n- LER: src/cte.mjs\n- FAZER: 1) criar a\n- TESTES: ok\n- NUNCA: nada\n- PRONTO: ok\n`,
    },
  });
  t.after(p.fim);
  // docs/ fora do git: concluir e arquivar não deixam nada pendente e o único commit é o de integrar().
  git(p.raiz, 'rm', '-rq', '--cached', 'docs');
  git(p.raiz, 'commit', '-qm', 'docs fora do git');
  fs.mkdirSync(path.join(p.raiz, '.git', 'info'), { recursive: true });
  fs.appendFileSync(path.join(p.raiz, '.git', 'info', 'exclude'), '\n/docs/\n');
  const base = git(p.raiz, 'rev-parse', 'HEAD');
  const wt = criar(p.cfg, 'T-001');
  fs.writeFileSync(path.join(wt, 'src/a.mjs'), 'export const a = 1;\n');
  aprovarRevisor(p.cfg.principal, 'T-001');

  // Sem remoto configurado, publicar() deve ser chamada e retornar aviso em PUBLICAR:.
  const r = fecharLote(p.cfg, { ids: ['T-001'], commitMsg: 'T-001: criar a' });
  assert.equal(r.ok, true, r.texto);
  assert.ok(fs.existsSync(pastaDe(p.cfg, 'T-001')) === false);
  assert.equal(r.commit, null, r.texto);
  assert.ok(r.texto.includes('COMMIT: nenhuma alteração pendente'), r.texto);
  assert.deepEqual(r.integradas, ['T-001']);
  assert.equal(git(p.raiz, 'log', '--format=%s', `${base}..HEAD`), 'T-001: Primeira task');
  assert.ok(r.texto.includes('PUBLICAR:'), r.texto);
});

// Worktree com commit da task e a main juntada no meio.
function comMergeNaBranch(t) {
  const p = projetoLimpo();
  t.after(p.fim);
  git(p.raiz, 'config', 'core.autocrlf', 'false');
  const destino = criar(p.cfg, 'T-012');
  fs.writeFileSync(path.join(destino, 'src/cfop.mjs'), 'export const a = 1;\n');
  git(destino, 'add', 'src/cfop.mjs');
  git(destino, 'commit', '-qm', 'parte 1');
  fs.writeFileSync(path.join(p.raiz, 'src/outro-da-main.mjs'), 'export const m = 1;\n');
  git(p.raiz, 'add', 'src/outro-da-main.mjs');
  git(p.raiz, 'commit', '-qm', 'da main');
  git(destino, 'merge', '-q', '--no-edit', 'main');
  fs.writeFileSync(path.join(destino, 'src/cfop.mjs'), 'export const a = 2;\n');
  aprovarRevisor(p.cfg.principal, 'T-012');
  return { p, destino };
}

test('integrar() com vários commits e merge da main na branch entra como um commit só', (t) => {
  const { p } = comMergeNaBranch(t);
  const antes = git(p.raiz, 'rev-parse', 'HEAD');
  assert.match(integrar(p.cfg, 'T-012'), /T-012 integrada/);
  assert.equal(git(p.raiz, 'rev-list', '--count', antes + '..HEAD'), '1');
  assert.equal(git(p.raiz, 'diff', '--name-only', antes, 'HEAD'), 'src/cfop.mjs');
  assert.equal(fs.readFileSync(path.join(p.raiz, 'src/cfop.mjs'), 'utf8'), 'export const a = 2;\n');
  assert.match(git(p.raiz, 'log', '-1', '--format=%s'), /^T-012: /);
});

test('integrar() de novo, com o conteúdo já no checkout, só remove a worktree', (t) => {
  const { p, destino } = comMergeNaBranch(t);
  git(destino, 'commit', '-qam', 'parte 2');
  // Como fica quando o commit entrou e a pasta não pôde ser apagada.
  fs.writeFileSync(path.join(p.raiz, 'src/cfop.mjs'), 'export const a = 2;\n');
  git(p.raiz, 'add', 'src/cfop.mjs');
  git(p.raiz, 'commit', '-qm', 'T-012: entrou antes');
  const antes = git(p.raiz, 'rev-parse', 'HEAD');
  assert.match(integrar(p.cfg, 'T-012'), /T-012 já estava integrada/);
  assert.equal(git(p.raiz, 'rev-parse', 'HEAD'), antes);
  assert.equal(fs.existsSync(destino), false);
  assert.equal(git(p.raiz, 'branch', '--list', 'kit/T-012'), '');
});

test('integrar() com conflito entre vários commits não altera o checkout nem apaga a worktree', (t) => {
  const { p, destino } = comMergeNaBranch(t);
  fs.writeFileSync(path.join(p.raiz, 'src/cfop.mjs'), 'export const a = 9;\n');
  git(p.raiz, 'add', 'src/cfop.mjs');
  git(p.raiz, 'commit', '-qm', 'conflita');
  const antes = git(p.raiz, 'rev-parse', 'HEAD');
  assert.throws(() => integrar(p.cfg, 'T-012'), /não integrada, nada foi alterado/);
  assert.equal(git(p.raiz, 'rev-parse', 'HEAD'), antes);
  assert.equal(git(p.raiz, 'status', '--porcelain', '--untracked-files=no'), '');
  assert.ok(fs.existsSync(destino));
});

test('fecharLote() com uma task só, em worktree, diz a PASTA na delegação ao revisor', (t) => {
  const p = comDuasTasks('fiscal');
  t.after(p.fim);
  const wt = criar(p.cfg, 'T-001');
  fs.writeFileSync(path.join(wt, 'src/a.mjs'), 'export const a = 1;\n');
  const r = fecharLote(p.cfg, { ids: ['T-001'], semCommits: true });
  assert.equal(r.etapaFalhou, 'revisor');
  assert.ok(r.texto.includes('TASK: T-001 · PASTA: ' + wt), r.texto);
});

test('fecharLote() com erro ao publicar mantém o relatório do que já foi feito', (t) => {
  const p = comPrimeiroModificado('a.mjs · src/b.mjs');
  t.after(p.fim);
  git(p.raiz, 'remote', 'add', 'origin', path.join(p.raiz, 'nao-existe.git'));
  const cfg = { ...p.cfg, publicarAoConcluir: true, publicacao: { modo: 'direto' } };
  const r = fecharLote(cfg, { ids: ['T-001'], commitMsg: 'muda a e b', publicarTitulo: 'muda a e b' });
  assert.equal(r.ok, false);
  assert.equal(r.etapaFalhou, 'publicar');
  assert.deepEqual(r.concluidas, ['T-001']);
  assert.match(r.texto, /^COMMIT: /m);
  assert.match(r.texto, /^PUBLICAR: FALHOU\./m);
});
