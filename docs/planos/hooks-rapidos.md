# Hooks rápidos, servidor local e OpenRouter confiável
NIVEL: enxuto — evolui módulos existentes, sem serviço externo nem dependência. Alternativa: completo, se o servidor passar a atender outra máquina.
OBJETIVO: cortar o tempo que cada ferramenta espera pelo kit, sem afrouxar trava, e fazer a prova de shell e os avisos chegarem de verdade no Antigravity e o agente que roda por OpenRouter ou IA local não aceitar resposta quebrada.
FORA: reescrever em outra linguagem · migrar para MCP · mudar `adaptadores/opencode/index.ts` (já roda dentro do OpenCode, sem abrir processo) · publicar o servidor fora de 127.0.0.1.

## Evidência (2026-12-31, Windows 10, 2 núcleos, CPU em 100%: compare as linhas, não o valor absoluto)

| Caminho | Mediana |
|---|---|
| Claude hoje: Git Bash + node | 2279 ms |
| Claude: node direto (`args`) | 1302 ms |
| Claude: node direto + imports enxutos | 1171 ms |
| Claude: HTTP para processo vivo | 21 ms |
| Antigravity hoje: cmd + node | 2029 ms |
| Antigravity: cmd + node + imports enxutos | 1428 ms |
| Antigravity: cmd + curl para processo vivo | 999 ms |

Sondas com as CLIs reais desta máquina:
- Claude Code 2.1.352: `type: "http"` em 127.0.0.1 funciona, com cabeçalho fixo. `$CLAUDE_PROJECT_DIR` no cabeçalho chega VAZIO, mesmo em `allowedEnvVars`. `args` funciona com espaço e acento. Servidor fora do ar + `onFailure: "block"` → ferramenta bloqueada com `ECONNREFUSED`.
- Antigravity 1.6.6: NÃO aceita hook HTTP. O log diz `unsupported hook type: "http"` e o `hooks.json` INTEIRO é descartado: uma entrada http desliga todas as travas do arquivo.
- Antigravity 1.6.6: `PostToolUse` recebe `result` (texto `Command exited with code N.\n\nCommand output:\n...`) e `error` (`""` mesmo com código 1). Resposta `injectSteps` nesse evento é recusada (`failed to unmarshal`); `overwriteResult` funciona e o modelo lê.
- Antigravity: falha do hook (código diferente de 0, tempo, JSON inválido) LIBERA a ferramenta (documentação oficial). No Windows roda por `cmd /c`.

Sondas do agente local com provedor OpenAI-compatible (`chamarOpenAI` contra servidor de mentira, formatos de erro da documentação do OpenRouter):
- Erro dentro de um HTTP 200 → o kit aceita como resposta vazia com `stop`.
- Erro no meio do streaming (painel aberto) → o kit aceita o texto pela metade (`done_reason: 'error'`); por partes, isso vira código cortado.
- HTTP 429 → falha na hora, sem esperar. O erro sai sem `status`, e `podeTrocarParaFallback` decide por `status`: 404, 500 e 503 desses provedores só acionam o modelo reserva se o texto do erro tiver certas palavras (`not found`, `timeout`...).
- `pensar` não é enviado e `reasoning_details` é descartado entre chamadas de ferramenta; a documentação pede devolver sem alterar.
- Já certo: URL com `/v1`, modelo com duas barras, `:free` e custo real por `usage.cost`, que hoje vem sem pedir.

## O que muda em cada forma de usar

| Uso | Passa por hook? | Tasks que valem |
|---|---|---|
| Claude Code e Antigravity | sim, a cada ferramenta | T-011 a T-015 |
| `kit local` com Ollama ou servidor na máquina | não: as travas rodam no mesmo processo. Só o comando que o abre passa | T-016 na espera e no erro, se o provedor for `openai` (llama.cpp, LM Studio, vLLM) |
| `kit local` com OpenRouter | igual ao Ollama | T-016 |
| OpenCode com modelo do OpenRouter ou local | não abre processo: o plugin já roda dentro dele | nenhuma |

