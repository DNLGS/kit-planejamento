---
description: Prepara o projeto para o kit - detecta stack, comandos, AGENTS.md e config.
argumentos: "[pasta dos documentos]"
so_usuario: true
---
ESTADO
!`{{KIT}} andamento`

META: `.kit/config.json` correto + `AGENTS.md` curto + `doutor` verde.

1. `.claude/sdd.json` existe → rode `{{KIT}} migrar --simular`; sem erro, rode `{{KIT}} migrar` sem pedir OK.
   Senão → `{{KIT}} iniciar $ARGUMENTS` (cria `.kit/config.json` e `.kit/.gitignore`; não sobrescreve. Se for cópia **SVN** sem `.git`, cria automaticamente um repositório **git local** com `.git/info/exclude` ignorando `.svn/`, binários e segredos, `core.autocrlf=false` e `publicarAoConcluir: false`, para liberar `git diff`, `git grep`, commits locais e worktrees sem tocar no SVN).
2. Comandos: ache em manifesto, scripts, CI, README. Preencha `comandos` (test, testReport, lint, build, format, coverage, run).
   - format: só se formatar 1 arquivo por vez com `{file}` (ex.: `npx prettier --write {file}`). Nunca ponha script do projeto inteiro (como `npm run format` ou `prettier --write .`), pois reformataria docs e agentes a cada edição.
   - testReport: gera JUnit XML em `{dir}`. Ex.: `npx vitest run --reporter=junit --outputFile={dir}/r.xml` · `dotnet test --logger "junit;LogFilePath={dir}/r.xml"` · `pytest --junitxml={dir}/r.xml` · `node --test --test-reporter=junit --test-reporter-destination={dir}/r.xml`. Só se a ferramenta já estiver instalada.
   - Vitest ou Jest: exclua `.worktrees/` na config do runner (o kit cria ali as worktrees das tasks em paralelo).
   - Rode cada um uma vez. Não funcionou → deixe vazio e diga.
   - `build`: deixe vazio se `{{KIT}} compilar` já acha sozinho (script `build` do package.json, .NET, Delphi com um `.dproj` na raiz). Rode-o uma vez para provar. Monorepo ou caso especial → preencha com um comando que só compila; nunca script que publica.
   - `comandosExtras`: se o projeto ou especialidade exigir comando fixo extra (ex.: consulta em container/ferramenta da área), libere por papel/agente em `.kit/config.json` (ex.: `{ "programador-emissor": ["..."], "revisor": ["..."] }`).
3. AGENTS.md: até 200 linhas, modelo abaixo. Já existe → acrescente só o que falta.
   CLAUDE.md: só `@AGENTS.md`. CLAUDE.md com conteúdo → mova para AGENTS.md (guarde cópia `CLAUDE.md.bak`) e deixe só `@AGENTS.md`.
4. Projeto com código e sem docs: peça ao leitor um mapa por módulo (entrada, regra, dados, integração, risco). Não gere SPEC do legado inteiro: documente o módulo quando for mexer nele.
5. Pasta vazia: sugira `/novo` (entrevista guiada para projeto do zero) ou `/planejar`. Não crie esqueleto antes da arquitetura aprovada.
6. ESTADO diz que há aprendizados fora do Obsidian → `{{KIT}} conhecimento migrar` (copia; não apaga nada).
7. `{{KIT}} doutor`. Mostre o resultado.

MODELO AGENTS.md
```
# <projeto>
<o que é, para quem, 1 linha>
STACK: <linguagem versão · framework · banco>
COMANDOS: test `...` · build `...` · rodar `...`
ESTRUTURA: <pasta — o que tem, 1 linha cada>
PADROES: <só o que o código não mostra>
NUNCA: <o que quebra produção>
DOCS: <docsDir>/ (regras: CONSTITUTION.md, se existir)
```

FIM: o que foi criado · comandos que funcionaram e os que não · próximo: `/configurar` ou `/planejar`.
