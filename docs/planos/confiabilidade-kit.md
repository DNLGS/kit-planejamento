# Confiabilidade do kit-agentes
NIVEL: enxuto
OBJETIVO: corrigir defeitos reais da caixa /kit-melhorias e da auditoria de núcleo/adaptadores e blindar com testes de regressão, invariantes e paridade.
FORA: reescrita de adaptadores/opencode/index.ts, catálogo de modelos/Ollama local, reinstalação automática (`node cli.mjs instalar`) e resolução da caixa (`melhorias resolver`).

DECISOES
- Nível enxuto (6 tasks, embora o padrão enxuto sugira até 5 — mantido enxuto por decisão do dossiê) · descartado: nível completo, sem mudança de arquitetura de hooks nem novos contratos externos.
- Zero dependências externas (`LIB: nenhuma`) e compatibilidade Windows (PowerShell 5.1, `windowsHide: true`, casing insensível) e Linux · descartado: libs externas de diff/NLP, proibido pelo `AGENTS.md`.
- Lote 1 paralelo (T-001..T-004 sem ARQ compartilhado), Lote 2 (T-005 depende de T-001 por `nucleo/pacote.mjs`), Lote 3 (T-006 `TIPO: teste` depende de T-001..T-005) · descartado: agrupar `.bak` numa única task, pois criaria conflito de ARQ entre `pacote.mjs`, `escopo.mjs` e `planejador.md`.

CONTRATO
```js
// nucleo/pacote.mjs
export function montar({ cfg, ia, agente, task, tasks, worktree, liberados, cli, nivel, buscaPrevia, rodarPreviaLeitor, consultaLeitor, revisaoPrevia, meta }) // string
export function diffLinhas(rel, antes, depois, { contexto = 3 } = {}) // string

// nucleo/escopo.mjs
export function ehFiltroLineNumberSeguro(bloco) // boolean
export function decidir(ctx) // string | null

// nucleo/melhorias.mjs
export function registrar(cfg, { tipo, texto, alvo, ia, agente }) // boolean
export function listarMelhorias({ projeto }) // Array<{ chave, anteriorInstalacao, ... }>

// nucleo/estado.mjs · adaptadores/antigravity/hook.mjs
export function lerEstado(raiz) // object
export function tratar(e) // object
```

ACEITE
- Dado planejador nuvem com arquivos Windows-1252 grandes e mapa extenso, quando `montar()` roda, então `# WINDOWS-1252` é preservado ou, se cortado por teto pequeno, o aviso não promete decodificação prévia e orienta `FALTA`.
- Dado `Select-String` com `Where-Object` restrito a `$_.LineNumber` ou `-Path a.pas,b.pas` no escopo, quando `decidir()` avalia, então perfis de código passam e qualquer injeção/segredo/perfil `docs` continua bloqueado.
- Dado bloqueios de shell de tasks com `PRONTO` distintos ou sugestões parafraseadas (<2h, mesmo projeto), quando `melhorias` registra/lista, então chaves estabilizam, `--normal` suprime recorrência, duplicatas são evitadas e itens pré-instalação trazem `anteriorInstalacao: true`.
- Dado `TEMP` com `kit-testes-`, `estado.json` corrompido ou `PostToolUse` shell ambíguo no Antigravity, quando executados, então `nucleo.test.mjs` passa, `.corrompido` é salvo e prova `PASSOU` só grava com evidência de sucesso.
- Dado projeto SVN sem Git editado em pontos distantes ou linhas repetidas, quando `diffLinhas()` e `checarDiff()` rodam, então geram hunks `@@` reais, contagem exata e `assinaturasAlteradas` sem falso positivo em `private`.
- Dado suíte final de invariantes e paridade, quando `npm test` roda, então prompts, `windowsHide: true`, zero deps e 6 cenários de paridade `claude`/`antigravity` passam sem regressão.

## Tasks

