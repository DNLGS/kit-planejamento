# Defeitos achados no teste de estresse
NIVEL: enxuto
OBJETIVO: fechar três defeitos reproduzidos em 01/01/2027 numa instalação isolada do kit.
FORA: `procurar` (8,7 s só com 4.000 arquivos; 0,4 s em projeto pequeno) · opção abreviada do git (`--outp`): git 2.56.1 recusa · `checar-diff` lento: só com commit de milhares de arquivos.

DECISOES
- Opção perigosa é conferida palavra por palavra, sem aspas nem barra invertida, como `gitGrepAbrePrograma` · descartado: exceção para o valor de `-e`, porque `rg -e -e "--pre=node"` passaria. Procurar o texto literal "--pre" fica pela ferramenta Grep
- `validar` recebe a lista de tasks já lida · descartado: cache por data e tamanho, porque trocar `[ ]` por `[x]` não muda o tamanho do arquivo
- T-019 e T-020 em risco baixo: não mexem em trava nem em publicação
- `-c` fica fora de `temOpcaoPerigosa` e segue testado só em `ehBuscaLivreSegura` · motivo: `rg -c foo a.pas` (contagem) e `npm test -c Release` passam hoje, e `-c` do git só vale antes do subcomando
- Aspa escapada (\") e aspa curva do PowerShell também escondem a opção: entram na conferência
- `porId` só tem task não arquivada, e a primeira do ID vence, como `acharTask` · motivo: a saída do `validar` não pode mudar

ACEITE
- dado `rg "--pre=node" foo`, quando um subagente pede, então a trava nega (hoje executa o programa)
- dado o 1º arquivo de `git status` modificado e em ARQ, quando `fechar --commit`, então ele entra no commit
- dado 1.000 tasks em 20 planos, quando `validar`, então responde em cerca de 1 s (hoje 19 s), com a mesma saída

## Tasks
### T-018: Barrar opção perigosa escrita entre aspas
- [x] Concluída
- TIPO: api · DEP: nenhuma · RISCO: seguranca
- OBJ: negar ao subagente opção que executa programa ou grava arquivo, mesmo com aspas ou barra invertida no meio
- LIB: nenhuma
- ARQ: nucleo/escopo.mjs · testes/escopo-busca-segura.test.mjs (teste)
- LER: nucleo/escopo.mjs:285-300 · nucleo/escopo.mjs:355-445 · nucleo/escopo.mjs:560-600 · testes/escopo-busca-segura.test.mjs · testes/apoio.mjs
- CONTRATO:
  ```js
  function temOpcaoPerigosa(cmd) // boolean; usada em ehBuscaLivreSegura e ehBuscaEscopadaSegura
  export function decidir(ctx) // assinatura igual; devolve o motivo da negativa ou null
  ```
- PADRÃO: copiar estilo de `gitGrepAbrePrograma`, em nucleo/escopo.mjs
- FAZER:
  1) `temOpcaoPerigosa(cmd)`: verdadeiro se `BUSCA_PERIGOSA` ou `FLAG_O` casa no comando como veio, ou se alguma palavra casa depois de tirar aspas (retas e curvas ‘’‚‛“”„) e barras (`\` já chega como `/`). Separar as palavras com a mesma expressão de `gitGrepAbrePrograma`. Havendo aspa escapada (`/[\\/]["']/`), a divisão em palavras não é confiável: testar também o comando inteiro sem aspas nem barras
  2) por palavra, a opção tem de estar no começo dela: `"foo --output bar"` é texto, não opção
  3) `-O` vale também colado ao valor (`-Oarquivo`)
  4) `ehBuscaLivreSegura` usa a função no lugar de `BUSCA_PERIGOSA` e `FLAG_O`, e mantém `GIT_CONFIG_FLAG`; `ehBuscaEscopadaSegura` usa no lugar de `BUSCA_PERIGOSA`
  5) em `rodar`, a rota dos comandos de PRONTO e comandosExtras aceita complemento (`c` + espaço + resto) só se `aspaEscapadaEscondePipe(bruto)` for falso e o resto não tiver opção perigosa, nem for `git grep` com `gitGrepAbrePrograma(cmd)` verdadeiro; comando idêntico ao liberado continua passando
