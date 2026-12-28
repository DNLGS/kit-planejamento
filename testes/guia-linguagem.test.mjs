import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { checar, consertarImports } from '../nucleo/checar.mjs';
import { detectarLinguagens, LINGUAGENS, montarGuiaLinguagem } from '../nucleo/guia-linguagem.mjs';
import { promptSistema } from '../nucleo/local.mjs';
import { acharTypeScript, arquivosDoTs, projeto } from './apoio.mjs';

const ts = acharTypeScript();
const semTs = ts ? false : 'TypeScript não encontrado na máquina';

test('checar + consertarImports: barra std:errors e node:errors em JS e TS e remove import global inventado', { skip: semTs }, (t) => {
  const p = projeto({
    arquivos: {
      ...arquivosDoTs(ts),
      'src/erro.mjs': "import { Error } from 'std:errors';\nexport function falhar() { throw new Error('boom'); }\n",
      'src/node-ruim.mjs': "import { x } from 'node:errors';\nexport const v = x;\n",
      'src/ok-builtin.mjs': "import fs from 'node:fs';\nexport const existe = fs.existsSync;\n",
      'src/erro.ts': "import { Error } from 'std:errors';\nexport function falhar(): never { throw new Error('boom'); }\n",
    },
  });
  t.after(p.fim);

  // 1) JS: std:errors é barrado avisando que Error já existe no Node; consertarImports remove automaticamente.
  const absJs = path.join(p.raiz, 'src/erro.mjs');
  const errosJs = checar(p.raiz, absJs);
  assert.equal(errosJs.length, 1);
  assert.match(errosJs[0].texto, /std:errors.*Error já existe no Node/);
  const fixJs = consertarImports(p.raiz, absJs, { gravar: (x) => fs.writeFileSync(absJs, x), conferir: () => checar(p.raiz, absJs) });
  assert.equal(fixJs.mudou, true);
  assert.deepEqual(fixJs.erros, []);
  assert.doesNotMatch(fs.readFileSync(absJs, 'utf8'), /std:errors/);

  // 2) JS: node:errors não é builtin real -> barrado; node:fs -> liberado.
  const errosNode = checar(p.raiz, path.join(p.raiz, 'src/node-ruim.mjs'));
  assert.equal(errosNode.length, 1);
  assert.match(errosNode[0].texto, /node:errors/);
  assert.deepEqual(checar(p.raiz, path.join(p.raiz, 'src/ok-builtin.mjs')), []);

  // 3) TS: std:errors com Error aponta que já é global e consertarImports remove.
  const absTs = path.join(p.raiz, 'src/erro.ts');
  const errosTs = checar(p.raiz, absTs);
  assert.ok(errosTs.some((e) => /Error já existe como global/.test(e.texto)), JSON.stringify(errosTs));
  const fixTs = consertarImports(p.raiz, absTs, { gravar: (x) => fs.writeFileSync(absTs, x), conferir: () => checar(p.raiz, absTs) });
  assert.equal(fixTs.mudou, true);
  assert.deepEqual(fixTs.erros, []);
  assert.doesNotMatch(fs.readFileSync(absTs, 'utf8'), /std:errors/);
});

