import './apoio.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { comandoTocaSegredo, perigo, segredosNoTexto } from '../nucleo/seguranca.mjs';

const barra = (lista) => { for (const c of lista) assert.ok(perigo(c), `deveria barrar: ${c}`); };
const passa = (lista) => { for (const c of lista) assert.equal(perigo(c), null, `deveria passar: ${c}`); };

test('perigo: opção global do git não esconde o comando', () => {
  barra([
    'git -C . reset --hard', 'git -C "a b" reset --hard', 'git -C "$REPO" reset --hard', 'git -C $REPO reset --hard', 'git -c a.b=c --no-pager push --force',
    'git --git-dir=x/.git reset --hard', 'git --git-dir x/.git reset --hard', 'git.exe reset --hard', "git -c alias.z='!rm -rf x' z", 'git -C "$(rm -rf x)" status',
  ]);
  passa(['git -C . status', 'git -C . add src/a.ts', 'git --no-pager log --oneline', 'git --version']);
});

test('perigo: git que descarta trabalho ou reescreve o remoto, em qualquer ordem', () => {
  barra([
    'git reset HEAD~1 --hard', 'git reset -q --hard', 'git push origin +main', 'git push origin "+main:main"', 'git push -uf origin x', 'git push --mirror', 'git push \\\n  --force',
    'git clean -d -f', 'git clean --force', 'git branch --delete --force x', 'git branch -df x', 'git stash clear',
    'git checkout -- src/', 'git checkout -- src', 'git checkout HEAD -- .', 'git checkout HEAD~1 .', 'git checkout -- "*.ts"', 'git checkout -f', 'git checkout -f main', 'git checkout -- ./',
    'git restore src/', 'git restore src', 'git restore --source HEAD~1 .', 'git restore --staged --worktree .', 'git switch --discard-changes main',
    'bash -c "git checkout -- src/"', 'npm test && git checkout -- src/',
  ]);
  passa([
    'git reset HEAD a.ts', 'git reset --soft HEAD~1', 'git reset && npm test -- --hard', 'git push origin main', 'git push -u origin feat/x', 'git push --follow-tags', 'git push origin a+b',
    'git clean -n', 'git branch -d x', 'git stash', 'git stash pop',
    'git checkout main', 'git checkout feat/x', 'git checkout -b feat/x', 'git checkout -- src/a.ts', 'git checkout -- src/a.ts 2>&1', 'git checkout -- Dockerfile', 'git checkout HEAD~1 -- src/a.ts',
    'git restore src/a.ts', 'git restore --staged .', 'git restore --staged src/', 'git restore --source HEAD~1 src/a.ts', 'git switch main',
  ]);
});

test('perigo: git add em massa', () => {
  barra(['git add ./', 'git add *', 'git add "*"', 'git add :/', 'git add -v .', 'git add -- .', 'git add -f .', 'git add .\\', 'git -C x add .']);
  passa(['git add src/', 'git add src/*.ts', 'git add ./src/a.ts', 'git add ../x/a.ts', 'git add .gitignore', 'git add a.ts && node .']);
});

test('perigo: apagar pasta por apelido, abreviação ou outra ordem', () => {
  barra([
    'rm src -rf', 'rm -r src -f', 'rm x -r -fo', 'Remove-Item x -r -fo', 'Remove-Item -fo -rec x', 'ri x -Recurse -Force', 'rd x -r -fo', 'del x -Recurse -Force',
    'rd x /s /q', 'rmdir /q /s x', 'find . -delete', "find . -name '*.ts' -delete", 'find . -type f -exec rm {} \\;',
  ]);
  passa([
    'rm -r pasta', 'rm -f a.txt', 'rm -r a; tail -f b', 'Remove-Item a.txt -Force', 'Remove-Item x -Recurse', 'rd x', "find . -name '*.ts'", 'find . -type f -exec wc -l {} +',
  ]);
});

