import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { lerConfig } from '../nucleo/config.mjs';
import { atualizar } from '../nucleo/estado.mjs';
import { publicar } from '../nucleo/publicar.mjs';
import { projeto } from './apoio.mjs';

const usar = (t, op) => { const p = projeto(op); t.after(p.fim); return p; };

// Remoto de verdade em disco; só o gh é de mentira, e o merge dele acontece no remoto.
function comRemoto(t, { config = {}, checks = () => '' } = {}) {
  const p = usar(t, { git: true, config: { comandos: { test: '', build: '' }, ...config } });
  const pasta = fs.mkdtempSync(path.join(process.env.TEMP, 'remoto-'));
  const remoto = path.join(pasta, 'r.git');
  const outro = path.join(pasta, 'outro');
  const em = (dir) => (...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).trim();
  const g = em(p.raiz);
  const identificar = (f) => { f('config', 'user.name', 't'); f('config', 'user.email', 't@t'); f('config', 'core.autocrlf', 'false'); };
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
    if (a[1] === 'list') return JSON.stringify(prs.filter((x) => x.state === 'OPEN' && x.head === val('--head') && x.base === val('--base')));
    if (a[1] === 'create') {
      const n = prs.length + 1;
      prs.push({ number: n, url: `https://github.com/x/y/pull/${n}`, head: val('--head'), base: val('--base'), title: val('--title'), state: 'OPEN' });
      return prs.at(-1).url;
    }
    if (a[1] === 'checks') return checks();
    if (a[1] === 'merge') {
      o('fetch', '-q', 'origin');
      o('checkout', '-q', '-B', pr.base, `origin/${pr.base}`);
      assert.equal(o('rev-parse', `origin/${pr.head}`), val('--match-head-commit'));
      o('merge', '-q', '--no-ff', '-m', `PR ${pr.number}`, `origin/${pr.head}`);
      o('push', '-q', 'origin', pr.base);
      pr.state = 'MERGED';
      return '';
    }
    return JSON.stringify({ state: pr.state });
  };
  const commit = (f, arq, texto) => {
    const alvo = path.join(f === g ? p.raiz : outro, arq);
    fs.mkdirSync(path.dirname(alvo), { recursive: true });
    fs.writeFileSync(alvo, texto);
    f('add', '-f', arq);
    f('commit', '-qm', `muda ${arq}`);
  };
  return { ...p, g, o, prs, chamadas, commit, gh, ir: (op) => publicar(lerConfig(p.raiz), { gh, pausa: 0, ...op }) };
}
const noRemoto = (r) => r.g('ls-remote', '--heads', 'origin').split('\n').length;

test('publicar: sem remoto, sem gh ou desligado fica no commit local, sem erro', (t) => {
  const p = usar(t, { git: true });
  assert.match(publicar(p.cfg, { gh: () => assert.fail('não deveria chamar o gh') }), /Sem repositório remoto/);
  const r = comRemoto(t);
  r.commit(r.g, 'src/a.mjs', '1');
  assert.match(r.ir({ gh: () => { throw new Error('gh repo: não instalado'); } }), /não publicado, ficou no commit local.*não instalado/);
  assert.match(publicar({ ...r.cfg, publicarAoConcluir: false }, { gh: () => assert.fail('não deveria chamar o gh') }), /desligado/);
  assert.equal(noRemoto(r), 1);
});

test('publicar: commit na main vira PR com merge e a main local avança', (t) => {
  const r = comRemoto(t);
  assert.match(r.ir(), /Nada para publicar/);
  r.commit(r.g, 'src/a.mjs', '1');
  assert.match(r.ir({ titulo: 'Frete' }), /PR com merge em main: .*pull\/1\n- muda src\/a\.mjs\nCheckout atualizado/);
  assert.equal(r.prs[0].title, 'Frete');
  assert.match(r.prs[0].head, /^kit\/pr-/);
  assert.match(r.chamadas.find((c) => c.startsWith('pr merge')), /--merge .*--delete-branch/);
  assert.equal(r.g('rev-parse', 'HEAD'), r.g('ls-remote', 'origin', 'refs/heads/main').split('\t')[0]);
  assert.equal(r.g('symbolic-ref', '--short', 'HEAD'), 'main');
});

test('publicar: branch própria vai para a main e não é apagada; develop volta para develop', (t) => {
  const r = comRemoto(t);
  r.g('push', '-q', 'origin', 'main:develop');
  r.g('checkout', '-q', '-b', 'feat/x');
  r.commit(r.g, 'src/a.mjs', '1');
  r.ir();
  assert.deepEqual([r.prs[0].head, r.prs[0].base], ['feat/x', 'main']);
  assert.doesNotMatch(r.chamadas.find((c) => c.startsWith('pr merge')), /--delete-branch/);
  r.g('checkout', '-q', '-b', 'develop', 'main');
  r.commit(r.g, 'src/b.mjs', '1');
  r.ir();
  assert.equal(r.prs[1].base, 'develop');
  assert.match(r.prs[1].head, /^kit\/pr-/);
});

