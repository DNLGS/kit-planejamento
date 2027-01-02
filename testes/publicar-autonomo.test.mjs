import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { lerConfig } from '../nucleo/config.mjs';
import { decidir } from '../nucleo/escopo.mjs';
import { atualizar } from '../nucleo/estado.mjs';
import { publicar } from '../nucleo/publicar.mjs';
import { projeto } from './apoio.mjs';

const usar = (t, op) => { const p = projeto(op); t.after(p.fim); return p; };

// Remoto bare em disco; o gh é de mentira, sem CI, e o merge dele acontece no remoto.
function comRemoto(t, config = {}) {
  const p = usar(t, { git: true, config: { comandos: { test: '', build: '' }, ...config } });
  const pasta = fs.mkdtempSync(path.join(process.env.TEMP, 'remoto-'));
  const remoto = path.join(pasta, 'r.git');
  const outro = path.join(pasta, 'outro');
  const em = (dir) => (...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).trim();
  const identificar = (f) => { f('config', 'user.name', 't'); f('config', 'user.email', 't@t'); f('config', 'core.autocrlf', 'false'); };
  const g = em(p.raiz);
  identificar(g);
  g('clone', '-q', '--bare', p.raiz, remoto);
  g('remote', 'add', 'origin', remoto);
  g('clone', '-q', remoto, outro);
  const o = em(outro);
  identificar(o);
  const prs = [];
  const chamadas = [];
  const gh = (_dir, a) => {
    chamadas.push(a.join(' '));
    const val = (n) => a[a.indexOf(n) + 1];
    const pr = prs.find((x) => String(x.number) === a[2]);
    if (a[0] === 'repo') return JSON.stringify({ defaultBranchRef: { name: 'main' } });
    if (a[1] === 'list') return JSON.stringify(prs.filter((x) => x.state === 'OPEN' && x.head === val('--head')));
    if (a[1] === 'create') {
      const n = prs.length + 1;
      prs.push({ number: n, url: `https://github.com/x/y/pull/${n}`, head: val('--head'), base: val('--base'), state: 'OPEN' });
      return prs.at(-1).url;
    }
    if (a[1] === 'checks') throw new Error("no checks reported on the 'x' branch");
    if (a[1] === 'merge') {
      o('fetch', '-q', 'origin');
      o('checkout', '-q', '-B', pr.base, `origin/${pr.base}`);
      o('merge', '-q', '--no-ff', '-m', `PR ${pr.number}`, `origin/${pr.head}`);
      o('push', '-q', 'origin', pr.base);
      pr.state = 'MERGED';
      return '';
    }
    return JSON.stringify({ state: pr.state });
  };
  const glab = (_dir, a) => { chamadas.push(`glab ${a.join(' ')}`); throw new Error('glab não deveria ser chamado'); };
  const commit = (arq, texto) => {
    const alvo = path.join(p.raiz, arq);
    fs.mkdirSync(path.dirname(alvo), { recursive: true });
    fs.writeFileSync(alvo, texto);
    g('add', '-f', arq);
    g('commit', '-qm', `muda ${arq}`);
  };
  // Commit de outra pessoa, feito no segundo clone; só chega ao remoto com o push.
  const commitDeFora = (arq, texto, { enviar = true } = {}) => {
    const alvo = path.join(outro, arq);
    fs.mkdirSync(path.dirname(alvo), { recursive: true });
    fs.writeFileSync(alvo, texto);
    o('add', '-f', arq);
    o('commit', '-qm', `muda ${arq}`);
    if (enviar) o('push', '-q', 'origin', 'HEAD:refs/heads/main');
    return o('rev-parse', 'HEAD');
  };
  return {
    ...p, g, o, outro, prs, chamadas, commit, commitDeFora,
    verde: () => atualizar(p.raiz, (e) => { e.testes = { status: 'PASSOU', inicio: Date.now() + 1, raiz: p.raiz }; }),
    cabeca: () => g('rev-parse', 'HEAD'),
    noRemoto: () => g('ls-remote', '--heads', 'origin').split('\n').map((l) => l.split('\t')),
    ir: (extra = {}) => publicar({ ...lerConfig(p.raiz), ...extra }, { gh, glab, pausa: 0 }),
  };
}