## DECISOES
- Claude usa hook HTTP; Antigravity usa `curl.exe` do Windows falando com o mesmo servidor · descartado: HTTP nos dois, porque o Antigravity descarta o arquivo.
- Servidor nasce DESLIGADO; liga com `kit servidor ligar`, desliga com `kit servidor desligar` · descartado: ligado por padrão, porque um defeito pararia todas as ferramentas de todos os projetos.
- Servidor fora do ar no Claude bloqueia (`onFailure: "block"`) e os hooks de comando (`SessionStart`, `UserPromptSubmit`, `Stop`, `SubagentStop`) o religam · descartado: `continue`, porque soltaria a trava do subagente.
- Servidor fora do ar no Antigravity cai no node direto. O curl já consumiu a entrada: essa única chamada é negada com pedido de repetição · descartado: ping antes de cada chamada, porque dobra os processos.
- Só evento leve roda dentro do servidor; o resto vai para um `node hook.mjs` filho, assíncrono · descartado: tudo no servidor, porque o núcleo é síncrono (`spawnSync`, `Atomics.wait`) e uma suíte travaria todas as sessões.
- Pasta do projeto vem de um arquivo por sessão, gravado pelos hooks de comando · descartado: cabeçalho com variável, que chega vazio.
- OpenRouter continua como provedor nomeado em `local.provedores`, que já existe · descartado: adaptador próprio, porque a API é a mesma do OpenAI-compatible.
- Preferências do OpenRouter (`provider`, `models`) entram por um campo livre `corpo` no provedor · descartado: uma opção do kit para cada campo.
- O kit NÃO liga `data_collection: 'deny'` sozinho: isso pode deixar modelo `:free` sem provedor. Fica no exemplo de configuração, para o usuário decidir.
- `pensar` só vai para o OpenRouter se estiver declarado no próprio provedor · descartado: herdar o padrão do Ollama (`['programar']`), que aumentaria o gasto sem ninguém pedir.
- `NODE_COMPILE_CACHE` ficou fora: não melhorou em duas medições.
- ASSUMIDO: 12 h sem uso encerram o servidor. O próximo pedido do usuário religa.

## CONTRATO
```js
// nucleo/ias.mjs
export function detectarIa(preferida = '') // string
export function verificarIa(ia, { executar = spawnSync } = {}) // void

// nucleo/servidor-hooks.mjs — arquivos em INSTALADO(): servidor.json { ativo, porta, token } · servidor.on { pid, desde } · curl-hook.cfg · sessoes/<id>
export function lerServidor() // { ativo, porta, token } ou null
export function registrarSessao(sessao, projeto) // void
export function projetoDaSessao(sessao) // string, '' se não houver
export function ehLeve(ia, e, cfg) // boolean
export async function iniciarServidor({ ociosoMs = 12 * 3600e3 } = {}) // { porta, fechar }
export async function garantirServidor({ esperaMs = 5000 } = {}) // 'desligado' | 'vivo' | 'voltou' | 'falhou'
export async function pararServidor({ suave = false } = {}) // boolean

// adaptadores/claude/hook.mjs · adaptadores/antigravity/hook.mjs
export function tratar(e, { projeto = '' } = {}) // resposta ou null
export function falhar(e, erro) // resposta da IA para erro interno, ou null

// nucleo/provedor-local.mjs
export async function chamarOpenAI(pedido) // resposta normalizada; lança Error com { status, tipo }
```

## ACEITE
- Dado o Claude com o servidor desligado, quando uma leitura roda, então só o PreToolUse abre processo e nenhum passa pelo Git Bash.
- Dado o Antigravity, quando `npm test` termina com código 0, então a prova é gravada e o encerramento não repete a suíte.
- Dado o servidor ligado, quando ele cai no meio da sessão, então nenhuma ferramenta de subagente passa sem conferência, e a sessão volta sozinha.
- Dado o kit reinstalado, quando chega o próximo evento, então vale o código novo.
- Dado o OpenRouter com limite estourado ou provedor fora do ar, quando o agente local roda, então ele espera o tempo pedido, troca para o modelo reserva ou para com o motivo claro; nunca grava resposta pela metade.

ORDEM: T-011, T-012, T-013 e T-016 em paralelo (sem arquivo em comum) → T-014 → T-015. T-015 divide `cli.mjs` com a T-010: não rode as duas juntas.

