---
description: Revisa e verifica o que mudou, sem corrigir nada.
argumentos: "[T-012 | caminho | vazio = tudo que mudou]"
---
MUDOU
!`git status --short`

ALVO: $ARGUMENTS (vazio = tudo que mudou)

1. Em paralelo:
   - revisor (LLM): com `TASK:` se for task; com `LER: <arquivos>` se for caminho; sem nada = diff atual.
   - verificação direta (sem LLM): `{{KIT}} verificar [T-xxx]` (suíte, lint, PRONTO) e, depois dele, `{{KIT}} compilar [--task T-xxx]` (build, em sequência para os dois não compilarem juntos).
2. Diff grande (10+ arquivos) → 1 revisor por módulo, cada um com seu `LER:`.
3. Confira cada BLOQUEANTE lendo o trecho. Não se sustenta → descarte e diga.

NÃO corrija. Correção é `/executar` ou pedido do usuário.

FIM
- VEREDITO geral
- achados: BLOQUEANTE → IMPORTANTE → SUGESTAO, com arquivo:linha
- suíte, lint, build: números reais
- não verificado
- BLOQUEANTE → diga que `/executar` corrige; não pergunte