const mainRemota = (r) => r.noRemoto().find(([, ref]) => ref === 'refs/heads/main')[0];

const direto = (config = {}) => ({ publicacao: { modo: 'direto' }, ...config });

function conferirMerge(r) {
  assert.match(r.ir(), /PR com merge em main/);
  assert.equal(r.prs[0].state, 'MERGED');
  assert.equal(r.cabeca(), mainRemota(r));
  assert.ok(!r.chamadas.some((c) => /--admin|--force/.test(c)));
}

test('publicar pr: sem CI e mergeSemCi omitido faz merge e atualiza o checkout', (t) => {
  const r = comRemoto(t, { publicacao: { modo: 'pr' } });
  r.commit('src/a.mjs', '1');
  conferirMerge(r);
});

test('publicar pr: sem CI e mergeSemCi true faz merge e atualiza o checkout', (t) => {
  const r = comRemoto(t, { mergeSemCi: true, publicacao: { modo: 'pr' } });
  r.commit('src/a.mjs', '1');
  conferirMerge(r);
});

test('publicar pr: só mergeSemCi false explícito mantém o PR aberto; indefinido faz merge', (t) => {
  const r = comRemoto(t, { mergeSemCi: false, publicacao: { modo: 'pr' } });
  const antes = mainRemota(r);
  r.commit('src/a.mjs', '1');
  assert.match(r.ir(), /PR aberto, sem merge/);
  assert.equal(r.prs[0].state, 'OPEN');
  assert.equal(mainRemota(r), antes);
  assert.ok(!r.chamadas.some((c) => c.startsWith('pr merge')));
  assert.match(r.ir({ mergeSemCi: undefined }), /PR com merge em main/);
});

test('publicar direto: suíte verde faz push na base sem gh nem glab e atualiza o checkout', (t) => {
  const r = comRemoto(t, direto({ comandos: { test: 'npm test', build: '' } }));
  const antes = mainRemota(r);
  r.commit('src/a.mjs', '1');
  const ponta = r.cabeca();
  atualizar(r.raiz, (e) => { e.testes = { status: 'PASSOU', inicio: Date.now() + 1, raiz: r.raiz }; });
  assert.equal(typeof r.ir(), 'string');
  assert.deepEqual(r.chamadas, []);
  assert.notEqual(ponta, antes);
  assert.deepEqual(r.noRemoto(), [[ponta, 'refs/heads/main']]);
  assert.equal(r.cabeca(), ponta);
  assert.equal(r.g('rev-parse', 'origin/main'), ponta);
  assert.equal(r.g('symbolic-ref', '--short', 'HEAD'), 'main');
});

test('publicar direto: sem suíte verde lança erro e não faz push', (t) => {
  const r = comRemoto(t, direto({ comandos: { test: 'npm test', build: '' } }));
  const antes = r.noRemoto();
  r.commit('src/a.mjs', '1');
  assert.throws(() => r.ir(), /suíte não está verde/);
  assert.deepEqual(r.noRemoto(), antes);
  assert.deepEqual(r.chamadas, []);
});

test('publicar direto: arquivo de segredo no histórico lança erro e não faz push', (t) => {
  const r = comRemoto(t, direto());
  const antes = r.noRemoto();
  r.commit('certs/loja.pfx', 'x');
  r.g('rm', '-q', 'certs/loja.pfx');
  r.g('commit', '-qm', 'tira');
  assert.throws(() => r.ir(), /loja\.pfx/);
  assert.deepEqual(r.noRemoto(), antes);
  assert.deepEqual(r.chamadas, []);
});

test('publicar direto: token escrito num commit lança erro sem mostrar o valor e não faz push', (t) => {
  const r = comRemoto(t, direto());
  const antes = r.noRemoto();
  // Montado aqui para o próprio repositório não parecer ter segredo.
  const token = `gh${'p_'}${'q7Rk2Zp9Lw4Xc8Vb3Nm6Tj5Hy1Gd0Fs'}Ua8Ke`;
  r.commit('src/api.mjs', `export const t = '${token}';\n`);
  r.commit('src/api.mjs', 'export const t = process.env.TOKEN;\n');
  assert.throws(() => r.ir(), (e) => /src\/api\.mjs/.test(e.message) && !e.message.includes(token));
  assert.deepEqual(r.noRemoto(), antes);
  assert.deepEqual(r.chamadas, []);
});