test('perigo: script que só cita o comando passa; o que pode executá-lo continua barrado', () => {
  const grava = (nome, corpo, depois) => `cat > "C:/tmp/${nome}" <<'FIM'\n${corpo}\nFIM\n${depois}`;
  const cita = "import fs from 'node:fs';\nfs.writeFileSync('a.test.mjs', \"perigo('rm -rf x'); perigo('git reset --hard')\");";
  passa([
    grava('editar.mjs', cita, 'node "C:/tmp/editar.mjs"'),
    grava('editar.mjs', cita, 'node "C:/tmp/editar.mjs" && node --test testes/a.test.mjs 2>&1 | grep -E "^ok" | head -5; git diff --stat'),
    grava('editar.cjs', "const fs = require('fs');\nfs.writeFileSync('LEIA.md', 'não rode git push --force');", 'node C:/tmp/editar.cjs'),
    grava('editar.py', "import re, json\nfrom pathlib import Path\nPath('LEIA.md').write_text('não rode git add .')", 'python "C:/tmp/editar.py"'),
    `node - <<'FIM'\n${cita}\nFIM\ngit status --short`,
    "python3 - <<'FIM'\nfrom pathlib import Path\nPath('a.md').write_text('rm -rf x')\nFIM",
  ]);
  barra([
    // Tem como abrir processo.
    grava('a.mjs', "import { execSync } from 'node:child_process';\nexecSync('rm -rf x');", 'node "C:/tmp/a.mjs"'),
    grava('a.cjs', "require('child_process').execSync('rm -rf x');", 'node C:/tmp/a.cjs'),
    grava('a.mjs', "const m = 'child_' + 'process';\n(await import(m)).execSync('rm -rf x');", 'node C:/tmp/a.mjs'),
    grava('a.mjs', "process.getBuiltinModule('child_process').execSync('rm -rf x');", 'node C:/tmp/a.mjs'),
    grava('a.mjs', "eval(\"x('rm -rf x')\");", 'node C:/tmp/a.mjs'),
    grava('a.py', "import os\nos.system('rm -rf x')", 'python C:/tmp/a.py'),
    grava('a.py', "import re, subprocess\nsubprocess.run('rm -rf x', shell=True)", 'python C:/tmp/a.py'),
    grava('a.py', "__import__('os').system('rm -rf x')", 'python C:/tmp/a.py'),
    "node - <<'FIM'\nrequire('child_process').execSync('rm -rf x');\nFIM",
    // Módulo do projeto ou de banco: não dá para saber o que ele faz com o texto.
    grava('a.mjs', "import { rodar } from './rodar.mjs';\nrodar('rm -rf x');", 'node C:/tmp/a.mjs'),
    grava('a.mjs', "import pg from 'pg';\nawait new pg.Client().query('DROP TABLE x');", 'node C:/tmp/a.mjs'),
    // O que o script gravou roda depois, ou o arquivo não é executado como Node/Python.
    grava('a.mjs', "import fs from 'node:fs';\nfs.writeFileSync('b.sh', 'rm -rf x');", 'node C:/tmp/a.mjs; bash b.sh'),
    grava('a.mjs', "import fs from 'node:fs';\nfs.writeFileSync('b', 'rm -rf x');", 'node C:/tmp/a.mjs && sh b'),
    grava('a.mjs', "import fs from 'node:fs';\nfs.writeFileSync('b', 'rm -rf x');", 'node C:/tmp/a.mjs && . ./b'),
    grava('a.mjs', 'rm -rf x', 'bash C:/tmp/a.mjs'),
    grava('a.mjs', 'rm -rf x', 'chmod +x C:/tmp/a.mjs; C:/tmp/a.mjs'),
    grava('a.sh', 'rm -rf x', 'node C:/tmp/a.sh'),
    // O perigo está fora do script.
    grava('a.mjs', cita, 'node C:/tmp/a.mjs; rm -rf x'),
    // Sem aspas no marcador o shell expande o corpo.
    'node - <<FIM\n$(rm -rf x)\nFIM',
  ]);
  // Ler segredo não precisa abrir processo: aí o corpo do script continua valendo.
  assert.equal(comandoTocaSegredo(grava('a.mjs', "import fs from 'node:fs';\nfs.readFileSync('.env');", 'node C:/tmp/a.mjs')), true);
  assert.equal(comandoTocaSegredo("node - <<'FIM'\nrequire('fs').readFileSync('.env');\nFIM"), true);
});

test('perigo: DELETE sem WHERE com esquema, colchete ou aspas', () => {
  barra(['DELETE FROM a.b;', 'delete from [dbo].[cliente];', 'psql -c "delete from clientes"', "psql -c 'delete from a.b'"]);
  passa(['DELETE FROM a.b WHERE id = 1;', 'delete from x\nwhere id = 1;', 'delete from [dbo].[cliente] where id = 1;']);
});

test('segredosNoTexto: reconhece chave e token pelo formato, sem confundir com código', () => {
  // Montados aqui para o próprio repositório não parecer ter segredo.
  const c = 'q7Rk2Zp9Lw4Xc8Vb3Nm6Tj5Hy1Gd0FsUa8KeWo3';
  const pem = `-----BEGIN RSA PRIVATE ${'KEY-----'}`;
  for (const [tipo, texto] of [
    ['chave privada', `${pem}\n${c}${c}\n`], ['chave privada', `const k = "${pem}\\n${c}${c}"`], ['token do GitHub', `gh${'o_'}${c}`], ['chave da AWS', `AKIA${'Q7RK2ZP9LW4XC8VB'}`],
    ['chave de API de IA', `sk-${'ant-'}${c}${c}`], ['chave do Stripe', `sk_${'live_'}${c}`], ['token do Slack', `xoxb-${c}`],
  ]) assert.deepEqual(segredosNoTexto(texto), [tipo], tipo);
  for (const texto of [pem, 'sk-learn e task-force', 'const xoxb = 1', `sk_${'test_'}${c}`, 'process.env.GITHUB_TOKEN', `"integrity": "sha512-${c}${c}=="`]) assert.deepEqual(segredosNoTexto(texto), [], texto);
});
