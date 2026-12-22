---
description: Executa todas as tasks prontas automaticamente, abrindo sessão nova por lote (contexto limpo) e resumindo no fim só as decisões críticas pendentes.
argumentos: "[S-1 | nome do plano | vazio = todas] [--ia antigravity|claude|opencode] [sem commits]"
so_usuario: true
---
ESTADO
!`{{KIT}} andamento`
!`{{KIT}} pendencias`

ALVO E OPÇÕES: $ARGUMENTS

1. Confira acima se há tasks prontas (`{{KIT}} proximas`).
   - Se não houver nenhuma task pronta: informe o motivo (tudo concluído ou travado por pendência crítica) e pare.
2. Rode o executor autônomo em lote com sessão nova por lote:
   `{{KIT}} rodar $ARGUMENTS`
   - Cada lote roda em uma **sessão nova e isolada** (contexto 100% limpo), fazendo teste, código, revisão, verificação, fechamento, commit e, com repositório no GitHub, PR com merge e pull (salvo `sem commits`).
   - Se uma task exigir **decisão crítica**, ela é registrada em `.kit/pendencias.json`, pulada (junto com quem depender dela) e a fila continua pelas demais tasks independentes.
   - Aguarde a conclusão do comando; não execute tasks manualmente nesta sessão.
3. Ao terminar, apresente ao usuário o resumo consolidado:
   - O que foi concluído (tasks, commits e PRs)
   - **Apenas as decisões críticas pendentes** (com a recomendação e quais tasks aguardam cada decisão)
   - Como destravar após decidir (`{{KIT}} pendencias resolver <T-xxx>` e rodar `/rodar` novamente)