test('publicar direto: base remota adiantada entra no checkout e exige suíte verde nova antes do push', (t) => {
  const r = comRemoto(t, direto({ comandos: { test: 'npm test', build: '' } }));
  r.commit('src/a.mjs', '1');
  r.verde();
  const deFora = r.commitDeFora('src/b.mjs', '1');
  assert.throws(() => r.ir(), /houve edição depois da última suíte/);
  assert.equal(mainRemota(r), deFora);
  assert.ok(fs.existsSync(path.join(r.raiz, 'src/b.mjs')));
  r.verde();
  r.ir();
  assert.equal(mainRemota(r), r.cabeca());
  assert.equal(r.g('merge-base', deFora, 'HEAD'), deFora);
  assert.deepEqual(r.chamadas, []);
});

test('publicar direto: conflito com a base lança erro, sem mexer no checkout nem no remoto', (t) => {
  const r = comRemoto(t, direto());
  r.commit('src/a.mjs', 'meu');
  const antes = r.cabeca();
  const deFora = r.commitDeFora('src/a.mjs', 'deles');
  assert.throws(() => r.ir(), /não junta sozinha/);
  assert.equal(r.cabeca(), antes);
  assert.equal(fs.readFileSync(path.join(r.raiz, 'src/a.mjs'), 'utf8'), 'meu');
  assert.equal(mainRemota(r), deFora);
  assert.deepEqual(r.chamadas, []);
});

test('publicar direto: merge em andamento lança erro, mantém o merge e o remoto', (t) => {
  const r = comRemoto(t, direto());
  r.commit('src/a.mjs', 'meu');
  const deFora = r.commitDeFora('src/a.mjs', 'deles');
  r.g('fetch', '-q', 'origin');
  assert.throws(() => r.g('merge', 'origin/main'));
  assert.throws(() => r.ir(), /merge em andamento/);
  assert.equal(r.g('rev-parse', 'MERGE_HEAD'), deFora);
  assert.equal(mainRemota(r), deFora);
  assert.deepEqual(r.chamadas, []);
});

test('publicar direto: HEAD detached usa a base de origin/HEAD', (t) => {
  const r = comRemoto(t, direto());
  const antes = mainRemota(r);
  r.g('push', '-q', 'origin', 'main:refs/heads/trunk');
  r.g('fetch', '-q', 'origin');
  r.g('remote', 'set-head', 'origin', 'trunk');
  r.g('checkout', '-q', '--detach');
  r.commit('src/a.mjs', '1');
  r.ir();
  assert.deepEqual(r.noRemoto(), [[antes, 'refs/heads/main'], [r.cabeca(), 'refs/heads/trunk']]);
  assert.deepEqual(r.chamadas, []);
});

test('publicar direto: HEAD detached sem origin/HEAD usa main', (t) => {
  const r = comRemoto(t, direto());
  // Git novo cria origin/HEAD sozinho no fetch.
  r.g('config', 'remote.origin.followRemoteHEAD', 'never');
  assert.throws(() => r.g('symbolic-ref', '-q', 'refs/remotes/origin/HEAD'));
  r.g('checkout', '-q', '--detach');
  r.commit('src/a.mjs', '1');
  r.ir();
  assert.deepEqual(r.noRemoto(), [[r.cabeca(), 'refs/heads/main']]);
  assert.deepEqual(r.chamadas, []);
});

test('publicar direto: só documentos dispensa a suíte e faz push', (t) => {
  const r = comRemoto(t, direto({ comandos: { test: 'npm test', build: 'npm run build' } }));
  r.commit('docs/SPEC.md', '# Spec\n');
  r.ir();
  assert.deepEqual(r.noRemoto(), [[r.cabeca(), 'refs/heads/main']]);
  assert.deepEqual(r.chamadas, []);
});

test('publicar direto: só documentos com token no commit lança erro e não faz push', (t) => {
  const r = comRemoto(t, direto({ comandos: { test: 'npm test', build: '' } }));
  const antes = r.noRemoto();
  const token = `gh${'p_'}${'q7Rk2Zp9Lw4Xc8Vb3Nm6Tj5Hy1Gd0Fs'}Ua8Ke`;
  r.commit('docs/SPEC.md', `token: ${token}\n`);
  assert.throws(() => r.ir(), (e) => /docs\/SPEC\.md/.test(e.message) && !e.message.includes(token));
  assert.deepEqual(r.noRemoto(), antes);
  assert.deepEqual(r.chamadas, []);
});

