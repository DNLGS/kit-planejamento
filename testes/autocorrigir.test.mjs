import { projeto } from './apoio.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { autocorrigirKit } from '../nucleo/autocorrigir.mjs';
import { INSTALADO } from '../nucleo/config.mjs';
import { disjuntor, listarMelhorias, registrar, resolverMelhorias } from '../nucleo/melhorias.mjs';
import { rodarFila } from '../nucleo/rodar.mjs';

const git = (dir, ...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();
const verde = () => ({ status: 0, saida: 'ok' });

// Projeto com o disjuntor disparado e um repositório de mentira no lugar do kit-agentes.
function cenario(t) {
  const p = projeto();
  t.after(p.fim);
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-repo-'));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true, maxRetries: 3 }));
  fs.mkdirSync(path.join(repo, 'nucleo'));
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'kit-agentes', version: '2.1.0' }));
  fs.writeFileSync(path.join(repo, 'ok.mjs'), 'export const v = 1;\n');
  fs.writeFileSync(path.join(repo, 'nucleo', 'seguranca.mjs'), 'export const trava = true;\n');
  git(repo, 'init', '-b', 'main');
  git(repo, 'config', 'user.email', 'teste@local');
  git(repo, 'config', 'user.name', 'Teste');
  git(repo, 'config', 'core.autocrlf', 'false');
  git(repo, 'add', 'package.json', 'ok.mjs', 'nucleo');
  git(repo, 'commit', '-m', 'init');
  registrar(p.cfg, { tipo: 'erro', texto: 'PreToolUse A: boom 1' });
  registrar(p.cfg, { tipo: 'erro', texto: 'PreToolUse B: boom 2' });
  t.after(() => resolverMelhorias('todas', { normal: true }));
  assert.ok(disjuntor(p.cfg));
  return {
    p,
    repo,
    head: git(repo, 'rev-parse', 'HEAD'),
    chamar: (o) => autocorrigirKit({ cfg: p.cfg, ia: 'antigravity', fonte: repo, testarKit: verde, ...o }),
    branches: () => git(repo, 'branch', '--list', 'kit/*', '--format=%(refname:short)').split('\n').filter(Boolean),
    intacto(head) {
      assert.equal(git(repo, 'rev-parse', 'HEAD'), head);
      assert.equal(git(repo, 'symbolic-ref', '--short', 'HEAD'), 'main');
      assert.equal(git(repo, 'status', '--porcelain'), '');
      assert.equal(git(repo, 'worktree', 'list', '--porcelain').match(/^worktree /gm).length, 1);
    },
  };
}

test('autocorrigir: repo com alteração não commitada é recusado sem abrir sessão', (t) => {
  const k = cenario(t);
  fs.writeFileSync(path.join(k.repo, 'sujo.txt'), 'x\n');
  const r = k.chamar({ executarSessao: () => assert.fail('não devia abrir sessão') });
  assert.equal(r.ok, false);
  assert.match(r.motivo, /não commitadas/);
});

test('autocorrigir: testes vermelhos ou sessão que estoura não deixam sobra', (t) => {
  const k = cenario(t);
  const r = k.chamar({
    executarSessao({ cwd }) {
      fs.writeFileSync(path.join(cwd, 'ok.mjs'), 'export const v = 2;\n');
      git(cwd, 'commit', '-am', 'quebrado');
      return verde();
    },
    testarKit: () => ({ status: 1, saida: 'fail' }),
  });
  assert.equal(r.ok, false);
  assert.equal(r.revertido, true);
  assert.deepEqual(k.branches(), []);
  k.intacto(k.head);

  assert.throws(() => k.chamar({ executarSessao() { throw new Error('caiu'); } }), /caiu/);
  assert.deepEqual(k.branches(), []);
  k.intacto(k.head);
  assert.equal(process.env.KIT_AUTOCORRECAO, undefined);
});

test('autocorrigir: correção verde para numa branch, aponta trava alterada e espera aprovação', (t) => {
  const k = cenario(t);
  let testado = '';
  const r = k.chamar({
    executarSessao({ cwd, prompt }) {
      assert.notEqual(path.resolve(cwd), path.resolve(k.repo));
      assert.equal(process.env.KIT_AUTOCORRECAO, '1');
      assert.match(prompt, /NÃO instale/);
      fs.writeFileSync(path.join(cwd, 'ok.mjs'), 'export const v = 3;\n');
      git(cwd, 'commit', '-am', 'fix');
      // Sobra sem commit também tem de chegar à revisão.
      fs.writeFileSync(path.join(cwd, 'nucleo', 'seguranca.mjs'), 'export const trava = false;\n');
      return verde();
    },
    testarKit(dir) { testado = dir; return verde(); },
  });
  assert.equal(r.ok, false);
  assert.equal(r.aguardaAprovacao, true);
  assert.deepEqual(k.branches(), [r.branch]);
  assert.notEqual(path.resolve(testado), path.resolve(k.repo));
  assert.equal(git(k.repo, 'show', `${r.branch}:ok.mjs`), 'export const v = 3;');
  assert.equal(git(k.repo, 'show', `${r.branch}:nucleo/seguranca.mjs`), 'export const trava = false;');
  assert.match(r.motivo, /MEXE NAS TRAVAS.*nucleo\/seguranca\.mjs/);
  assert.match(r.motivo, /merge --ff-only/);
  k.intacto(k.head);
  assert.ok(disjuntor(k.p.cfg));

  // Com uma correção esperando, não gasta outra sessão.
  const espera = k.chamar({ executarSessao: () => assert.fail('não devia abrir sessão') });
  assert.equal(espera.aguardaAprovacao, true);
  assert.equal(espera.branch, r.branch);

  // Aprovada (merge), pode rodar de novo.
  git(k.repo, 'merge', '--ff-only', r.branch);
  let abriu = 0;
  k.chamar({ executarSessao: () => { abriu++; return verde(); } });
  assert.equal(abriu, 1);
});