test('publicar: código novo da base entra e exige suíte de novo antes do PR', (t) => {
  const r = comRemoto(t, { config: { comandos: { test: 'npm test', build: '' } } });
  const verde = () => atualizar(r.raiz, (e) => { e.testes = { status: 'PASSOU', inicio: Date.now() + 1, raiz: r.raiz }; });
  r.commit(r.g, 'src/a.mjs', '1');
  assert.throws(() => r.ir(), /suíte não está verde \(não rodou\)/);
  verde();
  r.commit(r.o, 'src/b.mjs', '1');
  r.o('push', '-q', 'origin', 'main');
  assert.throws(() => r.ir(), /houve edição depois da última suíte/);
  assert.ok(fs.existsSync(path.join(r.raiz, 'src/b.mjs')));
  assert.equal(r.prs.length, 0);
  verde();
  assert.match(r.ir(), /PR com merge/);
});

test('publicar: conflito e merge em andamento não mexem no checkout', (t) => {
  const r = comRemoto(t);
  r.commit(r.g, 'src/a.mjs', 'meu');
  r.commit(r.o, 'src/a.mjs', 'deles');
  r.o('push', '-q', 'origin', 'main');
  const antes = r.g('rev-parse', 'HEAD');
  assert.throws(() => r.ir(), /não junta sozinha/);
  assert.equal(r.g('rev-parse', 'HEAD'), antes);
  assert.equal(fs.readFileSync(path.join(r.raiz, 'src/a.mjs'), 'utf8'), 'meu');
  assert.throws(() => r.g('merge', 'origin/main'));
  assert.throws(() => r.ir(), /merge em andamento/);
  assert.ok(r.g('rev-parse', 'MERGE_HEAD'));
});

test('publicar: segredo no histórico barra o push, mesmo apagado depois', (t) => {
  const r = comRemoto(t);
  r.commit(r.g, 'certs/loja.pfx', 'x');
  r.g('rm', '-q', 'certs/loja.pfx');
  r.g('commit', '-qm', 'tira');
  assert.throws(() => r.ir(), /arquivo de segredo.*loja\.pfx/);
  assert.equal(noRemoto(r), 1);
});

test('publicar: chave ou token dentro de um arquivo barra o push, sem mostrar o valor', (t) => {
  const r = comRemoto(t);
  // Montados aqui para o próprio repositório não parecer ter segredo.
  const letras = 'q7Rk2Zp9Lw4Xc8Vb3Nm6Tj5Hy1Gd0Fs';
  const token = `gh${'p_'}${letras}Ua8Ke`;
  r.commit(r.g, 'src/api.mjs', `export const t = '${token}';\n`);
  r.commit(r.g, 'src/api.mjs', 'export const t = process.env.TOKEN;\n');
  assert.throws(() => r.ir(), (e) => /src\/api\.mjs \(token do GitHub, commit [0-9a-f]{7,}\)/.test(e.message) && !e.message.includes(token));
  assert.equal(noRemoto(r), 1);
  assert.equal(r.prs.length, 0);
});

test('publicar: exemplo, cabeçalho solto e linha removida não são segredo', (t) => {
  const r = comRemoto(t);
  r.commit(r.g, 'src/a.mjs', `const a = 'gh${'p_'}${'x'.repeat(36)}';\nconst b = 'AKIA${'IOSFODNN7EXAMPLE'}';\nif (s.startsWith('-----BEGIN PRIVATE KEY-----')) throw 1;\nconst c = 'sk-curto';\n`);
  assert.match(r.ir(), /PR com merge/);
});

test('publicar: sem CI o padrão faz merge; mergeSemCi false deixa o PR aberto, menos só documentos', (t) => {
  const semCi = () => { throw new Error("no checks reported on the 'x' branch"); };
  const r = comRemoto(t, { config: { mergeSemCi: false }, checks: semCi });
  r.commit(r.g, 'docs/SPEC.md', '# Spec\n');
  assert.match(r.ir(), /PR com merge/);
  r.commit(r.g, 'src/a.mjs', '1');
  assert.match(r.ir(), /PR aberto, sem merge: .*pull\/2.*não tem CI.*mergeSemCi/s);
  // O próximo commit entra no mesmo PR.
  r.commit(r.g, 'src/b.mjs', '1');
  assert.match(r.ir(), /pull\/2/);
  assert.equal(r.prs.length, 2);
  assert.equal(r.prs[1].state, 'OPEN');
  const cfg = lerConfig(r.raiz);
  assert.match(publicar({ ...cfg, mergeSemCi: true }, { gh: r.gh, pausa: 0 }), /PR com merge em main/);
  const padrao = comRemoto(t, { checks: semCi });
  padrao.commit(padrao.g, 'src/a.mjs', '1');
  assert.match(padrao.ir(), /PR com merge em main/);
  assert.equal(padrao.prs[0].state, 'MERGED');
});