test('publicar direto: remoto que diverge antes do push não é sobrescrito', (t) => {
  const r = comRemoto(t, direto());
  r.commit('src/a.mjs', '1');
  r.commitDeFora('src/b.mjs', '1');
  const ultimo = r.commitDeFora('src/c.mjs', '1', { enviar: false });
  // O hook envia o segundo commit de fora logo depois do merge: só um push forçado passaria por cima dele.
  const hooks = path.join(r.raiz, '.git', 'hooks');
  fs.mkdirSync(hooks, { recursive: true });
  fs.writeFileSync(path.join(hooks, 'post-merge'), `#!/bin/sh\nunset $(git rev-parse --local-env-vars)\ngit -C '${r.outro.replace(/\\/g, '/')}' push -q origin HEAD:refs/heads/main\n`, { mode: 0o755 });
  r.g('config', 'core.hooksPath', hooks.replace(/\\/g, '/'));
  assert.throws(() => r.ir(), /push/);
  assert.equal(mainRemota(r), ultimo);
  assert.deepEqual(r.chamadas, []);
});

for (const modo of ['direto', 'pr']) {
  test(`publicar ${modo}: token escrito só na resolução de um merge lança erro e não faz push`, (t) => {
    const r = comRemoto(t, { publicacao: { modo } });
    const antes = r.noRemoto();
    const token = `gh${'p_'}${'q7Rk2Zp9Lw4Xc8Vb3Nm6Tj5Hy1Gd0Fs'}Ua8Ke`;
    r.g('checkout', '-q', '-b', 'lado');
    r.commit('src/api.mjs', 'export const t = 1;\n');
    r.g('checkout', '-q', 'main');
    r.commit('src/api.mjs', 'export const t = 2;\n');
    assert.throws(() => r.g('merge', 'lado'));
    r.commit('src/api.mjs', `export const t = '${token}';\n`);
    assert.equal(r.g('rev-list', '--count', '--merges', 'HEAD'), '1');
    assert.throws(() => r.ir(), (e) => /src\/api\.mjs/.test(e.message) && !e.message.includes(token));
    assert.deepEqual(r.noRemoto(), antes);
    assert.deepEqual(r.prs, []);
  });
}

for (const modo of ['direto', 'pr']) {
  test(`publicar ${modo}: arquivo .pfx acrescentado só no commit de merge lança erro e não faz push`, (t) => {
    const r = comRemoto(t, { publicacao: { modo } });
    const antes = r.noRemoto();
    r.g('checkout', '-q', '-b', 'lado');
    r.commit('src/a.mjs', '1');
    r.g('checkout', '-q', 'main');
    r.commit('src/b.mjs', '1');
    r.g('merge', '-q', '--no-ff', '--no-commit', 'lado');
    r.commit('certs/loja.pfx', 'x');
    assert.equal(r.g('rev-list', '--count', '--merges', 'HEAD'), '1');
    assert.throws(() => r.ir(), /loja\.pfx/);
    assert.deepEqual(r.noRemoto(), antes);
    assert.deepEqual(r.prs, []);
  });
}

test('publicar direto: branch que não existe no origin lança erro claro e não faz push', (t) => {
  const r = comRemoto(t, direto());
  const antes = r.noRemoto();
  r.g('checkout', '-q', '-b', 'recurso-x');
  r.commit('src/a.mjs', '1');
  assert.throws(() => r.ir(), (e) => {
    assert.match(e.message, /recurso-x/);
    assert.match(e.message, /origin/);
    // Erro cru do git ("git fetch: fatal: ...") não explica o que fazer.
    assert.doesNotMatch(e.message, /^git /);
    return true;
  });
  assert.deepEqual(r.noRemoto(), antes);
  assert.deepEqual(r.chamadas, []);
});

const WORKFLOW = '.github/workflows/x.yml';
const semMerge = (r) => assert.deepEqual(r.chamadas.filter((c) => /^(pr|mr) merge/.test(c)), []);