### T-001: Corrigir truncamento de pacote Windows-1252 no planejador e invariante de corte
- [x] Concluída
- TIPO: api · DEP: nenhuma · RISCO: dados
- OBJ: impedir descarte silencioso do bloco `# WINDOWS-1252` no planejador nuvem e manter o aviso fixo coerente com o corte final
- LIB: nenhuma
- ARQ: nucleo/pacote.mjs · testes/pacote-confiabilidade.test.mjs (novo, teste)
- LER: nucleo/pacote.mjs:250-335 · nucleo/pacote.mjs:430-465 · testes/apoio.mjs
- CONTRATO:
  ```js
  export function montar({ cfg, ia, agente, task, tasks = null, worktree, liberados = [], cli, nivel, buscaPrevia = null, rodarPreviaLeitor = false, consultaLeitor = '', revisaoPrevia = null, meta = null }) // string
  ```
- PADRÃO: copiar estrutura de teste com `projeto()` de testes/apoio.mjs e convenções de nucleo/pacote.mjs:250-335
- FAZER: 1) incluir `'planejador'` em `usaTetoNuvem` (`ia !== 'ollama' && cfg.limites.pacote === 8000`) em `nucleo/pacote.mjs:254-257` 2) para `!agenteTemShell` com `pre` retornado por `trechosAnsi`, inserir `# WINDOWS-1252 (...)` com `partes.unshift(...)` para priorizar sobre `# MAPA` e `# DO OBSIDIAN` 3) adiar a montagem do aviso fixo de `# WINDOWS-1252` (para `!agenteTemShell`) para após o corte de `resto` (considerando o espaço do aviso no cálculo de `cabe`), escrevendo "Os trechos no escopo já foram decodificados acima em UTF-8" somente se `# WINDOWS-1252 (` sobreviver no `resto` final; caso contrário (cortado ou `pre` vazio), avisar explicitamente que o trecho foi cortado pelo teto e orientar `FALTA: <arquivo>:<início>-<fim> — <motivo>` 4) atualizar o aviso `CÓPIA DE SEGURANÇA` (`nucleo/pacote.mjs:440`) para `(git, .kit/base em SVN e "trocar" já guardam)`
- TESTES: planejador nuvem com arquivos Windows-1252 grandes e mapa extenso → recebe `# WINDOWS-1252 (` íntegro e aviso de decodificação · teto pequeno (`limites.pacote: 2200`) que corta o bloco → não contém "já foram decodificados acima" e orienta `FALTA:` · `pre` vazio com arquivo CP1252 fora de faixa → não promete decodificação e orienta `FALTA:` · `ia: 'ollama'` com `limites.pacote: 8000` → respeita teto 8000 (não sobe para `pacoteNuvem`) · agente `programador` → aviso `CÓPIA DE SEGURANÇA` menciona `.kit/base`
- NUNCA: liberar `read_file` para CP1252 ou alterar o teto customizado quando `cfg.limites.pacote !== 8000`
- PRONTO: `node --test testes/pacote-confiabilidade.test.mjs` e `npm test` verdes

### T-002: Liberar filtro numérico seguro de Select-String e múltiplos arquivos em -Path
- [x] Concluída
- TIPO: api · DEP: nenhuma · RISCO: seguranca
- OBJ: aceitar `Where-Object` restrito a faixas de `$_.LineNumber` e `-Path a.pas,b.pas` no escopo sem abrir execução arbitrária
- LIB: nenhuma
- ARQ: nucleo/escopo.mjs · testes/escopo-busca-segura.test.mjs (novo, teste)
- LER: nucleo/escopo.mjs:25-45 · nucleo/escopo.mjs:285-415 · testes/apoio.mjs
- CONTRATO:
  ```js
  export function ehFiltroLineNumberSeguro(bloco) // boolean
  export function decidir(ctx) // string | null
  ```
