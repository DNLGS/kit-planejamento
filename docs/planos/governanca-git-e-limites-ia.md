# Governança Git autônoma e limites determinísticos de IA
NIVEL: enxuto
OBJETIVO: conter chamadas excessivas de subagentes LLM por hooks determinísticos, corrigir bugs de worktree/fechamento em lote, tornar a publicação Git 100% autônoma e estabilizar a concorrência da suíte no Windows.
FORA: separação de ambiente / `KIT_CASA` entre dev e produção (adiado), mudanças em `adaptadores/opencode/index.ts` e modo Ollama local.

DECISOES
- Nível enxuto com 4 tasks (T-007 a T-010) em arquivo próprio (<250 linhas) complementando `docs/planos/confiabilidade-kit.md` · descartado: nível completo, pois evolui módulos existentes sem novo serviço externo.
- Zero dependências externas (`LIB: nenhuma`) e compatibilidade Windows (`windowsHide: true`, PowerShell 5.1, casing insensível) e Linux · descartado: dependências externas, proibido em `AGENTS.md`.
- T-007 e T-008 sem sobreposição de `ARQ` (rodam em paralelo); T-009 e T-010 dependem de T-007 (T-009 altera `nucleo/config.mjs` para `mergeSemCi: true` e `publicacao.modo: 'auto'`, além de atualizar `testes/publicar.test.mjs`; T-010 usa `e.delegacoes` em `rodadas --zerar`) · descartado: colocar `mergeSemCi: true` em T-007 sem `testes/publicar.test.mjs`, pois quebraria o teste existente de `mergeSemCi: false`.
- Localizar worktree em `nucleo/despacho.mjs` via helper local simples (`.worktrees/<id>` e legado `wt-<proj>-<id>`) · descartado: importar de `nucleo/paralelo.mjs`, pois criaria ciclo (`paralelo.mjs` já importa `registrarEdicao` de `despacho.mjs`).
- `RISCO: seguranca` restrito a T-007 e T-009 (hooks de trava/escopo/publicação Git); T-008 e T-010 em `RISCO: baixo` · descartado: inflar risco de fluxo interno/infra.

CONTRATO
```js
// nucleo/despacho.mjs · nucleo/tarefas.mjs
export function preparar(pedido) // { prompt } | { negar }
export const semTestador = (t, cfg = null) // boolean

// nucleo/paralelo.mjs · nucleo/fechar.mjs
export function criar(cfg, id) // string
export function integrar(cfg, id, { forcar = '', sessao } = {}) // string
export function fecharLote(cfg, opcoes = {}) // object

// nucleo/publicar.mjs · nucleo/escopo.mjs
export function publicar(cfg, { titulo = '', sessao, gh, glab, pausa = 5000 } = {}) // string
export function decidir(ctx) // string | null
```

ACEITE
- Dado delegação dispensável (`testador` em risco baixo, `revisor` já aprovado/aprovado sem LLM/com bloqueante em `checar-diff`) ou orçamento excedido, quando `preparar()` roda, então o hook nega antes de abrir LLM e auto-resolve worktree única (ou bloqueia lote misto com worktree aberta).
- Dado branch órfã `kit/T-xxx` sem commits extras, checkout sem identidade git configurada ou lote com worktrees distintas, quando `criar()`, `integrar()` e `fecharLote()` rodam, então a branch órfã é limpa, o commit usa identidade fallback, o revisor é instruído por worktree com `PASTA:` e `publicar()` roda mesmo com commits só vindos de `integrar()`.
- Dado publicação em modo `'pr'`/`'auto'` sem CI (`mergeSemCi` default `true`) ou modo `'direto'`, quando `publicar()` roda com suíte verde e sem segredos, então o código é publicado sem revisão manual; pipes seguros com `Select-Object LineNumber, Line` e `| Select-String` passam em `decidir()` mantendo injeções e perfil `docs` bloqueados.
- Dado suíte no Windows e CLI `rodadas --zerar` / `melhorias`, quando executados, então `npm test` usa `--test-concurrency=4`, `rodadas --zerar` limpa `delegacoes`, `melhorias anotar` duplicado não falha e `melhorias` marca itens `pré-instalação`.