test('publicar pr: workflow de pull_request sem nenhum check lança erro e não faz merge', (t) => {
  const r = comRemoto(t, { publicacao: { modo: 'pr' } });
  const antes = mainRemota(r);
  r.commit(WORKFLOW, 'on:\n  pull_request:\njobs: {}\n');
  assert.throws(() => r.ir(), /PR aberto, sem merge/);
  semMerge(r);
  assert.equal(mainRemota(r), antes);
});

test('publicar pr: workflow só de push segue como sem CI e faz merge', (t) => {
  const r = comRemoto(t, { publicacao: { modo: 'pr' } });
  r.commit(WORKFLOW, 'on:\n  push:\njobs: {}\n');
  conferirMerge(r);
});

for (const evento of ['pull_request', 'push']) {
  test(`publicar pr: workflow de ${evento} sem check e mergeSemCi false nunca faz merge`, (t) => {
    const r = comRemoto(t, { mergeSemCi: false, publicacao: { modo: 'pr' } });
    const antes = mainRemota(r);
    r.commit(WORKFLOW, `on:\n  ${evento}:\njobs: {}\n`);
    // Erro ou aviso, os dois servem: o que não pode é o merge.
    let saida;
    try { saida = r.ir(); } catch (e) { saida = e.message; }
    assert.match(saida, /PR aberto, sem merge/);
    semMerge(r);
    assert.equal(mainRemota(r), antes);
  });
}

test('publicar direto: projeto em subpasta com documento e código fora dela exige suíte verde e não faz push', (t) => {
  const r = comRemoto(t, direto({ comandos: { test: 'npm test', build: '' } }));
  const app = { raiz: path.join(r.raiz, 'app') };
  // Controle: só o documento da subpasta dispensa a suíte.
  r.commit('app/docs/a.md', '# A\n');
  r.ir(app);
  const antes = r.noRemoto();
  assert.equal(mainRemota(r), r.cabeca());
  r.commit('app/docs/x.md', '# X\n');
  r.commit('src/fora.mjs', '1');
  assert.throws(() => r.ir(app), /suíte não está verde/);
  assert.deepEqual(r.noRemoto(), antes);
});

test('publicar direto: código renomeado para dentro de docs exige suíte verde e não faz push', (t) => {
  const r = comRemoto(t, direto({ comandos: { test: 'npm test', build: '' } }));
  r.commit('src/a.mjs', 'export const a = 1;\n');
  r.commit('docs/b.md', '# B\n');
  r.g('push', '-q', 'origin', 'main');
  const antes = r.noRemoto();
  // Destino .md: pelo nome novo seria documento; só o nome antigo mostra que saiu código.
  r.g('mv', 'src/a.mjs', 'docs/a.md');
  r.g('commit', '-qm', 'move');
  assert.throws(() => r.ir(), /suíte não está verde/);
  assert.deepEqual(r.noRemoto(), antes);
});

// CI já na base do remoto, para o PR/MR levar só o que o teste muda depois.
const CI_GITHUB = [WORKFLOW, 'on:\n  pull_request:\njobs: {}\n'];
const CI_GITLAB = ['.gitlab-ci.yml', 'test:\n  script: npm test\n'];
function comCiNaBase(r, [arq, texto]) {
  r.commit(arq, texto);
  r.g('push', '-q', 'origin', 'main');
  return mainRemota(r);
}

test('publicar pr: projeto em subpasta com workflow na raiz do git e nenhum check lança erro e não faz merge', (t) => {
  const r = comRemoto(t, { publicacao: { modo: 'pr' } });
  const antes = comCiNaBase(r, CI_GITHUB);
  r.commit('app/src/a.mjs', '1');
  assert.throws(() => r.ir({ raiz: path.join(r.raiz, 'app') }), /PR aberto, sem merge/);
  semMerge(r);
  assert.equal(mainRemota(r), antes);
});

test('publicar gitlab: projeto em subpasta com .gitlab-ci.yml na raiz do git e nenhum pipeline lança erro e não faz merge', (t) => {
  const r = comGitlab(t);
  const antes = comCiNaBase(r, CI_GITLAB);
  r.commit('app/src/a.mjs', '1');
  assert.throws(() => r.ir({ raiz: path.join(r.raiz, 'app') }), /MR aberto, sem merge/);
  semMerge(r);
  assert.equal(mainRemota(r), antes);
});