- PADRÃO: copiar estilo de validadores determinísticos em nucleo/escopo.mjs:285-415 e fixtures de testes/apoio.mjs
- FAZER: 1) exportar `ehFiltroLineNumberSeguro(bloco)` validando token-a-token o conteúdo dentro de `{ ... }`: aceitar somente `(`, `)`, `$_.LineNumber`, operadores `-ge`, `-le`, `-gt`, `-lt`, `-eq`, `-ne`, `-and`, `-or` (case-insensitive) e inteiros `\d+`, exigindo ao menos uma ocorrência de `$_.LineNumber` e parênteses balanceados, recusando qualquer outro caractere ou token (`;`, `|`, `&`, `$(`, backtick, aspas, outras propriedades ou comandos) 2) em `ehBuscaLivreSegura`, remover iterativamente do fim do comando estágios de pipe seguros — tanto `PIPE_LEITURA_SEGURO` quanto `| (Where-Object|where|\?) { <bloco> }` validado por `ehFiltroLineNumberSeguro(bloco)` (permitindo combinações como `| Where-Object { ... } | Select-Object -First 20` ou `Measure-Object`) — mantendo `perfil.le === 'docs'` bloqueado e desdobrando vírgulas em tokens de caminho (fora de `gitGrep`/`FLAG_PADRAO`) ao validar `..`, `~` e caminhos absolutos 3) em `ehBuscaEscopadaSegura` (`select-string`), desdobrar argumento de `-Path`/`-LiteralPath` separado por vírgula (quando sem aspas internas/meta) em múltiplos alvos, rejeitando item vazio e validando cada arquivo individualmente contra escopo (`ler()`), segredo e diretório 4) atualizar `SEM_COPIA` (`nucleo/escopo.mjs:31`) para citar `.kit/base (SVN)`
- TESTES: `ehFiltroLineNumberSeguro` aceita `($_.LineNumber -ge 6477 -and $_.LineNumber -le 7644) -or ($_.LineNumber -ge 11156 -and $_.LineNumber -le 16146)` e recusa vazio, parêntese desbalanceado, sem `$_.LineNumber`, `$_.Line`, `;`, `$(whoami)` e `Invoke-Expression` · `Select-String ... | Where-Object { ... }` e combinado com `| Select-Object -First 20` → `decidir()` devolve `null` para `testador`/`programador` · `Select-String -Path a.pas,b.pas -Pattern "x"` → liberado no escopo e bloqueado com `.env`, item vazio (`a.pas,`), `../fora.pas` ou caminho fora da raiz · `Where-Object` com `Invoke-Expression`, `;`, `$(whoami)`, `$_.Line` ou encadeado `; Test-Path` → bloqueado · perfil `planejador` (`docs`) com `Select-String | Where-Object` → bloqueado · bloqueio de cópia de segurança (`Copy-Item`/`cp`) menciona `.kit/base (SVN)`
- NUNCA: liberar `Where-Object` com scriptblock genérico ou enfraquecer `perigo()` / `comandoTocaSegredo()`
- PRONTO: `node --test testes/escopo-busca-segura.test.mjs` e `npm test` verdes

### T-003: Estabilizar chaves/deduplicação da caixa melhorias e alinhar regra .bak para SVN
- [x] Concluída
- TIPO: api · DEP: nenhuma · RISCO: dados
- OBJ: impedir explosão de chaves em bloqueios de shell, deduplicar sugestões quase idênticas, sinalizar itens pré-instalação e alinhar `planejador.md` para SVN
- LIB: nenhuma
- ARQ: nucleo/melhorias.mjs · textos/agentes/planejador.md · testes/melhorias-dedup.test.mjs (novo, teste)
- LER: nucleo/melhorias.mjs · textos/agentes/planejador.md · testes/apoio.mjs
- CONTRATO:
  ```js
  export function registrar(cfg, { tipo, texto, alvo, ia = '', agente = '' }) // boolean
  export function listarMelhorias({ projeto = '' } = {}) // Array<{ chave, anteriorInstalacao, ... }>
  ```