## Tasks

### T-007: Travas determinísticas (hooks) contra chamadas exageradas da IA e auto-resolução de worktree
- [x] Concluída
- TIPO: api · DEP: nenhuma · RISCO: seguranca
- OBJ: bloquear delegações redundantes ou excessivas de `testador`/`revisor` via hooks determinísticos e resolver worktree automaticamente
- LIB: nenhuma
- ARQ: nucleo/despacho.mjs · nucleo/config.mjs · nucleo/tarefas.mjs · nucleo/andamento.mjs · cli.mjs · testes/limites-chamadas-ia.test.mjs (novo, teste)
- LER: nucleo/despacho.mjs:50-185 · nucleo/config.mjs · nucleo/tarefas.mjs · nucleo/andamento.mjs · cli.mjs:310-345 · testes/apoio.mjs
- CONTRATO:
  ```js
  export function preparar(pedido) // { prompt } | { negar }
  export const semTestador = (t, cfg = null) // boolean
  ```
- PADRÃO: copiar estilo de nucleo/despacho.mjs:50-185, nucleo/tarefas.mjs e fixtures com `projeto()` de testes/apoio.mjs
- FAZER: 1) em `nucleo/config.mjs` (`PADRAO`), adicionar em `limites` `maxDelegacoesPorTask: 6`, `maxTestadorPorTask: 2`, `maxRevisorPorTask: 3`; adicionar em `execucao` `tddIntegradoAltoRisco: false` 2) em `nucleo/tarefas.mjs` (`semTestador`), respeitar `exec.tddIntegradoAltoRisco === true` para tasks de risco alto quando `exec.perfil !== 'rigoroso'` e a task não traz `TDD: separado`, mantendo o comportamento atual para risco baixo 3) em `nucleo/despacho.mjs` (`prepararPedido`): (a) gate de `testador`: se `perfil.base === 'testador' && task && semTestador(task, cfg)`, negar orientando delegar direto ao `programador` (TDD integrado); (b) auto-resolução de worktree e bloqueio de lote misto: criar helper local `pastaWorktree(cfg, id)` (checando legado `wt-${path.basename(cfg.principal)}-${id}` no pai de `cfg.principal` e `.worktrees/${id}`) sem importar módulo de worktree; se `!worktree && tasksLote.length === 1 && task` e existir worktree ativa, preencher `worktree` automaticamente; se `perfil.base === 'revisor' && tasksLote.length > 1` e alguma task do lote tiver worktree aberta ou houver pastas distintas, negar antes de abrir LLM orientando revisar cada worktree com `PASTA:` ou integrar antes; (c) gate de `revisor` (para `perfil.base === 'revisor' && tasksLote.length`): se todas já têm `estado.vereditos[t.id]?.revisor?.veredito === 'APROVADO'` e nenhum arquivo em `estado.sujo` pertencente ao checkout/worktree alvo tem timestamp maior que o `quando` do veredito, negar orientando seguir para `fechar`; quando `revisaoPrevia` rodar (`ia !== 'ollama'`) e `!revisaoPrevia.ok` com bloqueante real de escopo/segurança (`revisaoPrevia.arquivosForaArq.length > 0` ou bloqueante de segredo/cópia `.bak`/config de lint), negar devolvendo os `bloqueantes` sem abrir LLM (não negar só por `nenhuma alteração encontrada`); se `revisaoPrevia.ok && !revisaoPrevia.precisaRevisorLlm` e (`tasksLote.length === 1 && revisaoDispensavel(task, cfg)` OU (`tasksLote.every((t) => revisaoDispensavel(t, cfg))` e `['nunca', 'sem-llm'].includes(cfg.execucao?.revisaoBaixoRisco)`)), rodar `checarDiff` com `gravarEstado: true` para gravar a aprovação sem LLM no estado e negar avisando que já foi aprovada pelo `checar-diff` e pode seguir para `fechar`; (d) orçamento por task (`estado.delegacoes[id]`): para delegação com `id` e `perfil.base` em `testador`/`programador`/`revisor`, antes de delegar negar se `maxTestadorPorTask > 0 && perfil.base === 'testador' && (cont.testador || 0) >= maxTestadorPorTask`, ou `maxRevisorPorTask > 0 && perfil.base === 'revisor' && (cont.revisor || 0) >= maxRevisorPorTask`, ou `maxDelegacoesPorTask > 0 && (cont.total || 0) >= maxDelegacoesPorTask` (orientando `CRITICO:` ou `${cli || 'kit'} rodadas ${id} --zerar`); ao delegar com sucesso, incrementar `e.delegacoes[id].total` e `e.delegacoes[id][perfil.base]` dentro de `atualizar()` 4) em `nucleo/andamento.mjs` (`concluir` e `desfazer`), remover `x.delegacoes[id]` quando `x.delegacoes` existir 5) em `cli.mjs` (`rodadas --zerar`), remover também `e.delegacoes[t]` quando `e.delegacoes` existir 6) em `pastaWorktree`, só devolver pasta que seja worktree deste projeto (tem `.git` e `mesmo(raizPrincipal(pasta), cfg.principal)`); pasta órfã é ignorada
- TESTES: chamar `testador` em task `RISCO: baixo` → negado orientando `programador`; com `TDD: separado` → permitido · `execucao.tddIntegradoAltoRisco: true` em `RISCO: fiscal` → `semTestador()` retorna `true` e bloqueia `testador`, exceto com `TDD: separado` ou `execucao.perfil: 'rigoroso'` · chamar `revisor` em task `RISCO: baixo` com diff pequeno sem quebra de assinatura → negado e `revisoesRapidas` gravada como aprovada sem LLM · chamar `revisor` com arquivo fora de `ARQ` (`!revisaoPrevia.ok`) → negado com o bloqueante sem abrir LLM · chamar `revisor` após `APROVADO` sem edição posterior → negado orientando `fechar`; após edição posterior em `sujo` → não cai no bloqueio de já aprovada · atingir `maxTestadorPorTask` (2), `maxRevisorPorTask` (3) ou `maxDelegacoesPorTask` (6) → negado sem incrementar; `concluir()` e `desfazer()` limpam `delegacoes[id]` · `revisor` em task única com worktree `.worktrees/T-012` aberta sem `PASTA:` → resolve worktree automaticamente; `revisor` em lote com worktree aberta → negado antes de abrir LLM · limite atingido (motivo `limite de`) → `cli.mjs rodadas <id> --zerar` → delegação permitida · pasta `.worktrees/<id>` que não é worktree → ignorada (sem `worktree` automática e sem negar lote)
- NUNCA: importar `nucleo/paralelo.mjs` em `nucleo/despacho.mjs` (import circular) ou enfraquecer travas de segurança/escopo existentes
- PRONTO: `node --test testes/limites-chamadas-ia.test.mjs` verde