test('publicar pr: só documentos com workflow de pull_request e nenhum check faz merge', (t) => {
  const r = comRemoto(t, { publicacao: { modo: 'pr' } });
  comCiNaBase(r, CI_GITHUB);
  r.commit('docs/SPEC.md', '# Spec\n');
  conferirMerge(r);
});

test('publicar gitlab: só documentos com .gitlab-ci.yml e nenhum pipeline faz merge', (t) => {
  const r = comGitlab(t);
  comCiNaBase(r, CI_GITLAB);
  r.commit('docs/SPEC.md', '# Spec\n');
  assert.match(r.ir(), /MR com merge em main/);
  assert.equal(r.mrs[0].state, 'merged');
  assert.equal(r.cabeca(), mainRemota(r));
});

test('publicar gitlab: .gitlab-ci.yml e nenhum pipeline lança erro e não faz merge', (t) => {
  const r = comGitlab(t);
  const antes = comCiNaBase(r, CI_GITLAB);
  r.commit('src/a.mjs', '1');
  assert.throws(() => r.ir(), /MR aberto, sem merge/);
  semMerge(r);
  assert.equal(r.mrs[0].state, 'opened');
  assert.equal(mainRemota(r), antes);
});

test('publicar gitlab: mr merge recebe --sha com o commit empurrado', (t) => {
  const r = comGitlab(t);
  r.commit('src/a.mjs', '1');
  const ponta = r.cabeca();
  r.ir();
  const merge = r.chamadas.find((c) => c.startsWith('mr merge')).split(' ');
  assert.equal(merge[merge.indexOf('--sha') + 1], ponta);
});

// Saída do "glab ci status --compact": um job por linha e o estado do pipeline no fim.
const statusGlab = (jobs, pipeline) => [
  ...jobs.map((s, i) => `(${s}) • 00m 10s\ttest\t\tjob-${i + 1}`),
  '',
  'https://gitlab.com/x/y/-/pipelines/1',
  `Pipeline state: ${pipeline}`,
].join('\n');

for (const [jobs, pipeline, erro] of [
  [['waiting_for_resource'], 'waiting_for_resource', /CI\b.*(ainda|não terminou)/i],
  [['preparing'], 'preparing', /CI\b.*(ainda|não terminou)/i],
  [['scheduled'], 'scheduled', /CI\b.*(ainda|não terminou)/i],
  [['manual'], 'manual', /CI\b.*(ainda|não terminou)/i],
  [['success', 'running'], 'running', /CI\b.*(ainda|não terminou)/i],
  [['success', 'failed'], 'failed', /CI não passou/i],
]) {
  test(`publicar gitlab: job ${jobs.join(' junto de ')} lança erro e não faz merge`, (t) => {
    const r = comGitlab(t, {}, () => statusGlab(jobs, pipeline));
    const antes = mainRemota(r);
    r.commit('src/a.mjs', '1');
    assert.throws(() => r.ir(), erro);
    semMerge(r);
    assert.equal(r.mrs[0].state, 'opened');
    assert.equal(mainRemota(r), antes);
  });
}

test('publicar gitlab: só job success faz merge', (t) => {
  const r = comGitlab(t, {}, () => statusGlab(['success', 'success'], 'success'));
  r.commit('src/a.mjs', '1');
  assert.match(r.ir(), /MR com merge em main/);
  assert.equal(r.mrs[0].state, 'merged');
});

const semPipeline = () => { throw new Error('glab ci: no pipeline found'); };