test('autocorrigir: git sem nome e e-mail não perde a correção', (t) => {
  const k = cenario(t);
  git(k.repo, 'config', '--unset', 'user.email');
  git(k.repo, 'config', '--unset', 'user.name');
  // Sem config global e sem adivinhar pelo nome da máquina.
  const antes = { ...process.env };
  t.after(() => { for (const v of ['GIT_CONFIG_GLOBAL', 'GIT_CONFIG_NOSYSTEM', 'GIT_CONFIG_COUNT', 'GIT_CONFIG_KEY_0', 'GIT_CONFIG_VALUE_0']) { if (antes[v] === undefined) delete process.env[v]; else process.env[v] = antes[v]; } });
  Object.assign(process.env, { GIT_CONFIG_GLOBAL: path.join(k.repo, 'nao-existe'), GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'user.useConfigOnly', GIT_CONFIG_VALUE_0: 'true' });
  const r = k.chamar({
    executarSessao({ cwd }) {
      fs.writeFileSync(path.join(cwd, 'ok.mjs'), 'export const v = 4;\n');
      return verde();
    },
  });
  assert.equal(r.aguardaAprovacao, true);
  assert.equal(git(k.repo, 'show', `${r.branch}:ok.mjs`), 'export const v = 4;');
});

test('autocorrigir: só itens NORMAL baixados, sem mudar código, libera o disjuntor', (t) => {
  const k = cenario(t);
  const r = k.chamar({
    executarSessao() {
      resolverMelhorias(listarMelhorias({ projeto: path.basename(k.p.raiz) }).map((g) => g.chave), { normal: true });
      return verde();
    },
  });
  assert.equal(r.ok, true);
  assert.equal(r.alterado, false);
  assert.deepEqual(k.branches(), []);
  k.intacto(k.head);
});

test('autocorrigir: mudança no checkout principal ou no kit instalado é denunciada, sem desfazer', (t) => {
  const k = cenario(t);
  const alvo = path.join(k.repo, 'ok.mjs');
  const r = k.chamar({ executarSessao() { fs.writeFileSync(alvo, 'export const v = 9;\n'); return verde(); } });
  assert.equal(r.ok, false);
  assert.match(r.motivo, /fora da branch/);
  // Desfazer poderia apagar trabalho que o usuário fez enquanto a sessão rodava.
  assert.match(fs.readFileSync(alvo, 'utf8'), /v = 9/);
  git(k.repo, 'commit', '-am', 'volta a ficar limpo');

  const instalado = path.join(INSTALADO(), 'nucleo');
  t.after(() => fs.rmSync(instalado, { recursive: true, force: true }));
  const r2 = k.chamar({
    executarSessao() {
      fs.mkdirSync(instalado, { recursive: true });
      fs.writeFileSync(path.join(instalado, 'seguranca.mjs'), 'export const perigo = () => null;\n');
      return verde();
    },
  });
  assert.equal(r2.ok, false);
  assert.match(r2.motivo, /fora da branch.*kit instalado/);
});

test('autocorrigir: a sessão não consegue instalar nem remover o kit', (t) => {
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-casa-falsa-'));
  t.after(() => fs.rmSync(casa, { recursive: true, force: true }));
  const env = { ...process.env, HOME: casa, USERPROFILE: casa, CLAUDE_CONFIG_DIR: path.join(casa, 'claude'), XDG_CONFIG_HOME: path.join(casa, 'xdg'), KIT_AUTOCORRECAO: '1' };
  delete env.KIT_CASA;
  for (const extra of [[], ['--remover']]) {
    const r = spawnSync(process.execPath, [path.resolve(import.meta.dirname, '..', 'cli.mjs'), 'instalar', ...extra], { env, encoding: 'utf8', windowsHide: true });
    assert.notEqual(r.status, 0);
    assert.match(`${r.stdout}${r.stderr}`, /aprovação/);
  }
  assert.equal(fs.existsSync(path.join(casa, '.kit-agentes', 'nucleo')), false);
});

test('rodar: correção à espera de aprovação para a fila e mostra a branch', (t) => {
  const k = cenario(t);
  const r = rodarFila(k.p.cfg, {
    ia: 'antigravity',
    autocorrigir: () => ({ ok: false, aguardaAprovacao: true, motivo: 'correção pronta na branch kit/autocorrecao-x' }),
    executarSessao: () => assert.fail('não devia abrir sessão'),
  });
  assert.match(r.texto, /kit\/autocorrecao-x/);
  assert.doesNotMatch(r.texto, /não resolveu/);
});