- PADRÃO: copiar convenções de `nucleo/melhorias.mjs` e testes com `KIT_CASA` isolada via testes/apoio.mjs
- FAZER: 1) em `molde()` (`nucleo/melhorias.mjs:115`), para `bloqueio` (não-sugestão), substituir a lista dinâmica após `só roda, um por vez e sem juntar com outro:` até o ponto final seguinte (`. Saída`, `. Para`, `. Ler`, `.` no fim ou fim da string) por `<comandos>` antes das demais normalizações 2) para `sugestao`, normalizar em `molde()` com `NFD` sem diacríticos, minúsculas, pontuação → espaço e espaços colapsados; em `registrar()`, antes de gravar `sugestao`, verificar sugestões abertas no mesmo `projeto` nas últimas 2h (`RECENTE`) usando similaridade Jaccard sobre tokens normalizados com `>= 4` letras e retornar `false` se `>= 0.65` 3) em `listarMelhorias()`, incluir `anteriorInstalacao: Boolean(desdeInst && Number.isFinite(ts) && ts < desdeInst)` em cada grupo retornado 4) atualizar `textos/agentes/planejador.md:49` esclarecendo que o kit já guarda backup automático (`.kit/base` em SVN sem Git e `trocar`) e que cópia de segurança exigida por convenção do projeto SVN fica com o orquestrador/usuário antes da execução, nunca em `FAZER`, `ARQ` ou `PRONTO`
- TESTES: dois bloqueios de shell com listas de comandos `PRONTO` diferentes (incluindo caminhos com `.mjs`) → geram mesma `chave` · marcar `resolverMelhorias([chave], { normal: true })` → bloqueio da segunda task retorna `false` e não reaparece em `listarMelhorias()` · duas sugestões iguais diferindo só por acento/pontuação → mesma chave · sugestão reformulada com Jaccard >= 0.65 no mesmo projeto em <2h → `registrar()` retorna `false` sem novo grupo · sugestão distinta (Jaccard < 0.65) no mesmo projeto ou igual em projeto diferente → gravada normalmente · item gravado antes de `instalado.json` → `anteriorInstalacao: true`; item posterior → `anteriorInstalacao: false`
- NUNCA: suprimir `tipo === 'erro'` por `--normal` ou por deduplicação de sugestão
- PRONTO: `node --test testes/melhorias-dedup.test.mjs` verde

### T-004: Corrigir teste kit-testes- aninhado, proteger estado.json corrompido e validar prova shell no Antigravity
- [x] Concluída
- TIPO: api · DEP: nenhuma · RISCO: dados
- OBJ: eliminar falso positivo de `kit testar` no próprio repo, preservar cópia diagnóstica de `estado.json` corrompido e bloquear prova `PASSOU` falsa no hook Antigravity
- LIB: nenhuma
- ARQ: testes/nucleo.test.mjs · nucleo/estado.mjs · adaptadores/antigravity/hook.mjs · testes/resiliencia-estado-hook.test.mjs (novo, teste)
- LER: testes/nucleo.test.mjs:1090-1120 · nucleo/estado.mjs · adaptadores/antigravity/hook.mjs:220-270 · testes/apoio.mjs
- CONTRATO:
  ```js
  export function lerEstado(raiz) // object
  export function tratar(e) // object
  ```
