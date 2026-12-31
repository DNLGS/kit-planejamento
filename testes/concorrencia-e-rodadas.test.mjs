import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { atualizar } from '../nucleo/estado.mjs';
import { projeto } from './apoio.mjs';

const CLI = path.resolve('cli.mjs');

// Casa temporária própria: a caixa de melhorias e a instalação não se misturam entre testes.
function casa(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-casa-rodadas-'));
  const p = projeto();
  t.after(() => { p.fim(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); });
  const env = {
    ...process.env,
    KIT_CASA: dir,
    CLAUDE_CONFIG_DIR: path.join(dir, '.claude'),
    XDG_CONFIG_HOME: path.join(dir, '.config'),
    ANTIGRAVITY_CONFIG_DIR: path.join(dir, '.gemini', 'config'),
  };
  delete env.CLAUDE_PROJECT_DIR;
  const executar = (...a) => spawnSync(process.execPath, [CLI, ...a], { cwd: p.raiz, env, encoding: 'utf8', windowsHide: true });
  const rodar = (...a) => {
    const r = executar(...a);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    return r.stdout;
  };
  return { p, dir, executar, rodar };
}

test('package.json limita a concorrência, tem a suíte rápida e segue sem dependências', () => {
  const pkg = JSON.parse(fs.readFileSync(path.resolve('package.json'), 'utf8'));
  assert.match(pkg.scripts.test, /--test-concurrency=4\b/);
  assert.match(pkg.scripts['test:rapido'] || '', /--test-concurrency=4\b/);
  const alvos = pkg.scripts['test:rapido'].match(/testes\/\S+\.test\.mjs/g);
  for (const f of alvos) assert.ok(fs.existsSync(path.resolve(f)), `não existe: ${f}`);
  assert.equal(pkg.dependencies, undefined);
});

test('rodadas --zerar limpa todos os contadores só da task pedida', (t) => {
  const { p, rodar } = casa(t);
  atualizar(p.cfg.principal, (e) => {
    e.rodadas = { 'T-012': 3, 'T-013': 1 };
    e.reprocessos = { 'T-012': 2, 'T-013': 1 };
    e.delegacoes = { 'T-012': 4, 'T-013': 1 };
    e.iniciados = { 'T-012:programador': 1, 'T-013:programador': 1 };
  });
  assert.match(rodar('rodadas', 'T-012', '--zerar'), /T-012: rodadas zeradas/);
  let e;
  atualizar(p.cfg.principal, (atual) => { e = structuredClone(atual); });
  for (const k of ['rodadas', 'reprocessos', 'delegacoes']) assert.deepEqual(e[k], { 'T-013': 1 }, k);
  assert.deepEqual(e.iniciados, { 'T-013:programador': 1 });
});

test('melhorias anotar com sugestão reformulada avisa que já havia registro e sai com 0', (t) => {
  const { rodar } = casa(t);
  assert.match(rodar('melhorias', 'anotar', 'melhorar validacao de configuracao antes da execucao'), /anotado para corrigir depois/);
  assert.match(rodar('melhorias', 'anotar', 'melhorar validacao de configuracao antes da execucao rapida'), /já havia registro equivalente na caixa/);
  assert.match(rodar('melhorias'), / · 1x · /);
});

test('melhorias anotar com texto idêntico anota de novo e soma vezes', (t) => {
  const { rodar } = casa(t);
  for (let i = 0; i < 2; i++) assert.match(rodar('melhorias', 'anotar', 'sugestao duplicada'), /anotado para corrigir depois/);
  assert.match(rodar('melhorias'), / · 2x · /);
});

test('melhorias anotar sem poder gravar sai com erro, sem dizer que já havia registro', (t) => {
  const { dir, executar } = casa(t);
  fs.mkdirSync(path.join(dir, '.kit-agentes', 'melhorias.jsonl'), { recursive: true });
  const r = executar('melhorias', 'anotar', 'sugestao que nao cabe');
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /EISDIR|EPERM|EACCES/);
  assert.doesNotMatch(r.stdout + r.stderr, /já havia registro/);
});

test('melhorias marca pré-instalação só no item anterior à instalação', (t) => {
  const { rodar } = casa(t);
  rodar('melhorias', 'anotar', 'sugestao antiga do vigia');
  rodar('instalar');
  rodar('melhorias', 'anotar', 'outra ideia posterior sobre pacote');
  const linhas = rodar('melhorias').split('\n');
  const cabecalho = (texto) => linhas[linhas.findIndex((l) => l.includes(texto)) - 1];
  assert.match(cabecalho('sugestao antiga'), /^\[.*pré-instalação/);
  assert.match(cabecalho('outra ideia'), /^\[/);
  assert.doesNotMatch(cabecalho('outra ideia'), /pré-instalação/);
});