### T-008: Corrigir bugs de worktree e fechamento em lote com publicação integrada
- [ ] Concluída
- TIPO: api · DEP: nenhuma · RISCO: baixo
- OBJ: corrigir branch órfã e identidade git em worktrees, separar instrução de revisor por worktree e integrar publicação automática em `fecharLote`
- LIB: nenhuma
- ARQ: nucleo/paralelo.mjs · nucleo/fechar.mjs · testes/worktree-fechar.test.mjs (novo, teste)
- LER: nucleo/paralelo.mjs · nucleo/fechar.mjs · testes/apoio.mjs
- CONTRATO:
  ```js
  export function criar(cfg, id) // string
  export function integrar(cfg, id, { forcar = '', sessao } = {}) // string
  export function fecharLote(cfg, opcoes = {}) // object
  ```
- PADRÃO: copiar estilo de nucleo/paralelo.mjs, nucleo/fechar.mjs e fixtures com `projeto({ git: true })` de testes/apoio.mjs
- FAZER: 1) em `nucleo/paralelo.mjs` (`criar`), executar `git(cfg.principal, 'worktree', 'prune')` antes de checar `branch --list`; calcular `destino = pastaDe(cfg, id)` antes da checagem; se `branch(id)` existir, `!fs.existsSync(destino)` e `git(cfg.principal, 'rev-list', '--count', 'HEAD..' + branch(id)) === '0'`, apagar a branch órfã com `git(cfg.principal, 'branch', '-D', branch(id))` e prosseguir criando a worktree 2) em `nucleo/paralelo.mjs` (`integrar`), antes de integrar/cherry-pick verificar em `cfg.principal` se há `MERGE_HEAD` ou `CHERRY_PICK_HEAD` pendente (via `rev-parse -q --verify`) e falhar com mensagem clara; no `git commit` dentro da worktree, aplicar fallback de identidade (`-c user.name=kit-agentes -c user.email=kit-agentes@localhost`) quando `GIT_AUTHOR_IDENT` ou `GIT_COMMITTER_IDENT` não estiverem configurados 3) em `nucleo/fechar.mjs` (`fecharLote`): (a) quando `precisamRevisor.length > 0` e houver pastas distintas (`new Set(precisamRevisor.map((x) => x.pasta)).size > 1`) ou mais de um item com alguma `pasta` preenchida, não sugerir 1 único revisor em lote — listar delegação separada por item com `TASK: <id>` e `PASTA: <pasta>` (omitindo `PASTA:` só quando `x.pasta` for vazio), mantendo a instrução de 1 revisor único apenas quando todas estão no mesmo checkout; (b) na etapa 7, quando `!semCommits && temGit(cfg.raiz)`, manter o commit quando `commitMsg` for informado e rodar `publicar(cfg, { titulo: publicarTitulo || commitMsg, sessao })` sempre que `publicarTitulo` for passado OU (`commitMsg && cfg.publicarAoConcluir === true`), inclusive quando `selecionados` estiver vazio mas houver commits integrados pendentes na branch
- TESTES: `criar()` com branch órfã `kit/T-xxx` sem pasta e sem commits extras → remove a branch e cria worktree · `criar()` com branch órfã contendo commit não integrado → lança erro preservando branch e commit · `integrar()` sem `user.name`/`user.email` git globais → commita e integra normalmente · `integrar()` com `MERGE_HEAD` ou `CHERRY_PICK_HEAD` preso no principal → falha com mensagem clara antes do cherry-pick · `fecharLote()` com 2 worktrees precisando revisor → emite delegações separadas com `TASK:` e `PASTA:` · `fecharLote()` com 2 tasks no mesmo checkout precisando revisor → mantém instrução de 1 único revisor em lote · `fecharLote()` com commit vindo só de `integrar()` (`selecionados` vazio), `commitMsg` e `publicarAoConcluir: true` → chama `publicar()` e inclui `PUBLICAR:` na saída
- NUNCA: apagar branch órfã com commits não integrados (`HEAD..branch > 0`) ou rodar `git push` em remoto real nos testes
- PRONTO: `node --test testes/worktree-fechar.test.mjs` verde