## Tasks

### T-011: Tirar o executor autônomo e o Ollama do carregamento dos hooks
- [x] Concluída
- TIPO: infra · DEP: nenhuma · RISCO: baixo
- OBJ: o hook do Claude e o do Antigravity deixam de carregar `rodar.mjs` e tudo que ele puxa (41 → 30 módulos, 647 → 402 KB no protótipo)
- LIB: nenhuma
- ARQ: nucleo/ias.mjs (novo) · nucleo/estado.mjs · nucleo/rodar.mjs · nucleo/andamento.mjs · nucleo/sessao.mjs · testes/hook-enxuto.test.mjs (novo, teste)
- LER: nucleo/rodar.mjs:1-60 · nucleo/rodar.mjs:145-206 · nucleo/andamento.mjs:1-20 · nucleo/sessao.mjs:1-20 · nucleo/estado.mjs:1-20 · adaptadores/claude/hook.mjs:1-15 · adaptadores/antigravity/hook.mjs:1-20
- CONTRATO:
  ```js
  // nucleo/ias.mjs
  export function detectarIa(preferida = '') // string
  export function verificarIa(ia, { executar = spawnSync } = {}) // void
  // nucleo/estado.mjs
  export function lerPendencias(raiz) // array
  ```
- PADRÃO: copiar estilo de nucleo/estado.mjs:1-20
- FAZER: 1) mover `detectarIa` e `verificarIa` de `nucleo/rodar.mjs` para `nucleo/ias.mjs`, sem mudar o corpo 2) mover `lerPendencias` para `nucleo/estado.mjs` 3) em `nucleo/rodar.mjs`, importar os três para uso próprio e reexportar com os mesmos nomes: `cli.mjs`, `painel.mjs` e os testes continuam importando de lá 4) `nucleo/andamento.mjs` importa `lerPendencias` de `./estado.mjs`; `nucleo/sessao.mjs` importa `detectarIa` e `verificarIa` de `./ias.mjs`
- TESTES: seguir os `import`/`export ... from` relativos a partir de cada hook.mjs → o conjunto não contém `rodar.mjs`, `local.mjs`, `partes.mjs`, `corrigir.mjs`, `pesquisa.mjs` nem `autocorrigir.mjs` · `rodar.mjs` continua exportando `detectarIa`, `verificarIa` e `lerPendencias`, e são as mesmas funções dos módulos novos · `lerPendencias` sem arquivo → `[]`; com JSON inválido → `[]`
- NUNCA: `nucleo/estado.mjs` importar outro módulo do kit
- PRONTO: `node --test testes/hook-enxuto.test.mjs` e `npm test` verdes

### T-012: Hooks do Claude sem Git Bash e sem disparo depois de leitura
- [x] Concluída
- TIPO: infra · DEP: nenhuma · RISCO: seguranca
- OBJ: `settings.json` chama o node direto por `args`, e o PostToolUse só dispara nas ferramentas em que o kit faz algo
- LIB: nenhuma
- ARQ: adaptadores/instalador.mjs · testes/hooks-claude.test.mjs (novo, teste)
- LER: adaptadores/instalador.mjs:1-50 · adaptadores/instalador.mjs:78-160 · adaptadores/claude/hook.mjs:149-230 · testes/adaptadores.test.mjs:1-125 · testes/apoio.mjs
- CONTRATO:
  ```js
  export function ajustarSettings(s, instalar) // settings novo
  // entrada gerada: { type: 'command', command: 'node', args: ['C:/Users/x/.kit-agentes/adaptadores/claude/hook.mjs'], timeout }
  ```