// O glab é de mentira, sem CI por padrão, e o merge dele acontece no remoto.
function comGitlab(t, config = {}, ci = semPipeline) {
  const r = comRemoto(t, { publicacao: { provedor: 'gitlab' }, ...config });
  const mrs = [];
  const glab = (_dir, a) => {
    r.chamadas.push(a.join(' '));
    const val = (n) => a[a.indexOf(n) + 1];
    if (a[0] === 'repo') return JSON.stringify({ default_branch: 'main' });
    if (a[0] === 'ci') return ci();
    if (a[1] === 'list') return JSON.stringify(mrs.filter((m) => m.state === 'opened' && m.source === val('--source-branch')));
    if (a[1] === 'create') {
      const iid = mrs.length + 1;
      mrs.push({ iid, web_url: `https://gitlab.com/x/y/-/merge_requests/${iid}`, source: val('--source-branch'), target: val('--target-branch'), state: 'opened' });
      return mrs.at(-1).web_url;
    }
    if (a[1] === 'merge') {
      const mr = mrs.find((m) => String(m.iid) === a[2]);
      r.o('fetch', '-q', 'origin');
      r.o('checkout', '-q', '-B', mr.target, `origin/${mr.target}`);
      r.o('merge', '-q', '--no-ff', '-m', `MR ${mr.iid}`, `origin/${mr.source}`);
      r.o('push', '-q', 'origin', mr.target);
      mr.state = 'merged';
    }
    return '';
  };
  const gh = () => assert.fail('não deveria chamar o gh');
  return { ...r, mrs, ir: (extra = {}) => publicar({ ...lerConfig(r.raiz), ...extra }, { gh, glab, pausa: 0 }) };
}

test('publicar gitlab: sem CI e mergeSemCi omitido faz merge e atualiza o checkout', (t) => {
  const r = comGitlab(t);
  r.commit('src/a.mjs', '1');
  assert.match(r.ir(), /MR com merge em main/);
  assert.equal(r.mrs[0].state, 'merged');
  assert.equal(r.cabeca(), mainRemota(r));
});

test('publicar gitlab: só mergeSemCi false explícito mantém o MR aberto; indefinido faz merge', (t) => {
  const r = comGitlab(t, { mergeSemCi: false });
  const antes = mainRemota(r);
  r.commit('src/a.mjs', '1');
  assert.match(r.ir(), /MR aberto, sem merge/);
  assert.equal(r.mrs[0].state, 'opened');
  assert.equal(mainRemota(r), antes);
  assert.ok(!r.chamadas.some((c) => c.startsWith('mr merge')));
  assert.match(r.ir({ mergeSemCi: undefined }), /MR com merge em main/);
});

const shell = (p, comando, agente = 'programador') => decidir({
  cfg: p.cfg,
  agente,
  acao: 'shell',
  comando,
  task: { id: 'T-012', campos: { PRONTO: '' }, escrita: [], leitura: [{ caminho: 'src/cte.mjs', faixa: null }] },
});

for (const comando of [
  'Select-String -Path src/cte.mjs -Pattern "emitir" | Select-Object LineNumber, Line',
  'Select-String -Path src/cte.mjs -Pattern "emitir" | Select-Object -Property LineNumber, Line',
  'git grep -n "foo" | Select-String -Pattern "bar"',
  'git grep -n "foo" | Select-String -Pattern "bar" | Select-Object -First 5',
  'git grep "foo" | Select-String -Pattern "bar" -Context 2,3',
  'git grep "foo" | Select-String -SimpleMatch "bar"',
  'git grep "foo" | Select-String -CaseSensitive:$false "bar"',
]) {
  test(`decidir: libera ${comando}`, (t) => {
    assert.equal(shell(usar(t), comando), null);
  });
}

// O controle liberado prova que o bloqueio vem do trecho perigoso, não do pipe em si.
for (const comando of [
  'git grep "foo" | Select-String "bar"; rm -rf .',
  'git grep "foo" | Select-String "$(whoami)"',
  'git grep "foo" | Select-String -Path .env "x"',
  'git grep "foo" | Select-String -LiteralPath src/cte.mjs "x"',
  'git grep "foo" | Select-String { whoami }',
  'git grep "foo" | Select-String $(whoami)',
  'git grep "foo" | Select-String "a`nb"',
  'git grep "foo" | Select-String -Pa src/cte.mjs "x"',
  'git grep "foo" | Select-String -Path:src/cte.mjs "x"',
  'git grep "foo" | Select-String "x" src/cte.mjs',
  'git grep "foo" | Select-String “bar”',
  'git grep "foo" | Select-String ‘bar’',
  'git grep "foo" | Select-String @splat',
  'git grep "foo" | Select-String "bar"\nwhoami',
]) {
  test(`decidir: bloqueia ${comando.replace('\n', '\\n')}`, (t) => {
    const p = usar(t);
    assert.equal(shell(p, 'git grep "foo" | Select-String "bar"'), null);
    assert.ok(shell(p, comando));
  });
}