test('guia-linguagem: cobre as 8 stacks, lê fatos reais dos manifestos e respeita o teto', (t) => {
  const criar = (arqs) => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-guia-'));
    t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 3 }));
    for (const [k, v] of Object.entries(arqs)) {
      fs.mkdirSync(path.dirname(path.join(d, k)), { recursive: true });
      fs.writeFileSync(path.join(d, k), v);
    }
    return d;
  };

  assert.equal(LINGUAGENS.length, 8);

  const casos = [
    ['javascript', { 'package.json': '{"type":"module","engines":{"node":">=22"}}' }, /std:\*[\s\S]*ESM[\s\S]*NENHUM instalado/],
    ['typescript', { 'package.json': '{"type":"module","dependencies":{"zod":"^3.0.0"}}', 'tsconfig.json': '{"compilerOptions":{"strict":true,"moduleResolution":"nodenext","verbatimModuleSyntax":true}}' }, /zod[\s\S]*extensão \.js[\s\S]*import type/],
    ['python', { 'pyproject.toml': '[project]\nrequires-python = ">=3.12"\ndependencies = ["httpx>=0.27"]\n' }, /Python >=3\.12[\s\S]*httpx/],
    ['csharp', { 'App.csproj': '<Project><PropertyGroup><TargetFramework>net8.0</TargetFramework><ImplicitUsings>enable</ImplicitUsings><Nullable>enable</Nullable></PropertyGroup><ItemGroup><PackageReference Include="Dapper" Version="2.1" /></ItemGroup></Project>' }, /net8\.0[\s\S]*ImplicitUsings=enable[\s\S]*Dapper/],
    ['go', { 'go.mod': 'module exemplo.com/app\n\ngo 1.22\n\nrequire github.com/google/uuid v1.6.0\n' }, /Go 1\.22[\s\S]*github\.com\/google\/uuid/],
    ['rust', { 'Cargo.toml': '[package]\nname="app"\nedition="2021"\n[dependencies]\nserde = "1"\n' }, /edition 2021[\s\S]*serde/],
    ['java', { 'pom.xml': '<project><properties><java.version>21</java.version></properties><dependencies><dependency><groupId>org.junit.jupiter</groupId><artifactId>junit-jupiter</artifactId></dependency></dependencies></project>' }, /Java 21[\s\S]*junit-jupiter/],
    ['delphi', { 'Fiscal.dproj': '<Project><PropertyGroup><ProjectVersion>20.1</ProjectVersion></PropertyGroup></Project>' }, /Delphi \(Fiscal\.dproj, ProjectVersion 20\.1\)/],
  ];

  for (const [lang, arqs, esperado] of casos) {
    const dir = criar(arqs);
    assert.deepEqual(detectarLinguagens({ raiz: dir }), [lang], `detectar ${lang}`);
    const guia = montarGuiaLinguagem({ raiz: dir, local: { guiaLinguagem: true } }, { raiz: dir });
    assert.match(guia, esperado, `conteudo ${lang}`);
    assert.ok(guia.length <= 1150, `${lang} passou do teto: ${guia.length}`);
  }
});

test('guia-linguagem: mescla nota do Obsidian e entra só no programador e testador locais', (t) => {
  const p = projeto({
    arquivos: { 'package.json': '{"type":"module"}' },
  });
  t.after(p.fim);
  p.nota('Kit/Geral/Linguagens/javascript.md', '---\ntipo: guia\n---\n# JS\n- Nunca use moment.js; prefira Intl.DateTimeFormat.\n');

  const sysProg = promptSistema(p.cfg, 'programador', 'kit', { raiz: p.raiz, task: { escrita: [{ caminho: 'src/cfop.mjs' }] } });
  assert.match(sysProg, /## GUIA DA LINGUAGEM/);
  assert.match(sysProg, /NÃO existem prefixos `std:\*`/);
  assert.match(sysProg, /Nunca use moment\.js/);

  const sysTest = promptSistema(p.cfg, 'testador', 'kit', { raiz: p.raiz, task: { escrita: [{ caminho: 'tests/cfop.test.mjs' }] } });
  assert.match(sysTest, /## GUIA DA LINGUAGEM/);

  // Leitor e verificador não recebem guia de escrita de código.
  assert.doesNotMatch(promptSistema(p.cfg, 'leitor', 'kit', { raiz: p.raiz }), /## GUIA DA LINGUAGEM/);
  assert.doesNotMatch(promptSistema(p.cfg, 'verificador', 'kit', { raiz: p.raiz }), /## GUIA DA LINGUAGEM/);

  // Desligável via config.
  const desligado = { ...p.cfg, local: { ...p.cfg.local, guiaLinguagem: false } };
  assert.doesNotMatch(promptSistema(desligado, 'programador', 'kit', { raiz: p.raiz, task: { escrita: [{ caminho: 'src/cfop.mjs' }] } }), /## GUIA DA LINGUAGEM/);
});