- PADRÃO: copiar estilo de `testes/nucleo.test.mjs:1090-1120`, `nucleo/estado.mjs` e `adaptadores/antigravity/hook.mjs:220-270`
- FAZER: 1) em `testes/nucleo.test.mjs:1100`, trocar `/kit-testes-/.test(f)` por `path.basename(String(f)).startsWith('kit-testes-')` 2) em `nucleo/estado.mjs` (`lerEstado`), quando falhar `JSON.parse` na última tentativa (`i === 4`) e `e.code !== 'ENOENT'`, copiar `estado.json` para `estado.json.corrompido` (best-effort em `try/catch`, apenas se existir e `size > 0`) antes de retornar `structuredClone(VAZIO)` 3) em `adaptadores/antigravity/hook.mjs` (`PostToolUse` shell, linhas 237-244), só chamar `registrarProvaComando` quando houver evidência não ambígua de sucesso: extrair `exitCode`/`exit_code` de `e.toolResult`/`e.response` (se presente, exigir numérico `=== 0`), rejeitar `running as a background task`, rejeitar `mExit && Number(mExit[1]) !== 0`, e quando não houver `exitCode === 0` explícito exigir saída textual não vazia diferente de `'[object Object]'` 4) em `nucleo/estado.mjs`, incluir `estado.json.corrompido` em `IGNORAR` e, em `garantirPasta`, acrescentar essa linha ao `.kit/.gitignore` existente quando faltar, sem mexer no resto
- TESTES: simulação com caminho pai contendo `kit-testes-` → `.kit/testes.lock` não casa com o filtro de `basename` e `nucleo.test.mjs` passa · `lerEstado` com JSON corrompido não vazio → cria `.kit/estado.json.corrompido` com conteúdo bruto e devolve estado limpo · `lerEstado` com arquivo ausente (`ENOENT`) ou vazio (0 bytes) → devolve estado limpo sem criar `.corrompido` · Antigravity `PostToolUse` `run_command` com `exited with code 0` ou `toolResult: { exitCode: 0 }` → grava prova em `estado.provas` · com `exited with code 1`, `toolResult: { exitCode: 1 }`, `running as a background task`, `toolResult: {}` vazio ou `toolResult: '[object Object]'` → não grava prova · `garantirPasta` em projeto novo e em projeto com `.kit/.gitignore` antigo → contém `estado.json.corrompido` uma única vez e preserva as linhas existentes
- NUNCA: lançar exceção em `lerEstado` ou gravar prova sem saída/código válidos
- PRONTO: `node --test testes/resiliencia-estado-hook.test.mjs` e `node --test testes/nucleo.test.mjs` verdes

### T-005: Gerar diff por hunks com número de linha em projetos sem Git (SVN)
- [x] Concluída
- TIPO: api · DEP: T-001 · RISCO: baixo
- OBJ: gerar diff unificado com hunks `@@` reais e números de linha em projetos sem Git e usar esses hunks em `coletarDiffSemGit`
- LIB: nenhuma
- ARQ: nucleo/pacote.mjs · nucleo/revisao-rapida.mjs · testes/diff-sem-git.test.mjs (novo, teste)
- LER: nucleo/pacote.mjs:50-100 · nucleo/revisao-rapida.mjs:140-200 · nucleo/revisao-rapida.mjs:330-420 · testes/apoio.mjs
- CONTRATO:
  ```js
  export function diffLinhas(rel, antes, depois, { contexto = 3 } = {}) // string
  ```
- PADRÃO: copiar estilo de `nucleo/pacote.mjs:50-100`, `nucleo/revisao-rapida.mjs:140-200` e testes com `projeto({ git: false })` de testes/apoio.mjs
- FAZER: 1) exportar `diffLinhas(rel, antes, depois, { contexto = 3 } = {})` em `nucleo/pacote.mjs` retornando `''` se `antes === depois`, usando matching por âncoras (linhas únicas comuns em LIS + recorte prefixo/sufixo + LCS em sub-blocos pequenos com fallback linear para trechos enormes), agrupando edições dentro de `2 * contexto` linhas iguais e emitindo cabeçalhos `@@ -linA,qtdA +linB,qtdB @@` com números de linha 1-based reais (suportando `contexto: 0`) 2) em `nucleo/revisao-rapida.mjs` (`coletarDiffSemGit`), importar `diffLinhas` de `./pacote.mjs` e substituir o cálculo por `Set` por `diffLinhas(rel, antes, depois, { contexto: 0 })` mantendo tratamento de arquivos novos e removidos
- TESTES: arquivos idênticos → `diffLinhas` retorna `''` · `.pas` de 2000 linhas sem Git editado nas linhas 15 e 1950 → gera 2 hunks `@@` distintos com números de linha corretos e total < 30 linhas · adição e remoção de linha repetida (`end;`) em projeto sem Git → `checarDiff` contabiliza `+1`/`-1` corretamente · edição em `procedure` `private` de `.pas` sem Git → `assinaturasAlteradas` vazia (sem falso positivo) · edição em `procedure` `public` na seção `interface` de `.pas` sem Git → dispara `assinaturasAlteradas`
- NUNCA: introduzir dependência externa ou algoritmo quadrático O(n²) sem limite que trave em arquivos de 10k linhas
- PRONTO: `node --test testes/diff-sem-git.test.mjs` verde