- PADRÃO: copiar estilo de adaptadores/instalador.mjs:30-45 e a função `casa` de testes/adaptadores.test.mjs:12-40
- FAZER: 1) em `ajustarSettings`, trocar a string única por `command: 'node'` + `args: [caminho com barra normal]` nos seis eventos 2) no PostToolUse, gerar `matcher: 'Bash|PowerShell|Edit|MultiEdit|NotebookEdit|Write|Agent|Task'` 3) PreToolUse continua SEM matcher: toda ferramenta de subagente passa pela trava 4) `doKit` continua achando a entrada antiga (string) e a nova (`args`), para reinstalar sem duplicar
- TESTES: instalar em casa temporária com acento → os seis eventos têm `command === 'node'` e `args[0]` é um arquivo que existe · PreToolUse sem `matcher`; PostToolUse casa Bash, PowerShell, Edit, Write, Agent e Task, e não casa Read, Grep nem Glob · settings com a entrada antiga `node "<...>/.kit-agentes/..."` → depois de instalar há uma entrada do kit por evento, e o hook do usuário fica intacto · rodar `command` + `args` de verdade, sem shell, com `rm -rf x` na entrada → resposta `deny` · `remover` → settings igual ao original
- NUNCA: pôr matcher no PreToolUse
- PRONTO: `node --test testes/hooks-claude.test.mjs` e `npm test` verdes

### T-013: Antigravity: prova de shell, avisos e MCP pelo contrato real
- [x] Concluída
- TIPO: api · DEP: nenhuma · RISCO: seguranca
- OBJ: gravar a prova de teste/build do shell, entregar os avisos do kit ao modelo e barrar ferramenta MCP em subagente no Antigravity 1.6.6
- LIB: nenhuma
- ARQ: adaptadores/antigravity/hook.mjs · adaptadores/gerar.mjs · testes/hooks-antigravity.test.mjs (novo, teste) · testes/adaptadores.test.mjs (teste) · testes/melhorias-ecc.test.mjs (teste)
- LER: adaptadores/antigravity/hook.mjs:15-32 · adaptadores/antigravity/hook.mjs:180-275 · adaptadores/gerar.mjs:86-104 · nucleo/vigia.mjs:55-100 · nucleo/escopo.mjs:552-572 · testes/resiliencia-estado-hook.test.mjs · testes/adaptadores.test.mjs:1-40 · testes/adaptadores.test.mjs:674-692 · testes/melhorias-ecc.test.mjs:175-200 · testes/apoio.mjs
- CONTRATO:
  ```js
  // entrada PostToolUse real: { hookEventName, toolCall: { id, name, args }, stepIdx, result: 'Command exited with code 0.\n\nCommand output:\n...', error: '' }
  // saída PostToolUse: {} ou { overwriteResult: result + '\n\n[kit] ' + aviso }
  ```
- PADRÃO: copiar estilo de adaptadores/antigravity/hook.mjs:180-275 e o auxiliar `postShell` de testes/resiliencia-estado-hook.test.mjs
- FAZER: 1) em `hooksAntigravity`, incluir `run_command` no matcher do PostToolUse 2) no PostToolUse de shell, ler `e.result` antes dos campos atuais, que continuam aceitos. Vale só o cabeçalho `Command exited with code N` no começo do texto: `N` diferente de 0, comando em segundo plano ou texto sem código → sem prova 3) no PostToolUse, trocar `injetar(...)` por `overwriteResult` com o `result` original inteiro + linha em branco + `[kit] <aviso>`. `injetar` continua em SessionStart e PreInvocation 4) em `ACAO`, mapear `call_mcp_tool`, `list_resources` e `read_resource` para `mcp` 5) ajustar as duas asserções que esperavam `injectSteps` no PostToolUse
- TESTES: `result: 'Command exited with code 0.\n\nCommand output:\nok'` com o comando de teste da config → prova gravada · código 1 com `error: ''` → sem prova · código 1 cuja saída contém o texto `exited with code 0` → sem prova · `result` vazio ou só texto sem código → sem prova · documento de 410 linhas editado → `overwriteResult` começa com o `result` original e termina com o aviso, sem `injectSteps` · sem aviso → `{}` · matcher gerado contém `run_command` · subagente chamando `call_mcp_tool` → `deny`; orquestrador → `{}`
- NUNCA: devolver `injectSteps` no PostToolUse · apagar ou cortar o `result` original
- PRONTO: `node --test testes/hooks-antigravity.test.mjs` e `npm test` verdes

