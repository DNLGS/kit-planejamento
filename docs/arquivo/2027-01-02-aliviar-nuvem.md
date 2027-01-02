# Aliviar a nuvem: revisor, contexto e custo
NIVEL: enxuto
OBJETIVO: gastar menos na nuvem onde a medição de 28/12/2026 a 01/01/2027 mostrou o peso: sessão principal (65%) e revisor.
FORA: trocar o modelo da sessão aberta pelo usuário · custo da sessão principal no Antigravity e no OpenCode · passar revisão ou planejamento para o agente local.

DECISOES
- Papel novo e opcional `revisar.leve`; sem ele, nada muda · descartado: agente `revisor-leve`, duplicaria texto e perfil
- Risco `dados` vai para o leve e fiscal, dinheiro e segurança ficam no forte (pedido do usuário)
- Segunda rodada = task que já tem veredito do revisor · descartado: `rodadas`, que também conta suíte reprovada
- Custo da sessão principal lido das transcrições na hora · descartado: gravar no `Stop`, não teria histórico e mudaria o teto do `rodar`

ACEITE
- dado `revisar.leve` definido, quando a task é de risco dados ou já foi revisada, então o revisor abre com o modelo leve
- dada uma sessão com 100 mil tokens, quando roda uma ferramenta, então o aviso sugere conversa nova ou `/compact`
- dado `custo` sem task, quando há transcrição do projeto, então aparece a sessão principal por modelo

## Tasks
### T-033: Escolher o modelo do revisor pelo risco
- [x] Concluída
- TIPO: api · DEP: nenhuma · RISCO: baixo
- OBJ: abrir o revisor com `revisar.leve` fora de fiscal, dinheiro e segurança, e na segunda rodada
- LIB: nenhuma
- ARQ: nucleo/tarefas.mjs · nucleo/despacho.mjs · nucleo/config.mjs · adaptadores/claude/hook.mjs · adaptadores/antigravity/hook.mjs · adaptadores/modelos.mjs · cli.mjs · textos/comandos/configurar.md · textos/comandos/configurar-global.md · testes/revisor-leve.test.mjs (novo, teste)
- LER: nucleo/despacho.mjs:95-285 · nucleo/tarefas.mjs:138-166 · testes/apoio.mjs
- CONTRATO:
  ```js
  export const revisaoLeve = (tasks, estado) // boolean
  export function preparar(pedido) // { prompt, modelo? } ou { negar }
  ```
- PADRÃO: copiar estilo de nucleo/tarefas.mjs:138-166
- FAZER: 1) `revisaoLeve`: há task e todas têm veredito do revisor ou risco fora de fiscal, dinheiro e segurança 2) `preparar` devolve `modelo` quando é revisor, `revisaoLeve` e `cfg.ias[ia]['revisar.leve']` existe 3) hook do Claude passa `model` (apelido) e `effort`; o do Antigravity usa o modelo no lugar do papel `revisar` 4) `configurar` aceita o papel e a tabela mostra "usa o de revisar" quando vazio 5) OpenCode recusa o papel: lá o modelo é fixo no agente
- TESTES: risco dados → leve · risco fiscal, dinheiro e seguranca → sem modelo · fiscal já revisada → leve · lote com uma fiscal nova → sem modelo · sem task → sem modelo · sem `revisar.leve` → sem modelo · programador → sem modelo · hook do Claude → model e effort · hook do Antigravity → Model leve · configurar opencode → recusa
- NUNCA: mudar quem precisa de revisão
- PRONTO: `node --test testes/revisor-leve.test.mjs` verde

### T-034: Avisar contexto alto em 100 mil tokens
- [x] Concluída
- TIPO: api · DEP: T-033 · RISCO: baixo
- OBJ: avisar mais cedo e sugerir conversa nova quando a próxima task é outro assunto
- LIB: nenhuma
- ARQ: nucleo/config.mjs · nucleo/eventos.mjs · testes/melhorias-ecc.test.mjs (teste)
- LER: nucleo/eventos.mjs:226-254
- CONTRATO:
  ```js
  export function verificarPressaoContexto(cfg, { sessao, tokens }) // texto ou null
  ```
- PADRÃO: copiar estilo de nucleo/eventos.mjs:226-254
- FAZER: 1) padrão `alertaContexto` de 150000 para 100000, também no valor de reserva 2) texto: outro assunto → conversa nova; mesmo assunto → `/compact`
- TESTES: config padrão com 99 mil → nada · com 100 mil → aviso com "conversa nova" e `/compact`
- NUNCA: mudar o degrau de repetição
- PRONTO: `node --test testes/melhorias-ecc.test.mjs` verde

### T-035: Mostrar a sessão principal no custo
- [x] Concluída
- TIPO: api · DEP: T-033 · RISCO: baixo
- OBJ: somar tokens e custo das conversas do Claude Code do projeto, que hoje não aparecem
- LIB: nenhuma
- ARQ: nucleo/custo-sessao.mjs (novo) · cli.mjs · testes/custo-sessao.test.mjs (novo, teste)
- LER: nucleo/custo.mjs:50-84 · nucleo/atividade.mjs:60-76 · testes/apoio.mjs
- CONTRATO:
  ```js
  export function custoSessoes(raizes) // null ou { conversas, respostas, custoUsd, desde, altas: { respostas, custoUsd }, modelos: [{ modelo, respostas, contextoMedio, custoUsd }] }
  ```
- PADRÃO: copiar estilo de nucleo/custo.mjs:50-84
- FAZER: 1) pasta `<config do Claude>/projects/<caminho com não alfanumérico virando hífen>`, mais as de worktree dele 2) só `.jsonl` direto na pasta: os de `subagents/` já são medidos 3) mesmo id de resposta conta uma vez, com a maior saída 4) `custo` sem task mostra a seção, mesmo sem agente registrado; `--todos` usa `listarProjetos`
- TESTES: resposta repetida em duas linhas e em duas conversas → conta uma vez · pasta vizinha com nome parecido → fora · worktree → dentro · subagente → fora · linha quebrada e modelo sintético → ignorados · sem transcrição → null · `custo` no CLI → mostra · `custo T-012` → não mostra
- NUNCA: somar ao teto de custo do `rodar`
- PRONTO: `node --test testes/custo-sessao.test.mjs` verde