test('publicar: CI reprovado deixa o PR aberto; corrigido, usa o mesmo PR', (t) => {
  let ci = () => { throw new Error('gh pr: build fail'); };
  const r = comRemoto(t, { checks: () => ci() });
  r.commit(r.g, 'src/a.mjs', '1');
  assert.throws(() => r.ir(), /PR aberto, sem merge: .*pull\/1.*CI não passou/);
  assert.equal(r.prs[0].state, 'OPEN');
  r.commit(r.g, 'src/a.mjs', '2');
  ci = () => '';
  assert.match(r.ir(), /PR com merge/);
  assert.equal(r.prs.length, 1);
});

test('publicar: commit só de documentos dispensa suíte e build verdes', (t) => {
  const r = comRemoto(t, { config: { comandos: { test: 'npm test', build: 'npm run build' } } });
  r.commit(r.g, 'docs/SPEC.md', '# Spec\n');
  assert.match(r.ir({ titulo: 'Docs iniciais' }), /PR com merge em main/);
  r.commit(r.g, 'src/codigo.mjs', 'export const ok = true;\n');
  assert.throws(() => r.ir(), /suíte não está verde/);
});

test('publicar: estrategia auto escolhe squash quando mergeCommitAllowed=false e atualiza checkout com segurança', (t) => {
  const r = comRemoto(t);
  const ghSquash = (_dir, a) => {
    if (a[0] === 'repo') return JSON.stringify({ defaultBranchRef: { name: 'main' }, mergeCommitAllowed: false, squashMergeAllowed: true, rebaseMergeAllowed: false });
    if (a[1] === 'merge') {
      r.chamadas.push(a.join(' '));
      assert.ok(a.includes('--squash'), `esperava --squash em ${a.join(' ')}`);
      const pr = r.prs.find((x) => String(x.number) === a[2]);
      r.o('fetch', '-q', 'origin');
      r.o('checkout', '-q', '-B', pr.base, `origin/${pr.base}`);
      r.o('merge', '-q', '--squash', `origin/${pr.head}`);
      r.o('commit', '-qm', `squash PR ${pr.number}`);
      r.o('push', '-q', 'origin', pr.base);
      pr.state = 'MERGED';
      return '';
    }
    return r.gh(_dir, a);
  };
  r.commit(r.g, 'src/a.mjs', '1');
  r.commit(r.g, 'src/b.mjs', '2');
  const res = r.ir({ gh: ghSquash });
  assert.match(res, /PR com merge em main/);
  assert.match(res, /Checkout atualizado/);
  assert.equal(r.g('rev-parse', 'HEAD'), r.g('ls-remote', 'origin', 'refs/heads/main').split('\t')[0]);
});

test('publicar: provedor gitlab usa glab mr create/merge e checa CI', (t) => {
  const r = comRemoto(t, { config: { publicacao: { provedor: 'gitlab', estrategia: 'squash' } } });
  const mrs = [];
  const chamadas = [];
  const glab = (_dir, a) => {
    chamadas.push(a.join(' '));
    const val = (n) => a[a.indexOf(n) + 1];
    if (a[0] === 'repo') return JSON.stringify({ default_branch: 'main' });
    if (a[0] === 'mr' && a[1] === 'list') return JSON.stringify(mrs.filter((m) => m.state === 'opened' && m.source === val('--source-branch')));
    if (a[0] === 'mr' && a[1] === 'create') {
      const iid = mrs.length + 1;
      mrs.push({ iid, web_url: `https://gitlab.com/x/y/-/merge_requests/${iid}`, source: val('--source-branch'), target: val('--target-branch'), state: 'opened' });
      return mrs.at(-1).web_url;
    }
    if (a[0] === 'ci') return 'passed';
    if (a[0] === 'mr' && a[1] === 'merge') {
      const mr = mrs.find((m) => String(m.iid) === a[2]);
      assert.ok(a.includes('--squash'));
      r.o('fetch', '-q', 'origin');
      r.o('checkout', '-q', '-B', mr.target, `origin/${mr.target}`);
      r.o('merge', '-q', '--squash', `origin/${mr.source}`);
      r.o('commit', '-qm', `MR !${mr.iid}`);
      r.o('push', '-q', 'origin', mr.target);
      mr.state = 'merged';
      return '';
    }
    return '';
  };
  r.commit(r.g, 'src/gl.mjs', 'export const gl = 1;\n');
  const res = publicar(lerConfig(r.raiz), { glab, pausa: 0 });
  assert.match(res, /MR com merge em main: https:\/\/gitlab\.com\/x\/y\/-\/merge_requests\/1/);
  assert.match(res, /Checkout atualizado/);
  assert.ok(chamadas.some((c) => c.startsWith('mr merge 1')));
});