### T-014: Servidor local de hooks
- [ ] Concluída
- TIPO: api · DEP: T-011, T-013 · RISCO: seguranca
- OBJ: um processo em 127.0.0.1 que responde aos hooks do Claude e do Antigravity com as mesmas regras, sem travar com trabalho demorado
- LIB: nenhuma (`node:http`, `node:child_process`, `fetch` nativo)
- ARQ: nucleo/servidor-hooks.mjs (novo) · adaptadores/claude/hook.mjs · adaptadores/antigravity/hook.mjs · testes/servidor-hooks.test.mjs (novo, teste)
- LER: adaptadores/claude/hook.mjs:100-245 · adaptadores/antigravity/hook.mjs:155-344 · nucleo/painel.mjs:150-200 · nucleo/painel.mjs:285-345 · nucleo/estado.mjs · nucleo/config.mjs:1-12 · nucleo/melhorias.mjs:85-135 · testes/apoio.mjs
- CONTRATO:
  ```js
  export function lerServidor() // { ativo, porta, token } ou null
  export function registrarSessao(sessao, projeto) // void
  export function projetoDaSessao(sessao) // string
  export function ehLeve(ia, e, cfg) // boolean
  export async function iniciarServidor({ ociosoMs = 12 * 3600e3 } = {}) // { porta, fechar }
  export async function garantirServidor({ esperaMs = 5000 } = {}) // 'desligado' | 'vivo' | 'voltou' | 'falhou'
  export async function pararServidor({ suave = false } = {}) // boolean
  // rotas: GET /saude · POST /claude · POST /antigravity · POST /parar
  ```
- PADRÃO: copiar estilo de nucleo/painel.mjs:285-345 (servidor, token e erro com status)
- FAZER:
  1) nos dois hook.mjs, extrair o `catch` do bloco principal para `falhar(e, erro)` e aceitar `tratar(e, { projeto })`; no Claude, `projeto` vem antes de `CLAUDE_PROJECT_DIR` e de `e.cwd`
  2) segurança: escuta só em 127.0.0.1; exige `x-kit-token` (`timingSafeEqual`) em toda rota; recusa `Host` diferente de `127.0.0.1:<porta>` e qualquer pedido com `Origin`; corpo até 50 MB
  3) `ehLeve` é lista do que pode rodar dentro do servidor: PreToolUse que não delega e, se for subagente, já vinculado em `lerEstado(...).agentes`; PostToolUse que não seja Agent, Task nem `send_message`, e que não vá formatar na hora (`formatarEmLote === false` com `comandos.format`); PreInvocation com `invocationNum` diferente de 0. Todo o resto → `execFile` assíncrono de `node <hook.mjs da IA>` com a mesma entrada, `windowsHide: true` e `CLAUDE_PROJECT_DIR` do projeto
  4) projeto do Claude: `projetoDaSessao(session_id)`; sem registro → usa `e.cwd`, e se houver `agent_id` nega no PreToolUse pedindo nova mensagem do usuário
  5) erro em `tratar` → responde `falhar(e, erro)` com status 200. Exceção fora de pedido → `registrarErro`, apaga `servidor.on` e encerra
  6) grava `servidor.on` só depois de escutar; apaga ao sair se o pid for o dele. Porta ocupada → encerra calado
  7) guarda o `mtime` de `instalado.json` ao subir; mudou → atende este pedido pelo filho (código novo) e encerra em seguida
  8) `garantirServidor`: desligado em `servidor.json` → `'desligado'`; responde `/saude` → `'vivo'`; senão abre `node nucleo/servidor-hooks.mjs` com `detached`, `stdio: 'ignore'`, `windowsHide: true`, `cwd` em `INSTALADO()` e ambiente SEM `CLAUDE*`, `ANTIGRAVITY*`, `OPENCODE*` e sem chaves (`*_API_KEY`, `*_TOKEN`): o servidor não chama modelo nenhum. Espera `/saude`
  9) bloco principal do Claude: SessionStart e UserPromptSubmit chamam `registrarSessao` e `garantirServidor`; Stop e SubagentStop chamam `garantirServidor`. No Stop, `'voltou'` → `decision: 'block'` pedindo para repetir a ferramenta bloqueada, se houve, ou encerrar
  10) bloco principal do Antigravity: SessionStart e PreInvocation com `invocationNum` 0 chamam `garantirServidor`. Entrada vazia (o curl já a consumiu) com `process.argv[2] === 'PreToolUse'` → `deny` pedindo para repetir a mesma chamada; apaga `servidor.on` se `/saude` não responder
  11) importar `node:http` e os hook.mjs só dentro de `iniciarServidor`: o hook direto não paga por eles