### T-009: Publicação Git 100% autônoma (sem revisão manual de PR), pipes seguros do SgMat e critério objetivo de RISCO
- [ ] Concluída
- TIPO: api · DEP: T-007 · RISCO: seguranca
- OBJ: tornar publicação Git 100% autônoma (PR com merge automático ou push direto), aceitar pipes seguros com vírgula+espaço/`Select-String` no escopo e definir critério objetivo de `RISCO`
- LIB: nenhuma
- ARQ: nucleo/config.mjs · nucleo/publicar.mjs · nucleo/escopo.mjs · textos/agentes/planejador.md · testes/publicar.test.mjs (teste) · testes/publicar-autonomo.test.mjs (novo, teste)
- LER: nucleo/config.mjs · nucleo/publicar.mjs · nucleo/escopo.mjs:285-350 · textos/agentes/planejador.md · testes/publicar.test.mjs · testes/apoio.mjs
- CONTRATO:
  ```js
  export function publicar(cfg, { titulo = '', sessao, gh, glab, pausa = 5000 } = {}) // string
  export function decidir(ctx) // string | null
  ```
- PADRÃO: copiar estilo de nucleo/publicar.mjs, nucleo/escopo.mjs:285-350 e fixtures de testes/apoio.mjs
- FAZER: 1) em `nucleo/config.mjs` (`PADRAO`), mudar `mergeSemCi` para `true` e definir `publicacao: { estrategia: 'auto', provedor: 'auto', modo: 'auto' }`; atualizar `testes/publicar.test.mjs:157-170` para passar explicitamente `mergeSemCi: false` no caso de PR aberto sem CI e confirmar que o padrão (`mergeSemCi: true`) faz merge automático 2) em `nucleo/publicar.mjs` (`publicar`): (a) ler `const modo = String(cfg.publicacao?.modo || 'auto').toLowerCase()` (`'auto' | 'pr' | 'direto'`); (b) no modo `'direto'`, pular `gh`/`glab`, detectar branch base (`atual` se não detached, senão `refs/remotes/origin/HEAD` sem prefixo `origin/`, senão `'main'`), fazer `fetch` + checar `MERGE_HEAD` + `merge --no-edit` quando `HEAD..origin/<base>` > 0 (registrando edições via `registrarEdicao`), exigir `faltaVerde(cfg)` vazio (exceto `soDocs`), rodar todas as checagens de segredos (arquivos `ehSegredo` e `segredosNoTexto` nos acréscimos de cada commit), executar `git push origin HEAD:refs/heads/${base}` (sem `--force`) e atualizar o checkout; (c) nos modos `'pr'` e `'auto'`, tratar `mergeSemCi` com default efetivo `cfg.mergeSemCi !== false` (deixar PR/MR aberto sem merge apenas quando `cfg.mergeSemCi === false` explicitamente) nos fluxos GitHub e GitLab, mantendo remoção da branch temporária e `atualizarCheckout` sem `--admin` nem `--force` 3) em `nucleo/escopo.mjs`: (a) em `PIPE_LEITURA_SEGURO`, aceitar espaços opcionais após vírgula em propriedades de `Select-Object` (`Select-Object LineNumber, Line` e `-Property LineNumber, Line`); (b) em `ehBuscaLivreSegura`, aceitar estágio final `| Select-String ...` validado por função dedicada aceitando apenas flags seguras (`-Pattern`, `-SimpleMatch`, `-CaseSensitive`, `-NotMatch`, `-Context`, `-AllMatches`, `-List`, `-Quiet`, `-Raw`, `-NoEmphasis`, incluindo `:$true`/`$false`), contagens numéricas em `-Context` e literais seguros (sem `-Path`/`-LiteralPath`, sem `$`, backtick, `;`, `|`, `&`, `<`, `>`, `(`, `)`, `{`, `}` fora de aspas simples literais), mantendo `perfil.le === 'docs'` bloqueado 4) em `textos/agentes/planejador.md`, acrescentar critério objetivo de `RISCO`: `baixo` por padrão (UI, CLI, refatoração, relatório somente-leitura, utilitários e testes); `dados` apenas para persistência crítica, migração de banco ou risco real de perda/corrupção de dados do cliente; `fiscal`/`dinheiro`/`seguranca` apenas quando toca cálculo fiscal/financeiro ou autenticação/permissão/travas
- TESTES: `publicar()` em modo `'pr'` sem CI com `mergeSemCi` omitido ou `true` → faz merge automático e atualiza checkout; com `mergeSemCi: false` → mantém PR aberto sem merge · `publicar()` em modo `'direto'` com remote bare local e suíte verde → faz push na branch base sem chamar `gh`/`glab` e atualiza checkout · `publicar()` em modo `'direto'` sem suíte verde ou com segredo no commit → lança erro bloqueando o push · `decidir()` para `Select-String -Path src/cte.mjs -Pattern "emitir" | Select-Object LineNumber, Line` e `Select-Object -Property LineNumber, Line` → `null` · `decidir()` para `git grep -n "foo" | Select-String -Pattern "bar"` e encadeado com `| Select-Object -First 5` → `null` · `decidir()` para `git grep "foo" | Select-String "bar"; rm -rf .`, `git grep "foo" | Select-String "$(whoami)"`, `git grep "foo" | Select-String -Path .env "x"` ou perfil `planejador` → bloqueado · `textos/agentes/planejador.md` documenta critério objetivo de `RISCO: baixo` vs `dados`/`fiscal`/`dinheiro`/`seguranca`
- NUNCA: usar `gh pr merge --admin`, `git push --force`, ou pular `faltaVerde()` / varredura de segredos em modo `'direto'`
- PRONTO: `node --test testes/publicar-autonomo.test.mjs` verde

