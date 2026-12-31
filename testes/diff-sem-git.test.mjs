import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { diffLinhas, salvarBaseSemGit } from '../nucleo/pacote.mjs';
import { checarDiff } from '../nucleo/revisao-rapida.mjs';
import { listarTasks } from '../nucleo/tarefas.mjs';
import { projeto } from './apoio.mjs';

const PLANO = `# Plano Teste

### T-099: Editar unidade
- [ ] Concluída
- TIPO: api · DEP: nenhuma · RISCO: baixo
- OBJ: editar unidade
- LIB: nenhuma
- ARQ: src/unidade.pas
- LER: src/unidade.pas
- FAZER: 1) editar
- TESTES: manual
- NUNCA: nada
- PRONTO: \`npm test\` verde
`;

const cabecalhos = (d) => d.split('\n').filter((l) => l.startsWith('@@ '));

// Grava a base como o kit faz, aplica a edição e devolve o resultado do checarDiff.
function checarEdicao(t, antes, depois) {
  const p = projeto({ arquivos: { 'docs/planos/cfop.md': null, 'docs/planos/teste.md': PLANO, 'src/unidade.pas': antes } });
  t.after(p.fim);
  const task = listarTasks(p.cfg).find((x) => x.id === 'T-099');
  salvarBaseSemGit(p.cfg, task, p.raiz);
  const abs = path.join(p.raiz, 'src/unidade.pas');
  if (depois === null) fs.rmSync(abs);
  else fs.writeFileSync(abs, depois);
  return checarDiff(p.cfg, { task });
}

// Aplica o diff em `antes`, conferindo contexto, remoções, quantidades e números de linha dos dois lados.
function aplicar(antes, d) {
  const quebrar = (s) => s.match(/[^\n]*\n|[^\n]+$/g) || [];
  const a = quebrar(antes);
  const saida = [];
  let i = 0;
  const linhas = d.split('\n').slice(2, -1);
  for (let k = 0; k < linhas.length;) {
    const [, la, qa, lb, qb] = linhas[k++].match(/^@@ -(\d+),(\d+) \+(\d+),(\d+) @@$/).map(Number);
    const iniA = qa ? la - 1 : la;
    while (i < iniA) saida.push(a[i++]);
    assert.equal(saida.length, qb ? lb - 1 : lb, 'linha inicial do lado novo');
    let nA = 0;
    let nB = 0;
    while (k < linhas.length && !linhas[k].startsWith('@@ ')) {
      const l = linhas[k++];
      const semFim = linhas[k]?.startsWith('\\ ');
      if (semFim) k++;
      const texto = l.slice(1) + (semFim ? '' : '\n');
      if (l[0] !== '+') { assert.equal(a[i++], texto); nA++; }
      if (l[0] !== '-') { saida.push(texto); nB++; }
    }
    assert.deepEqual([nA, nB], [qa, qb], 'quantidades do cabeçalho');
  }
  while (i < a.length) saida.push(a[i++]);
  return saida.join('');
}

test('textos idênticos, ou que só diferem em CRLF, devolvem vazio', () => {
  assert.equal(diffLinhas('a.pas', 'x\ny\n', 'x\ny\n'), '');
  assert.equal(diffLinhas('a.pas', 'x\r\ny\r\n', 'x\ny\n'), '');
});

test('.pas de 2000 linhas editado em 15 e 1950 gera dois hunks curtos com números reais', () => {
  const a = Array.from({ length: 2000 }, (_, i) => (i % 4 === 3 ? 'end;' : `  Linha${i + 1};`));
  const b = [...a];
  b[14] = '  Editada15;';
  b[1949] = '  Editada1950;';
  const d = diffLinhas('src/u.pas', `${a.join('\r\n')}\r\n`, `${b.join('\r\n')}\r\n`);
  assert.deepEqual(cabecalhos(d), ['@@ -12,7 +12,7 @@', '@@ -1947,7 +1947,7 @@']);
  assert.ok(d.split('\n').length < 30);
  assert.match(d, /^--- a\/src\/u\.pas\n\+\+\+ b\/src\/u\.pas\n@@ /);
});

test('hunk com zero linhas de um lado segue o formato do git', () => {
  const a = Array.from({ length: 20 }, (_, i) => `l${i + 1}`);
  const b = [...a.slice(0, 10), 'n1', 'n2', ...a.slice(10)];
  const [ta, tb] = [a, b].map((x) => `${x.join('\n')}\n`);
  assert.deepEqual(cabecalhos(diffLinhas('a', ta, tb, { contexto: 0 })), ['@@ -10,0 +11,2 @@']);
  assert.deepEqual(cabecalhos(diffLinhas('a', tb, ta, { contexto: 0 })), ['@@ -11,2 +10,0 @@']);
  assert.deepEqual(cabecalhos(diffLinhas('a', '', 'x\ny\n')), ['@@ -0,0 +1,2 @@']);
  assert.deepEqual(cabecalhos(diffLinhas('a', 'x\ny\n', '')), ['@@ -1,2 +0,0 @@']);
});