- TESTES: sem token, token errado, com `Origin` ou `Host` estranho → 403 · mesma entrada em `tratar` e em `POST /claude` → mesma resposta (leitura liberada, `rm -rf x` negado, `.env` negado); idem `/antigravity` · delegação de 2 s no filho não atrasa um PreToolUse leve além de 1 s · `CLAUDE_PROJECT_DIR` de outro projeto no ambiente de quem abriu não afeta a resposta · subagente sem sessão registrada → `deny` · erro interno em subagente → `deny`; no principal → `{}` · tocar `instalado.json` → responde e depois encerra · dois `garantirServidor` ao mesmo tempo → um só servidor · `servidor.on` de pid morto → `'voltou'` · hook do Antigravity com entrada vazia: `PreToolUse` → `deny`, `Stop` → `{ decision: 'allow' }` · `ociosoMs` curto → encerra e apaga `servidor.on`
- NUNCA: rodar suíte, build, `preparar` ou `encerrar` dentro do processo do servidor · encerrar processo por PID lido de arquivo · escutar fora de 127.0.0.1 · gravar o token em log ou atividade
- PRONTO: `node --test testes/servidor-hooks.test.mjs` e `npm test` verdes

### T-015: Ligar e desligar o servidor nas duas IAs
- [ ] Concluída
- TIPO: infra · DEP: T-012, T-013, T-014 · RISCO: seguranca
- OBJ: `kit servidor ligar|desligar|estado` troca os hooks do Claude para HTTP e os do Antigravity para curl, com volta segura ao modo direto
- LIB: nenhuma · `curl.exe` do sistema (Windows 10 1803 ou mais novo)
- ARQ: adaptadores/instalador.mjs · adaptadores/gerar.mjs · adaptadores/antigravity/hook.cmd (novo) · adaptadores/antigravity/hook.sh (novo) · cli.mjs · testes/servidor-ligar.test.mjs (novo, teste)
- LER: adaptadores/instalador.mjs · adaptadores/gerar.mjs:86-104 · cli.mjs:20-110 · cli.mjs:895-935 · cli.mjs:985-1079 · nucleo/servidor-hooks.mjs · testes/adaptadores.test.mjs:1-125 · testes/apoio.mjs
- CONTRATO:
  ```js
  export function ajustarSettings(s, instalar, servidor = null) // servidor: { porta, token } quando ativo
  // Claude ligado — PreToolUse: { type: 'http', url: `http://127.0.0.1:${porta}/claude`, timeout: 30, onFailure: 'block', headers: { 'x-kit-token': token } }
  // Claude ligado — PostToolUse: igual, com o matcher da T-012, timeout 90 e sem onFailure. Os outros eventos seguem em command + args
  // Antigravity sempre — PreToolUse, PostToolUse, PreInvocation: call "C:/Users/x/.kit-agentes/adaptadores/antigravity/hook.cmd" PreToolUse 25
  ```
- ESQUELETO:
  ```bat
  @if exist "%~dp0..\..\servidor.on" "%SystemRoot%\System32\curl.exe" -m %2 -K "%~dp0..\..\curl-hook.cfg" && exit /b 0
  @node "%~dp0hook.mjs" %1
  ```
- PADRÃO: copiar estilo de adaptadores/instalador.mjs e do comando `painel` em cli.mjs:985-1005
- FAZER:
  1) `ligar`: com o Claude instalado, exigir `claude --version` 2.1.295 ou mais novo (antes disso `onFailure` não existe e a trava soltaria); escolher porta livre a partir de 4790; reaproveitar o token ou criar com `randomBytes`; gravar `servidor.json` e `curl-hook.cfg` (`url`, `header`, `data-binary = "@-"`, `silent`, `fail`, `noproxy = "*"`); `garantirServidor`; só com o servidor respondendo trocar o `settings.json`. Falhou → tudo volta ao modo direto
  2) `desligar`: primeiro o `settings.json` volta ao modo direto, depois `ativo: false`, apaga `servidor.on` e chama `pararServidor({ suave: true })` (atende sessão aberta até 30 min sem pedido). Avisar para reabrir as sessões do Claude
  3) `estado`: ligado ou não, porta, pid, desde quando, responde ou não. `doutor` ganha a mesma linha e falha se está ligado e não responde
  4) `doKit` reconhece também a entrada http do kit (url `http://127.0.0.1:<porta>/claude` com cabeçalho `x-kit-token`): sem isso, reinstalar duplica e `remover` deixa todas as ferramentas bloqueadas
  5) `instalar` mantém o modo atual e, no fim, para e religa o servidor; `remover` desliga e apaga `servidor.json`, `servidor.on`, `curl-hook.cfg` e `sessoes/`
  6) `hooksAntigravity`: no Windows, `call "...hook.cmd" <evento> <segundos>`; nos outros, `sh "...hook.sh" <evento> <segundos>`, com a mesma lógica. SessionStart e Stop continuam em node direto. Segundos = timeout do evento menos 5
  7) `settings.json` com `allowedHttpHookUrls` que não cobre a url do kit → `ligar` recusa e diz o que incluir