for (const [comando, controle] of [
  ['git grep foo | Select-Object -First 5\nwhoami', 'git grep foo | Select-Object -First 5'],
  ["git grep \\' | node \\'", 'git grep foo'],
]) {
  test(`decidir: bloqueia ${comando.replace('\n', '\\n')} e libera ${controle}`, (t) => {
    const p = usar(t);
    assert.equal(shell(p, controle), null);
    assert.ok(shell(p, comando));
  });
}

// src/cte.mjs está no LER da task: com arquivo de fora, o bloqueio viria do escopo e não do pipe ou da flag.
for (const agente of ['programador', 'revisor']) {
  for (const [comando, controle] of [
    ["grep foo\\' src/cte.mjs | node src/cte.mjs foo\\'", 'grep foo src/cte.mjs'],
    ["rg foo\\' src/cte.mjs | node src/cte.mjs foo\\'", 'rg foo src/cte.mjs'],
    ['git grep -Onode foo', 'git grep -n foo'],
    ['git grep -nOnode foo', 'git grep -no foo'],
    ['git grep "-Onode" foo', 'git grep -no foo'],
    ['git grep --open=node foo', 'git grep -n foo'],
    ['git grep --op=node foo', 'git grep -n foo'],
  ]) {
    test(`decidir: bloqueia ao ${agente} ${comando} e libera ${controle}`, (t) => {
      const p = usar(t);
      assert.equal(shell(p, controle, agente), null);
      assert.ok(shell(p, comando, agente));
    });
  }

  test(`decidir: libera ao ${agente} git grep -o foo`, (t) => {
    assert.equal(shell(usar(t), 'git grep -o foo', agente), null);
  });
}

test('decidir: pipe Select-String liberado ao programador é bloqueado ao planejador', (t) => {
  const p = usar(t);
  const comando = 'git grep "foo" | Select-String "bar"';
  assert.equal(shell(p, comando), null);
  assert.ok(shell(p, comando, 'planejador'));
});

test('planejador.md: documenta o critério objetivo de cada RISCO', () => {
  const texto = fs.readFileSync(new URL('../textos/agentes/planejador.md', import.meta.url), 'utf8');
  // assert.ok com mensagem: assert.match despejaria o arquivo inteiro na falha.
  assert.ok(/baixo\W{1,5}(é o |como )?(por )?padrão/i.test(texto), 'falta: baixo por padrão');
  assert.ok(/dados\W[^\n]*(apenas|só|somente)[^\n]*migração[^\n]*(perda|corrupção)/i.test(texto), 'falta: dados apenas para persistência crítica, migração ou perda');
  assert.ok(/fiscal\W+dinheiro\W+(ou |e )?\W*seguranca\W[^\n]*(apenas|só|somente)[^\n]*(cálculo|financeir)[^\n]*(autenticação|permissão|travas)/i.test(texto), 'falta: fiscal/dinheiro/seguranca apenas para cálculo ou autenticação/permissão/travas');
});

const comSha = (sha) => statusGlab(['success'], 'success').replace('Pipeline state:', 'SHA: ' + sha + '\nPipeline state:');

test('publicar gitlab: pipeline aprovado de um commit anterior não libera o merge', (t) => {
  let antigo = '';
  const r = comGitlab(t, {}, () => comSha(antigo));
  r.commit('src/a.mjs', '1');
  antigo = r.cabeca();
  r.commit('src/a.mjs', '2');
  assert.throws(() => r.ir(), /pipeline do último commit não apareceu/);
  semMerge(r);
});

test('publicar gitlab: espera o pipeline do commit novo nascer e aí faz o merge', (t) => {
  let antigo = '';
  let vez = 0;
  const r = comGitlab(t, {}, () => comSha(vez++ ? r.cabeca() : antigo));
  r.commit('src/a.mjs', '1');
  antigo = r.cabeca();
  r.commit('src/a.mjs', '2');
  assert.match(r.ir(), /MR com merge em main/);
  assert.ok(vez > 1);
});

test('publicar gitlab: SHA desconhecido (merge testado pelo GitLab) continua valendo', (t) => {
  const r = comGitlab(t, {}, () => comSha('a'.repeat(40)));
  r.commit('src/a.mjs', '1');
  assert.match(r.ir(), /MR com merge em main/);
});
