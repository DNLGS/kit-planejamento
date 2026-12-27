// Nota marcada GERAL: sim que trata de coisa deste projeto fica no projeto.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { conferirAlcance } from '../nucleo/alcance.mjs';
import { anotarPendentes, lerPendentes } from '../nucleo/aprendizados.mjs';

function repo(t) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-alcance-'));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const por = (f, s) => { fs.mkdirSync(path.dirname(path.join(raiz, f)), { recursive: true }); fs.writeFileSync(path.join(raiz, f), s); };
  por('banco/001.sql', 'CREATE FUNCTION app.aceitar_vinculo(p uuid) returns void\nselect pg_blocking_pids(1);\n');
  por('src/a.ts', "import { type OnApplicationShutdown } from 'nest';\nconst lock_timeout = 1;\n");
  por('src/b.pas', "procedure xmlSetGenericErrorFunc(ctx: Pointer); cdecl; external 'xml2';\n");
  por('docs/SPEC.md', 'function citada_no_doc\n');
  execFileSync('git', ['init', '-q'], { cwd: raiz, windowsHide: true });
  execFileSync('git', ['add', '.'], { cwd: raiz, stdio: 'ignore', windowsHide: true });
  return raiz;
}
const nota = (sintoma, solucao = 'corrigir') => `## Título\nTIPO: bug\nSINTOMA: ${sintoma}\nCAUSA: x\nSOLUCAO: ${solucao}\nONDE: src/a.ts\nGERAL: sim`;

test('alcance: função ou caminho deste projeto tira a nota de Geral e diz por quê', (t) => {
  const raiz = repo(t);
  assert.match(conferirAlcance(raiz, nota('deadlock em aceitar_vinculo')), /^GERAL: nao \(cita aceitar_vinculo, deste projeto\)$/m);
  assert.match(conferirAlcance(raiz, nota('falha em src/a.ts')), /^GERAL: nao \(cita src\/a\.ts/m);
});

test('alcance: nome de biblioteca, documento do kit e exemplo não tiram a nota de Geral', (t) => {
  const raiz = repo(t);
  for (const s of ['pg_blocking_pids demora', 'onApplicationShutdown fecha antes', 'lock_timeout instável', 'xmlSetGenericErrorFunc por thread',
    'docs/SPEC.md editado', 'citada_no_doc', 'script sem cobertura (ex.: src/a.ts)', 'caminho src/nao-existe.ts']) {
    assert.equal(conferirAlcance(raiz, nota(s)), nota(s), s);
  }
  assert.equal(conferirAlcance(raiz, nota('geral', 'como em aceitar_vinculo')), nota('geral', 'como em aceitar_vinculo'));
});

test('alcance: fora do git ou já marcada nao, a nota fica como o escriba mandou', (t) => {
  const raiz = repo(t);
  const nao = nota('aceitar_vinculo').replace('sim', 'nao');
  assert.equal(conferirAlcance(raiz, nao), nao);
  fs.rmSync(path.join(raiz, '.git'), { recursive: true, force: true });
  assert.equal(conferirAlcance(raiz, nota('aceitar_vinculo')), nota('aceitar_vinculo'));
});

test('alcance: o que chega aos pendentes já vem conferido', (t) => {
  const raiz = repo(t);
  const cofre = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-cofre-'));
  t.after(() => fs.rmSync(cofre, { recursive: true, force: true }));
  const cfg = { raiz, principal: raiz, docsDir: 'docs', obsidian: { vault: cofre, pasta: 'Kit', projeto: 'X' } };
  assert.equal(anotarPendentes(cfg, [nota('deadlock em aceitar_vinculo')]), 1);
  assert.match(lerPendentes(cfg)[0], /^GERAL: nao \(cita aceitar_vinculo/m);
});