- TESTES: ligar em casa temporária → PreToolUse http com `onFailure: 'block'`, PostToolUse http com matcher, quatro eventos em `args`; hook do usuário intacto · instalar duas vezes ligado → uma entrada do kit por evento · desligar → settings igual ao do modo direto · remover ligado → settings igual ao original e nenhum arquivo do servidor sobrando · versão 2.1.294 → recusa e não muda nada · servidor que não sobe → settings continua no modo direto · `hooks.json` do Antigravity só tem `type: 'command'`, ligado ou não · no Windows, rodar o comando gerado por `cmd /d /s /c`, em pasta com espaço e acento: servidor vivo → resposta do servidor; `servidor.on` ausente → node direto com a mesma resposta; servidor morto com `servidor.on` presente → `deny`, e a chamada seguinte já responde pelo node · fora do Windows, o mesmo com `hook.sh` · `doutor` ligado sem servidor → FALHA
- NUNCA: escrever `type: 'http'` no `hooks.json` do Antigravity · trocar o `settings.json` antes de o servidor responder · ligar sozinho no `instalar`
- PRONTO: `node --test testes/servidor-ligar.test.mjs` e `npm test` verdes

### T-016: OpenRouter e servidores OpenAI-compatible sem resposta quebrada
- [x] Concluída
- TIPO: api · DEP: nenhuma · RISCO: baixo
- OBJ: o agente local reconhece erro escondido em HTTP 200, espera o limite de uso, aciona o modelo reserva e preserva o raciocínio entre chamadas de ferramenta
- LIB: nenhuma · API do OpenRouter: https://openrouter.ai/docs/api_reference/errors-and-debugging.md · https://openrouter.ai/docs/guides/best-practices/reasoning-tokens.md
- ARQ: nucleo/provedor-local.mjs · nucleo/local.mjs · testes/openrouter.test.mjs (novo, teste)
- LER: nucleo/provedor-local.mjs · nucleo/local.mjs:1005-1112 · nucleo/local.mjs:1240-1250 · nucleo/local.mjs:1322-1336 · nucleo/local.mjs:1655-1675 · testes/provedor-openai.test.mjs:1-90 · testes/provedor-openai.test.mjs:217-280 · testes/apoio.mjs
- CONTRATO:
  ```js
  export async function chamarOpenAI(pedido) // resposta normalizada; lança Error com { status: 429, tipo: 'rate_limit_exceeded' }
  // local.provedores.openrouter: { url: 'https://openrouter.ai/api/v1', apiKeyEnv: 'OPENROUTER_API_KEY', contexto: 65536, porPartes: false, pensar: ['programar'], corpo: { provider: { data_collection: 'deny' } } }
  ```