test('edições separadas por até 2 * contexto linhas iguais ficam no mesmo hunk', () => {
  const a = Array.from({ length: 40 }, (_, i) => `l${i + 1}`);
  const editar = (...ns) => a.map((l, i) => (ns.includes(i + 1) ? `${l}x` : l)).join('\n');
  assert.equal(cabecalhos(diffLinhas('a', a.join('\n'), editar(10, 17))).length, 1);
  assert.equal(cabecalhos(diffLinhas('a', a.join('\n'), editar(10, 18))).length, 2);
});

test('diferença só na quebra de linha final aparece no diff', () => {
  const d = diffLinhas('a', 'x\ny', 'x\ny\n', { contexto: 0 });
  assert.equal(d, '--- a/a\n+++ b/a\n@@ -2,1 +2,1 @@\n-y\n\\ No newline at end of file\n+y\n');
});

test('aplicar o diff em textos com muitas linhas repetidas reproduz o texto novo', () => {
  let semente = 7;
  const sorteio = (n) => { semente = (semente * 1103515245 + 12345) % 2147483648; return Math.floor((semente / 2147483648) * n); };
  const gerar = () => Array.from({ length: sorteio(30) }, () => ['end;', 'begin', '', 'x', 'y'][sorteio(5)]).join('\n');
  for (let n = 0; n < 400; n++) {
    const [a, b] = [gerar(), gerar()];
    for (const contexto of [0, 1, 3]) {
      const d = diffLinhas('a', a, b, { contexto });
      assert.equal(d ? aplicar(a, d) : a, b);
    }
  }
});

test('10k linhas: arquivos repetitivos, reescritos ou invertidos terminam rápido e sem estourar a pilha', () => {
  const n = 10000;
  const gerar = (f) => `${Array.from({ length: n }, (_, i) => f(i)).join('\n')}\n`;
  const unicas = gerar((i) => `linha ${i}`);
  const casos = {
    repetidas: [gerar((i) => ['begin', 'end;', ''][i % 3]), gerar((i) => ['end;', '', 'x', 'begin'][i % 4])],
    reescrito: [unicas, gerar((i) => `outra ${i}`)],
    invertido: [unicas, gerar((i) => `linha ${n - i}`)],
    alternado: [unicas, gerar((i) => (i % 2 ? `linha ${i}` : `nova ${i}`))],
  };
  for (const [nome, [a, b]] of Object.entries(casos)) {
    const inicio = performance.now();
    const d = diffLinhas('a', a, b);
    const ms = performance.now() - inicio;
    assert.ok(ms < 5000, `${nome}: ${Math.round(ms)} ms`);
    assert.equal(aplicar(a, d), b, nome);
  }
});

test('linha repetida (end;) adicionada ou removida sem Git conta +1/-1', (t) => {
  const base = 'begin\n  A;\nend;\nbegin\n  B;\nend;\n';
  const maior = 'begin\n  A;\nend;\nend;\nbegin\n  B;\nend;\n';
  const mais = checarEdicao(t, base, maior);
  assert.deepEqual([mais.linhasAdicionadas, mais.linhasRemovidas], [1, 0]);
  const menos = checarEdicao(t, maior, base);
  assert.deepEqual([menos.linhasAdicionadas, menos.linhasRemovidas], [0, 1]);
});

test('arquivo removido sem Git conta todas as linhas como removidas', (t) => {
  const r = checarEdicao(t, 'a\nb\nb\n', null);
  assert.deepEqual([r.linhasAdicionadas, r.linhasRemovidas], [0, 3]);
});

// A mesma declaração existe pública em TUm e privada em TDois: só o número de linha real separa as duas.
const UNIDADE = `unit Unidade;
interface
type
  TUm = class
  public
    procedure Gravar(A: Integer);
  end;
  TDois = class
  private
    procedure Gravar(A: Integer);
  public
    procedure Ler;
  end;
implementation
end.
`;
const GRAVAR = 'procedure Gravar(A: Integer);';
const NOVA = 'procedure Gravar(A: string);';

test('editar procedure private de .pas sem Git não acusa assinatura pública', (t) => {
  const i = UNIDADE.lastIndexOf(GRAVAR);
  const r = checarEdicao(t, UNIDADE, UNIDADE.slice(0, i) + NOVA + UNIDADE.slice(i + GRAVAR.length));
  assert.deepEqual([r.linhasAdicionadas, r.linhasRemovidas], [1, 1]);
  assert.deepEqual(r.assinaturasAlteradas, []);
});

test('editar procedure public na interface de .pas sem Git acusa a assinatura', (t) => {
  const r = checarEdicao(t, UNIDADE, UNIDADE.replace(GRAVAR, NOVA));
  assert.deepEqual(r.assinaturasAlteradas, ['Gravar']);
  assert.equal(r.precisaRevisorLlm, true);
});

// revisao-rapida > pacote > build > vigia > testes > despacho > revisao-rapida é um ciclo de imports:
// só é seguro enquanto nenhum deles usar o outro durante a carga, seja qual for o primeiro a entrar.
test('cada módulo do ciclo de imports carrega sozinho como entrada', () => {
  for (const m of ['revisao-rapida', 'pacote', 'build', 'vigia', 'testes', 'despacho']) {
    const r = spawnSync(process.execPath, [path.resolve('nucleo', `${m}.mjs`)], { encoding: 'utf8', windowsHide: true });
    assert.equal(r.status, 0, `${m}: ${r.stderr}`);
  }
});
