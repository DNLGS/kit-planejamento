---
description: Executa tasks planejadas com teste primeiro, programação, revisão, verificação e commit local ao concluir.
argumentos: "[T-012 | S-1 | nome do plano | vazio = próximas]"
---
PROXIMAS
!`{{KIT}} proximas`

ALVO: $ARGUMENTS (vazio = as próximas acima)

## ANTES
- `{{KIT}} validar <T-xxx>`. Problema → corrija com o planejador. Não execute task inválida.
- 1 task → neste checkout, sem worktree.
- 2+ em PROXIMAS → paralelo. Para cada uma: `{{KIT}} worktree criar T-012` → devolve o caminho (em `.worktrees/`, dentro do projeto); use em `PASTA:` de todos os pedidos da task. Saiu AVISO sobre a config de teste → aplique antes de seguir. Dispare os agentes das tasks juntos, no mesmo passo.
  - Recusou por mudança sem commit → sequência, neste checkout. Documento em docsDir não conta: não decida por conta própria, rode e veja.
  - Recusou por branch existente → outra sessão ou IA pegou a task. Escolha outra.
  - `worktree integrar` faz 1 commit local por task (sem push). Usuário pediu `sem commits` → sequência e pule o commit.

## POR TASK
TASK DIRETA = plano com `NIVEL: direto` e RISCO baixo: só o passo 2. O programador escreve o teste e o código na mesma passada, e o kit não exige revisão para concluir. Nas outras, todos os passos.
1. testador → testes falhando pelo motivo certo. TIPO infra/config ou `TESTES: nenhum` → pule.
2. programador → testes passando. Ele roda só os testes novos ou afetados, não a suíte.
3. revisor → APROVADO segue · REPROVADO volta ao passo 2 com os achados literais (defeito no teste → passo 1).
4. paralelo → `{{KIT}} worktree integrar T-012`.

Task de exclusão, instalação de lib ou comando fora do kit: você faz. Só peça OK se não tem volta (dado ou arquivo sem cópia).

## POR LOTE
5. Build, suíte completa, lint e cobertura só aqui, 1 vez por lote. Tudo integrado, neste checkout: primeiro o construtor (sem PASTA; 1 task no lote → com `TASK:`), salvo se PROXIMAS disser que o projeto não tem build. Reprovou → passo 2. Depois: 1 task e projeto sem lint → `{{KIT}} testar` você mesmo. Senão → verificador, sem PASTA; 1 task no lote → com `TASK:`. Quer cobertura → peça no pedido. Serviço: suba e faça 1 chamada real.
6. `{{KIT}} concluir T-012`. Recusou → resolva o motivo. `--forcar` só se o motivo for falso positivo; diga qual no FIM.
7. `{{KIT}} proximas` → se houver próximo lote no ALVO, faça o commit deste lote (regras abaixo, salvo `sem commits`) e siga para o próximo lote.

## FECHAR E COMMITAR (assim que o ALVO ficar pronto)
8. APRENDIZADOS
   - Fila com item → escriba.
   - `{{KIT}} aprendizados` → você decide: aprove o que tem causa confirmada e serve a outra tarefa, descarte o resto. Tudo num comando só, porque a numeração muda depois: `{{KIT}} aprendizados aprovar 1,3 descartar 2`. Liste o que fez no FIM.
   - Aprovado vira nota no Obsidian: `GERAL: sim` vale para todos os projetos; o resto, só para este. Sem vault → a fila fica guardada; avise no FIM.
9. ARQUIVAR: plano 100% concluído → `{{KIT}} arquivar <nome>`. Pendência → não arquive, diga qual.
   SPEC, DESIGN e CONSTITUTION ficam. Comportamento mudou → planejador atualiza a SPEC antes.
10. COMMIT (salvo se o usuário pediu `sem commits`)
   - `git status` e `git diff --stat`. Só arquivos deste trabalho, por caminho explícito. Nunca `git add -A` nem `git add .`.
   - Arquivo alterado que não é deste trabalho → deixe fora e avise.
   - Segredo no diff → pare. Binário ou log → deixe fora e avise.
   - Mensagem no padrão do `git log`. Assunto até 72 caracteres; corpo com o porquê, se não for óbvio.
   - Faça o commit local sem pedir OK assim que estiver pronto e mostre arquivos e mensagem no FIM. Sem push, a não ser que o usuário peça.

## PARE (só nestes dois casos)
- 3 rodadas reprovadas → mostre os achados.
- Mudança crítica: apaga ou migra dados sem volta, ou muda contrato público já usado por terceiros → pergunte.

NÃO PARE: plano contradiz o código, escopo diferente ou tarefa maior que o nível → ajuste o plano pela melhor opção, registre em DECISOES e siga.

FIM: feito por task · commit · prova (saída da suíte) · arquivado · aprendizados aprovados · `manual:` para o usuário conferir · não verificado · próximo passo (se houver pendência).