- PADRÃO: copiar estilo de nucleo/provedor-local.mjs e o teste do OpenRouter em testes/provedor-openai.test.mjs:217-280
- FAZER:
  1) todo erro de `chamarOpenAI` leva `status` e `tipo` (`error.metadata.error_type`, se vier): assim `podeTrocarParaFallback` passa a valer para esses provedores
  2) HTTP 200 com `error` no topo, `choices[0].error` ou `finish_reason: 'error'` → lançar o erro, nunca devolver o texto parcial. No streaming, guardar o `error` do evento e lançar no fim
  3) 408, 429, 502 e 503 → até 2 novas tentativas. Espera: `Retry-After` (segundos), senão `X-RateLimit-Reset` (milissegundos desde 1970), senão 2 s e 8 s. Espera acima de 60 s → não espera: lança dizendo a hora em que libera. Tudo dentro do `timeoutMs` do pedido
  4) `podeTrocarParaFallback` aceita também 402, 408, 429 e 502. 401 e 403 → para na hora, com mensagem que cita o NOME da variável da chave, nunca o valor
  5) OpenRouter = host `openrouter.ai` ou provedor chamado `openrouter`. Só nele: `reasoning: { enabled: true }` quando o próprio provedor declara `pensar` e ele vale para o papel, sem `formato`; e `reasoning_details` guardado na resposta e devolvido igual na mensagem do assistente em `usarFerramentas`. No streaming, juntar os blocos na ordem em que chegam (ASSUMIDO: a documentação lida não mostra a junção; conferir no aceite 6)
  6) `corpo` do provedor é juntado ao pedido, mas não troca `model`, `messages`, `tools` nem `stream`
- TESTES: 200 com `error` no topo → lança com `status` 502 · streaming com texto parcial e depois `error` → lança, e nada do texto parcial é gravado · 429 com `Retry-After: 1` e depois 200 → responde certo com 2 pedidos · 429 com `X-RateLimit-Reset` daqui a 1 h → lança sem esperar e diz a hora · 503 três vezes com reserva configurado → responde o reserva · 402 com reserva → responde o reserva; sem reserva → erro cita falta de crédito · 401 → 1 pedido só, erro cita `OPENROUTER_API_KEY` e não contém o valor · `corpo.provider` chega no pedido e `corpo.model` é ignorado · `reasoning_details` volta idêntico no segundo pedido; provedor comum não recebe `reasoning` nem `reasoning_details` · provedor sem `pensar` próprio → pedido sem `reasoning` · Ollama: pedido igual ao de antes
- NUNCA: escrever o valor da chave em log, atividade ou erro · mudar o pedido enviado ao Ollama
- PRONTO: `node --test testes/openrouter.test.mjs` e `npm test` verdes

## Aceite na máquina (orquestrador, depois do merge)
1. `node cli.mjs instalar` a partir do checkout principal e `node cli.mjs doutor` sem FALHA. A instalação atual é de 30/12 14:22, anterior às T-003, T-004, T-007 e T-008.
2. Modo direto: `claude -p` lendo um arquivo e `agy -p` rodando o comando de teste num projeto com kit → prova gravada em `.kit/estado.json`.
3. `kit servidor ligar`; repetir o passo 2; encerrar o servidor no meio e conferir que a trava segurou e a sessão voltou.
4. Repetir a medição da tabela, com a máquina ociosa e com carga, e atualizar a Evidência.
5. Documentar `kit servidor` e o exemplo de `openrouter` da T-016 em `README.md` e `COMO-USAR.md` e gravar no Obsidian: hook http derruba o `hooks.json` do Antigravity, e `$CLAUDE_PROJECT_DIR` chega vazio no cabeçalho.
6. Com `OPENROUTER_API_KEY` definida pelo usuário: `kit local ligar` e uma task pequena em modelo barato do OpenRouter, com o painel aberto e fechado; conferir custo em `kit custo`. Repetir com o Ollama ligado. Em 31/12 nenhum dos dois estava disponível na sessão: a variável não existia e a porta 11434 não respondia.

## Riscos
- PostToolUse perdido quando o servidor cai entre o Pre e o Post: a edição não fica registrada e o encerramento pode não pedir teste. Janela de milissegundos; o PreToolUse seguinte já bloqueia.
- O Windows pode encerrar o servidor junto com o aplicativo que o abriu. Os hooks de comando religam; conferir no aceite 3.
- O servidor ocupa memória de um processo node enquanto estiver ligado.