### T-010: Estabilizar concorrência da suíte no Windows e atualizar rodadas/melhorias na CLI
- [ ] Concluída
- TIPO: infra · DEP: T-007 · RISCO: baixo
- OBJ: limitar concorrência da suíte no Windows para evitar `ETIMEDOUT` e atualizar `rodadas --zerar` e `melhorias` na CLI
- LIB: nenhuma
- ARQ: package.json · cli.mjs · testes/concorrencia-e-rodadas.test.mjs (novo, teste)
- LER: package.json · cli.mjs:315-345 · cli.mjs:465-490 · testes/apoio.mjs
- CONTRATO:
  ```js
  // package.json: scripts "test" e "test:rapido"
  // CLI: node cli.mjs rodadas T-012 --zerar · node cli.mjs melhorias · node cli.mjs melhorias anotar "texto"
  ```
- PADRÃO: copiar estilo de cli.mjs:315-345, cli.mjs:465-490 e fixtures com `projeto()` de testes/apoio.mjs
- FAZER: 1) em `package.json`, atualizar `"test"` para `"node --test --test-concurrency=4 \"testes/*.test.mjs\""` e adicionar `"test:rapido": "node --test --test-concurrency=4 testes/seguranca.test.mjs testes/trava.test.mjs testes/pacote-confiabilidade.test.mjs testes/escopo-busca-segura.test.mjs testes/melhorias-dedup.test.mjs testes/resiliencia-estado-hook.test.mjs testes/limites-chamadas-ia.test.mjs"` 2) em `cli.mjs:324` (`rodadas --zerar`), limpar também `if (e.delegacoes) delete e.delegacoes[t]` 3) em `cli.mjs:472` (`melhorias anotar`), quando `registrar()` retornar `false` (duplicata recente ou item `--normal`), responder `return dizer('já havia registro equivalente na caixa')` sem lançar erro 4) em `cli.mjs:482` (`melhorias`), incluir `g.anteriorInstalacao && 'pré-instalação'` no cabeçalho do grupo listado
- TESTES: `package.json` define `--test-concurrency=4` em `scripts.test`, define `scripts['test:rapido']` e não tem `dependencies` · `node cli.mjs rodadas T-012 --zerar` remove `rodadas`, `reprocessos`, `iniciados` e `delegacoes` de `T-012` em `estado.json` · `node cli.mjs melhorias anotar "sugestao duplicada"` repetido em <2h → sai com código 0 e imprime `já havia registro equivalente na caixa` · `node cli.mjs melhorias` com item anterior a `instalado.json` → imprime `pré-instalação` no cabeçalho; item posterior não imprime `pré-instalação`
- NUNCA: adicionar dependência externa em `package.json`
- PRONTO: `node --test testes/concorrencia-e-rodadas.test.mjs` verde
