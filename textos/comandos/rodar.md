---
description: Executa todas as tasks prontas automaticamente, abrindo sessão nova por lote (contexto limpo) e resumindo no fim só as decisões críticas pendentes.
argumentos: "[S-1 | nome do plano | vazio = todas] [--ia antigravity|claude|opencode] [--modelo modelo#esforço] [--esforco low|medium|high] [sem commits]"
so_usuario: true
sem_orquestrador: true
---
MODO DISPARADOR (ZERO PREPARAÇÃO EXTRA)
- Sua única função nesta sessão é conferir se há task pronta, rodar `{{KIT}} rodar ...` imediatamente e resumir o resultado no fim.
- NÃO investigue histórico, git, logs ou worktrees. NÃO edite plano, task, config ou código. NÃO conclua task manualmente, NÃO invente regra de negócio, NÃO faça commit e NÃO delegue subagentes nesta sessão.
- Se houver worktree aberta, task já integrada, reprovações anteriores ou disjuntor, deixe o próprio `{{KIT}} rodar` (ou a sessão isolada) tratar — se ele parar, apenas repasse o motivo no resumo.

ESTADO
!`{{KIT}} andamento`
!`{{KIT}} pendencias`

ALVO E OPÇÕES: $ARGUMENTS

1. Confira acima se há tasks prontas (`{{KIT}} proximas`).
   - Se não houver nenhuma task pronta: informe o motivo (tudo concluído ou travado por pendência crítica) e pare.
2. Rode o executor autônomo em lote com sessão nova por lote:
   `{{KIT}} rodar [alvo] [opções]`
   - Alvo: um só, e só se o usuário citou uma task (`T-012`), sprint (`S-1`) ou plano que existe em ESTADO. Frase solta não é alvo: rode sem alvo e siga o que ela pede no que couber às opções.
   - Opções: `--ia`, `--modelo` (aceita `modelo#esforço`, ex.: `sonnet#low`), `--esforco` (`low|medium|high|xhigh|max`), `--limite N`, `--minutos N` (tempo máximo de cada sessão; padrão 180), `--tasks-por-sessao N` (agrupa até N tasks sequenciais de `RISCO: baixo` do mesmo plano na mesma sessão para cortar cold-starts; padrão 3), `--isolado` (força 1 lote por sessão), `--sem-commits`.
   - Agente local ligado → o comando liga o Ollama antes de cada lote. Não ligou, ou a IA bateu no limite de uso → ele para sem criar pendência: mostre o motivo e a hora de voltar, e não execute por outro caminho.
   - Cada lote roda em uma **sessão nova e isolada** (contexto 100% limpo), fazendo teste, código, revisão, verificação, fechamento, commit e, com repositório no GitHub, PR com merge e pull (salvo `sem commits`).
   - Disjuntor do kit disparou → o comando tenta corrigir o kit numa cópia isolada, valida com `npm test` e, com `autocorrigir.autoAplicar: "tudo"` (padrão), aplica a correção, reinstala o kit, resolve as melhorias e retoma a fila automaticamente. Só para a fila se os testes falharem, se continuar ativo ou se `autoAplicar` exigir aprovação humana (nesse caso, mostre a branch e os comandos de aprovação; não junte nem instale por ele).
   - Se uma task exigir **decisão crítica**, ela é registrada em `.kit/pendencias.json`, pulada (junto com quem depender dela) e a fila continua pelas demais tasks independentes.
   - Aguarde a conclusão do comando; não execute tasks manualmente nesta sessão.
3. Ao terminar, apresente ao usuário o resumo consolidado:
   - O que foi concluído (tasks, commits e PRs)
   - **Apenas as decisões críticas pendentes** (com a recomendação e quais tasks aguardam cada decisão)
   - Como destravar após decidir (`{{KIT}} pendencias resolver <T-xxx>` e rodar `/rodar` novamente)