### T-006: Suíte de invariantes prompt-código, Windows e paridade entre adaptadores
- [ ] Concluída
- TIPO: teste · DEP: T-001, T-002, T-003, T-004, T-005 · RISCO: baixo
- OBJ: garantir por teste automatizado invariantes de prompts, Windows, zero deps, regressões da caixa e paridade entre hooks Claude e Antigravity
- LIB: nenhuma
- ARQ: testes/invariantes-kit.test.mjs (novo, teste) · testes/paridade-adaptadores.test.mjs (novo, teste)
- LER: nucleo/pacote.mjs:250-335 · nucleo/escopo.mjs:285-415 · nucleo/melhorias.mjs · adaptadores/antigravity/hook.mjs:175-340 · adaptadores/claude/hook.mjs · adaptadores/gerar.mjs · textos/agentes/planejador.md · testes/apoio.mjs
- CONTRATO:
  ```js
  // Suíte node:test sem alterações em código de produção (TIPO: teste)
  // Execução: node --test testes/invariantes-kit.test.mjs testes/paridade-adaptadores.test.mjs
  ```
- PADRÃO: copiar estrutura de fixtures e isolamento de testes/apoio.mjs e chamadas a `tratar(e)` de adaptadores/claude/hook.mjs e adaptadores/antigravity/hook.mjs:175-340
- FAZER: 1) criar `testes/invariantes-kit.test.mjs` validando: (a) comandos de consulta/busca documentados em `pacote.mjs` e `textos/agentes/*.md` (`Select-String`, `git grep`, `git diff`, `git ls-files`, `kit ler`, `kit formato`) aceitos por `decidir()` em perfis de código; (b) todos os `textos/agentes/*.md` têm frontmatter `description:` e renderizam em `adaptadores/gerar.mjs` sem sobrar `{{...}}`, e `planejador.md` documenta papel do kit (`.kit/base`/`trocar`) para cópia de segurança em SVN; (c) checagem estática nos `.mjs` de `nucleo/` e `adaptadores/` exigindo `windowsHide: true` em toda chamada `spawn`/`spawnSync`/`execFileSync`/`execSync`; (d) `package.json` sem `dependencies` não vazias; (e) matriz de regressão consolidada dos 5 defeitos corrigidos (T-001..T-005) 2) criar `testes/paridade-adaptadores.test.mjs` rodando os mesmos 6 cenários em `adaptadores/claude/hook.mjs` e `adaptadores/antigravity/hook.mjs`: bloqueio de comando perigoso (`rm -rf` e `Remove-Item -Recurse -Force`), bloqueio de leitura/shell em `.env`, delegação válida com `[kit:<id>]` + pacote vs `programador` sem `TASK:` negado, subagente vinculado (leitura no escopo permitida, escrita fora de `ARQ` negada, edição de teste pelo `programador` em risco alto negada), encerramento gravando `VEREDITO: APROVADO` e colhendo `ANOTAR: kit:`, prova de comando shell (exit 0 grava prova fresca; exit 1 não grava)
- TESTES: invariantes estáticas (prompt↔trava, agentes/placeholders/`planejador.md`, `windowsHide: true`, zero deps) → passam · matriz de regressão consolidada (T-001..T-005: CP1252, `Select-String`, `melhorias`, `estado.json`, diff SVN) → casos de sucesso e bloqueio passam · paridade entre `claude/hook.mjs` e `antigravity/hook.mjs` (6 cenários: perigo, segredo, delegação, escopo/teste, encerramento, prova shell) → comportamento equivalente e bordas bloqueadas em ambos os adaptadores
- NUNCA: modificar código de produção nesta task (`TIPO: teste`) ou gravar fora de `KIT_CASA` / pastas temporárias
- PRONTO: `node --test testes/invariantes-kit.test.mjs testes/paridade-adaptadores.test.mjs` verde
