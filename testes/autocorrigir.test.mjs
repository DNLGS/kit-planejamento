import { projeto, TASK } from './apoio.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { autocorrigirKit } from '../nucleo/autocorrigir.mjs';
import { INSTALADO } from '../nucleo/config.mjs';
import { atualizar, lerEstado } from '../nucleo/estado.mjs';
import { disjuntor, listarMelhorias, registrar, resolverMelhorias } from '../nucleo/melhorias.mjs';
import { lerPendencias, rodarFila } from '../nucleo/rodar.mjs';
import { marcarFeitas } from '../nucleo/tarefas.mjs';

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
  registrar(p.cfg, { tipo: 'erro', texto: 'PreToolUse C: boom 3' });
  t.after(() => resolverMelhorias('todas', { normal: true }));
  assert.ok(disjuntor(p.cfg));
  return {
    p,
    repo,
    head: git(repo, 'rev-parse', 'HEAD'),
    chamar: (o) => autocorrigirKit({ cfg: p.cfg, ia: 'antigravity', fonte: repo, testarKit: verde, instalarKit: verde, sincronizarProjeto: verde, ...o }),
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

test('autocorrigir: padrão autoAplicar "tudo" faz merge, reinstala, sincroniza, resolve melhorias e libera o disjuntor', (t) => {
  const k = cenario(t);
  let testado = '';
  let instaladoDe = '';
  let sincronizado = '';
  const chavesAntes = listarMelhorias({ projeto: path.basename(k.p.raiz) }).map((g) => g.chave);
  const r = k.chamar({
    executarSessao({ cwd, prompt }) {
      assert.notEqual(path.resolve(cwd), path.resolve(k.repo));
      assert.equal(process.env.KIT_AUTOCORRECAO, '1');
      assert.match(prompt, /NÃO instale/);
      fs.writeFileSync(path.join(cwd, 'ok.mjs'), 'export const v = 3;\n');
      git(cwd, 'commit', '-am', `fix: corrige ${chavesAntes[0]}`);
      // Sobra sem commit (inclusive em trava) também é incluída e aplicada no modo "tudo".
      fs.writeFileSync(path.join(cwd, 'nucleo', 'seguranca.mjs'), 'export const trava = false;\n');
      return verde();
    },
    testarKit(dir) { testado = dir; return verde(); },
    instalarKit(dir) { instaladoDe = dir; return verde(); },
    sincronizarProjeto(dir, raizProj) { sincronizado = `${dir}|${raizProj}`; return verde(); },
  });
  assert.equal(r.ok, true);
  assert.equal(r.aplicado, true);
  assert.equal(r.alterado, true);
  assert.deepEqual(k.branches(), []);
  assert.notEqual(path.resolve(testado), path.resolve(k.repo));
  assert.equal(path.resolve(instaladoDe), path.resolve(k.repo));
  assert.equal(sincronizado, `${k.repo}|${k.p.raiz}`);
  assert.equal(fs.readFileSync(path.join(k.repo, 'ok.mjs'), 'utf8'), 'export const v = 3;\n');
  assert.equal(fs.readFileSync(path.join(k.repo, 'nucleo', 'seguranca.mjs'), 'utf8'), 'export const trava = false;\n');
  assert.equal(disjuntor(k.p.cfg), null);
  assert.deepEqual(r.resolvidos, [chavesAntes[0]]);
  assert.match(r.motivo, /aplicada automaticamente/);
  assert.match(r.motivo, /nucleo\/seguranca\.mjs/);
  // Resolvido sem --normal: se o mesmo erro voltar, aparece marcado como VOLTOU.
  registrar(k.p.cfg, { tipo: 'erro', texto: 'PreToolUse A: boom 1' });
  assert.ok(listarMelhorias({ projeto: path.basename(k.p.raiz) }).find((g) => g.chave === chavesAntes[0]).voltou);
});

test('autocorrigir: falha ao reinstalar no autoAplicar reverte o merge e preserva a branch', (t) => {
  const k = cenario(t);
  const r = k.chamar({
    executarSessao({ cwd }) {
      fs.writeFileSync(path.join(cwd, 'ok.mjs'), 'export const v = 7;\n');
      git(cwd, 'commit', '-am', 'fix');
      return verde();
    },
    instalarKit: () => ({ status: 1, saida: 'falha na instalação' }),
  });
  assert.equal(r.ok, false);
  assert.match(r.motivo, /merge revertido.*falha ao reinstalar/);
  assert.deepEqual(k.branches(), [r.branch]);
  k.intacto(k.head);
  assert.ok(disjuntor(k.p.cfg));
});

test('autocorrigir: com autoAplicar "nunca", para numa branch, aponta trava alterada e espera aprovação', (t) => {
  const k = cenario(t);
  let testado = '';
  const r = k.chamar({
    autoAplicar: 'nunca',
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

  // Com uma correção esperando e autoAplicar "nunca", não gasta outra sessão.
  const espera = k.chamar({ autoAplicar: 'nunca', executarSessao: () => assert.fail('não devia abrir sessão') });
  assert.equal(espera.aguardaAprovacao, true);
  assert.equal(espera.branch, r.branch);

  // Trocando para autoAplicar "tudo", aplica a branch pronta sem abrir nova sessão.
  const aplicou = k.chamar({ autoAplicar: 'tudo', executarSessao: () => assert.fail('não devia abrir sessão') });
  assert.equal(aplicou.ok, true);
  assert.equal(aplicou.aplicado, true);
  assert.deepEqual(k.branches(), []);
  assert.equal(disjuntor(k.p.cfg), null);
});

test('autocorrigir: com autoAplicar "seguro", aplica fora das travas e pede aprovação se mexer em trava', (t) => {
  const k = cenario(t);
  const rTrava = k.chamar({
    autoAplicar: 'seguro',
    executarSessao({ cwd }) {
      fs.writeFileSync(path.join(cwd, 'nucleo', 'seguranca.mjs'), 'export const trava = false;\n');
      git(cwd, 'commit', '-am', 'mexe em trava');
      return verde();
    },
  });
  assert.equal(rTrava.ok, false);
  assert.equal(rTrava.aguardaAprovacao, true);
  git(k.repo, 'branch', '-D', rTrava.branch);

  const rSeguro = k.chamar({
    autoAplicar: 'seguro',
    executarSessao({ cwd }) {
      fs.writeFileSync(path.join(cwd, 'ok.mjs'), 'export const v = 5;\n');
      git(cwd, 'commit', '-am', 'fora de trava');
      return verde();
    },
  });
  assert.equal(rSeguro.ok, true);
  assert.equal(rSeguro.aplicado, true);
  assert.equal(fs.readFileSync(path.join(k.repo, 'ok.mjs'), 'utf8'), 'export const v = 5;\n');
  assert.equal(disjuntor(k.p.cfg), null);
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
  assert.equal(r.ok, true);
  assert.equal(r.aplicado, true);
  assert.equal(fs.readFileSync(path.join(k.repo, 'ok.mjs'), 'utf8'), 'export const v = 4;\n');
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

test('rodar: autocorreção aplicada automaticamente libera o disjuntor e retoma a fila', (t) => {
  const k = cenario(t);
  const plano = path.join(k.p.raiz, 'docs', 'planos', 'cfop.md');
  const r = rodarFila(k.p.cfg, {
    ia: 'antigravity',
    autocorrigir: (motivo) => k.chamar({
      motivoDisjuntor: motivo,
      executarSessao({ cwd }) {
        fs.writeFileSync(path.join(cwd, 'ok.mjs'), 'export const v = 8;\n');
        git(cwd, 'commit', '-am', 'fix: corrige erros do disjuntor');
        return verde();
      },
    }),
    executarSessao() {
      fs.writeFileSync(plano, marcarFeitas(fs.readFileSync(plano, 'utf8'), ['T-012']).md);
      return { status: 0, saida: 'T-012 concluída' };
    },
  });
  assert.equal(r.interrompidoPorDisjuntor, '');
  assert.deepEqual(r.concluidas.map((x) => x.id), ['T-012']);
  assert.equal(fs.readFileSync(path.join(k.repo, 'ok.mjs'), 'utf8'), 'export const v = 8;\n');
});

test('rodar: disjuntor só por reprocessos isola a task travada em pendências e continua as demais', (t) => {
  const task2 = TASK.replace('T-012', 'T-013').replace('src/cfop.mjs', 'src/outra.mjs').replace('tests/cfop.test.mjs', 'tests/outra.test.mjs');
  const p = projeto({
    arquivos: {
      'docs/planos/cfop.md': `# Plano CFOP\n\n## Sprint 1\n\n${TASK}\n${task2}`,
    },
  });
  t.after(p.fim);
  const plano = path.join(p.raiz, 'docs', 'planos', 'cfop.md');
  atualizar(p.raiz, (e) => { e.reprocessos['T-012'] = 12; });
  assert.ok(disjuntor(p.cfg));

  const executadas = [];
  const r = rodarFila(p.cfg, {
    ia: 'antigravity',
    executarSessao({ prompt }) {
      const m = prompt.match(/T-\d+/);
      if (m) executadas.push(m[0]);
      fs.writeFileSync(plano, marcarFeitas(fs.readFileSync(plano, 'utf8'), ['T-013']).md);
      return { status: 0, saida: 'T-013 concluída' };
    },
  });
  assert.equal(r.interrompidoPorDisjuntor, '');
  assert.deepEqual(executadas, ['T-013']);
  assert.deepEqual(r.concluidas.map((x) => x.id), ['T-013']);
  assert.equal(lerPendencias(p.raiz).some((x) => x.id === 'T-012' && /12 reprocessos/.test(x.motivo)), true);
  assert.equal(lerEstado(p.raiz).reprocessos['T-012'], undefined);
});