- TESTES: revisor com `rg "--pre=node" foo` → negado · `rg --pr"e"=node foo` → negado · `rg --pr\e=node foo` → negado · `rg "--pre" node foo` → negado · `git diff "--output=x.txt"` → negado · `git diff "--output" x.txt` → negado · `git diff "--no-index" a b` → negado · `git diff "--ext-diff"` → negado · `git diff -Oordem` e `git diff "-Oordem"` → negados · `git grep foo` em PRONTO e pedido `git grep foo \' | node \'` → negado · `git grep foo` em PRONTO e pedido idêntico → passa · `git diff`, `rg foo`, `git log -1 -p` → passam · `rg -o foo` → passa · `rg \" "--pre=node" \"` e `rg “--pre=node” foo` → negados · `git grep foo` em PRONTO e pedido `git grep foo -nOnode` → negado · `git grep foo` em PRONTO e pedido `git grep foo "--output=x"` → negado · planejador com `rg -c foo a.pas`, arquivo que ele pode ler → passa, como hoje · `npm test` liberado e pedido `npm test -c Release` → passa, como hoje
- NUNCA: enfraquecer teste ou trava existente · executar os comandos perigosos no teste: só chamar `decidir`
- PRONTO: `node --test testes/escopo-busca-segura.test.mjs` e `npm test` verdes

### T-019: Não perder o primeiro arquivo no commit do fechar
- [x] Concluída
- TIPO: api · DEP: nenhuma · RISCO: baixo
- OBJ: `fechar --commit` incluir todo arquivo de ARQ modificado, inclusive o primeiro da lista do git
- LIB: nenhuma
- ARQ: nucleo/fechar.mjs · testes/worktree-fechar.test.mjs (teste)
- LER: nucleo/fechar.mjs:1-45 · testes/worktree-fechar.test.mjs:1-120 · testes/apoio.mjs
- CONTRATO:
  ```js
  function arquivosParaCommit(cfg, tasks) // { selecionados, paraAdd, ignorados }, sem mudança
  ```
- PADRÃO: copiar estilo de nucleo/fechar.mjs
- FAZER:
  1) causa: `git()` termina em `.trim()`, que come o espaço inicial de ` M a.mjs`; `linha.slice(3)` devolve então `.mjs`
  2) `git()` passa a usar `.trimEnd()` no lugar de `.trim()`; nada mais muda
- TESTES: projeto git com `a.mjs` e `src/b.mjs` já no commit, os dois em ARQ e modificados sem `git add`; `fecharLote` com `commitMsg` → `git show --name-only` traz `a.mjs` e `src/b.mjs`, e o relatório não tem `FORA DO COMMIT` · arquivo modificado fora de ARQ → continua fora do commit, com o nome completo no relatório
- NUNCA: usar `git add -A`
- PRONTO: `node --test testes/worktree-fechar.test.mjs` verde

### T-020: Ler os planos uma vez só no validar
- [x] Concluída
- TIPO: api · DEP: nenhuma · RISCO: baixo
- OBJ: `validar` sem task, o aviso por plano e `doutor` lerem os planos uma vez, não uma vez por task
- LIB: nenhuma
- ARQ: nucleo/tarefas.mjs · cli.mjs · testes/vigia.test.mjs (teste)
- LER: nucleo/tarefas.mjs:88-105 · nucleo/tarefas.mjs:236-294 · cli.mjs:122-151 · cli.mjs:194-212 · cli.mjs:958-968 · testes/vigia.test.mjs:1-60 · testes/apoio.mjs
- CONTRATO:
  ```js
  export function validar(cfg, t, { todas = listarTasks(cfg, { arquivadas: true }) } = {}) // string[]; sem o 3º argumento, igual a hoje
  ```
- PADRÃO: copiar estilo de nucleo/tarefas.mjs
- FAZER:
  1) em `validar`, tirar a leitura interna de `todas`, que vira o valor padrão do parâmetro
  2) montar `porId`, `Map` de ID para task, só com as não arquivadas (`x.arquivo` fora de `docsDir/arquivo`) e com a primeira de cada ID vencendo, e, em `criadoAntes`, trocar `acharTask(cfg, d)` por `porId.get(d)`
  3) em `cli.mjs`, cada laço que chama `validar(c, t)` lê `const todas = listarTasks(c, { arquivadas: true })` uma vez antes do laço e passa `{ todas }`
- TESTES: `validar(cfg, t, { todas })` devolve o mesmo que `validar(cfg, t)` em task com DEP que cria o arquivo de LER · DEP inexistente → mesmo problema nos dois · com `todas` informado e os planos apagados do disco → mesma resposta, prova de que não relê · DEP só no arquivo morto, com o arquivo de LER inexistente → `LER ...: não existe`, como hoje
- NUNCA: guardar cache entre chamadas · mudar texto de problema
- PRONTO: `node --test testes/vigia.test.mjs` verde
