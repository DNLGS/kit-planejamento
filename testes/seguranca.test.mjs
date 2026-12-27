import './apoio.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { perigo } from '../nucleo/seguranca.mjs';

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

test('perigo: DELETE sem WHERE com esquema, colchete ou aspas', () => {
  barra(['DELETE FROM a.b;', 'delete from [dbo].[cliente];', 'psql -c "delete from clientes"', "psql -c 'delete from a.b'"]);
  passa(['DELETE FROM a.b WHERE id = 1;', 'delete from x\nwhere id = 1;', 'delete from [dbo].[cliente] where id = 1;']);
});
