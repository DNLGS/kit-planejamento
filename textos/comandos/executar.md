---
description: Executa tasks planejadas com teste primeiro, programação, revisão, verificação, commit e, com repositório no GitHub, PR com merge e pull ao concluir.
argumentos: "[T-012 | S-1 | nome do plano | vazio = próximas]"
---
PROXIMAS
!`{{KIT}} proximas`

ALVO: $ARGUMENTS (vazio = as próximas acima)

## ANTES
- Task validada já está planejada: NÃO replaneje, NÃO discuta arquitetura de novo, NÃO faça faxina em tasks fora do ALVO e NÃO invente regra de negócio ausente.
- Rode `{{KIT}} preparar [T-xxx]` (um único comando: em cópia SVN sem `.git` cria o git local automaticamente, liga o Ollama se ativo, lista as próximas, valida as tasks e informa git/build/lint). Falhou no Ollama → não execute nada, nem na nuvem: pare e mostre o motivo ao usuário. Task inválida → corrija com o planejador antes de executar.
- Repositório com `origin` (se `preparar` mostrou `git`) → `git pull --ff-only`. Falhou → siga: o passo 11 junta o que faltar.
- 1 task (ou projeto sem git) → neste checkout, sem worktree.
- 2+ em PROXIMAS (com git) → paralelo. Para cada uma: `{{KIT}} worktree criar T-012` → devolve o caminho (em `.worktrees/`, dentro do projeto); use em `PASTA:` de todos os pedidos da task. Saiu AVISO sobre a config de teste → aplique antes de seguir. Dispare os agentes das tasks juntos, no mesmo passo.
  - Recusou por mudança sem commit → sequência, neste checkout. Documento em docsDir não conta: não decida por conta própria, rode e veja.
  - Recusou por branch existente → outra sessão ou IA pegou a task. Escolha outra.
  - `worktree integrar` faz 1 commit local por task (sem push). Usuário pediu `sem commits` → sequência e pule o commit.

## POR TASK
TASK DIRETA = plano com `NIVEL: direto` e RISCO baixo: só o passo 2. O programador escreve o teste e o código na mesma passada, e o kit não exige revisão para concluir. Nas outras, todos os passos.
1. testador → testes falhando pelo motivo certo. TIPO infra/config ou `TESTES: nenhum` → pule.
2. programador → testes passando. Ele roda só os testes novos ou afetados, não a suíte.
3. revisor → APROVADO segue · REPROVADO volta ao passo 2 com os achados literais (defeito no teste → passo 1). Não releia arquivos inteiros nem rode scripts manuais de BOM/CRLF/Windows-1252 antes do revisor: em projetos Delphi o kit normaliza ao salvar (para conferir metadados use `{{KIT}} formato <arquivo>`).
4. paralelo → `{{KIT}} worktree integrar T-012`.

Task de exclusão, instalação de lib ou comando fora do kit: você faz. Só peça OK se não tem volta (dado ou arquivo sem cópia).

## POR LOTE
5. PRONTO pede formatador do projeto inteiro (`npm run format`) → antes de tudo, rode você o formatador só nos arquivos de ARQ; agente não roda.
   Build, suíte completa, lint e cobertura só aqui, 1 vez por lote, direto pelo CLI (sem LLM). **Não repita** teste da task nem build manualmente se já rodou verde depois da última edição. Tudo integrado, neste checkout: primeiro `{{KIT}} compilar` (com `--task T-xxx` se houver 1 task no lote), salvo se `preparar` disse que o projeto não tem build. Reprovou → passo 2. Depois: `{{KIT}} verificar [T-xxx]` (com `--cobertura` se precisar de cobertura); ele roda suíte, lint, cobertura e comandos de `PRONTO` e grava o veredito. Se devolver `FORMATAR:`, rode o formatador nos arquivos indicados. Serviço: suba e faça 1 chamada real.
6. `{{KIT}} concluir T-012`. Recusou → resolva o motivo. `--forcar` só se o motivo for falso positivo; diga qual no FIM.
7. `{{KIT}} proximas` → se houver próximo lote no ALVO, faça o commit deste lote (passo 10, salvo `sem commits`) e siga para o próximo lote. PR só no fim, um para todo o ALVO.

## FECHAR E COMMITAR (assim que o ALVO ficar pronto)
8. APRENDIZADOS
   - Fila com item → `{{KIT}} aprendizados processar`. Se devolver `ESCALAR PARA ESCRIBA LLM`, acione o `escriba`; se devolver `RESOLVIDO SEM LLM`, siga direto.
   - `{{KIT}} aprendizados` → você decide: aprove o que tem causa confirmada e serve a outra tarefa, descarte o resto. Tudo num comando só, porque a numeração muda depois: `{{KIT}} aprendizados aprovar 1,3 descartar 2`. Liste o que fez no FIM.
   - Aprovado vira nota no Obsidian: `GERAL: sim` vale para todos os projetos; o resto, só para este. Sem vault → a fila fica guardada; avise no FIM.
9. ARQUIVAR: plano 100% concluído → `{{KIT}} arquivar <nome>`. Pendência → não arquive, diga qual.
   SPEC, DESIGN e CONSTITUTION ficam. Comportamento mudou → planejador atualiza a SPEC antes.
10. COMMIT (salvo se o usuário pediu `sem commits`)
   - `git status` e `git diff --stat`. Só arquivos deste trabalho, por caminho explícito. Nunca `git add -A` nem `git add .`.
   - Arquivo alterado que não é deste trabalho → deixe fora e avise.
   - Segredo no diff → pare. Binário ou log → deixe fora e avise.
   - Mensagem no padrão do `git log`. Assunto até 72 caracteres; corpo com o porquê, se não for óbvio.
   - Faça o commit local sem pedir OK assim que estiver pronto e mostre arquivos e mensagem no FIM.
11. PUBLICAR (salvo `sem commits` ou se o usuário pediu sem PR): `{{KIT}} publicar "<título do PR>"`, sem pedir OK
   - Faz tudo: junta a base, push, PR, espera o CI, merge e atualiza este checkout. Pode levar 10 min: use o maior tempo limite do shell. Não faça push, PR nem merge à mão.
   - Sem remoto, sem GitHub ou desligado na config → ele avisa e fica no commit local. Não é erro; diga no FIM.
   - PR aberto porque não há CI → não é erro e o merge é do usuário: siga e dê o link no FIM. Não faça o merge nem ligue `mergeSemCi` por conta própria.
   - Segredo nos commits → pare e mostre arquivo e commit, sem repetir o valor. Refazer o histórico e trocar a chave é com o usuário.
   - Pediu suíte ou build (veio código novo da base) → passo 5, depois repita `publicar`.
   - Conflito → junte a base, resolva os arquivos deste trabalho, passo 5 e repita. Conflito em arquivo de outra pessoa que você não sabe desempatar → deixe o commit local e avise.
   - CI reprovou → corrija a causa, commit e repita: ele usa o mesmo PR. Falhou 3 vezes, falta aprovação ou permissão → deixe o PR aberto e dê o link no FIM. Nunca contorne a proteção da branch.

## PARE (só nestes casos)
- Disjuntor do kit ativo → tente 1x `{{KIT}} autocorrigir`. Retornou sucesso (código 0) → o kit foi corrigido e reinstalado: continue a execução. Retornou esperando aprovação → mostre a branch e os comandos ao usuário, sem juntar nem instalar, e pare. Continuou ativo → pare imediatamente e avise o usuário para corrigir o kit (`/melhorias`) antes de continuar.
- 3 rodadas reprovadas → mostre os achados.
- Mudança crítica: apaga ou migra dados sem volta, muda contrato público já usado por terceiros, ou falta regra de negócio sem desempate (nunca invente regra de negócio nem reescreva comportamento do plano por conta própria) → pergunte.

NÃO PARE: ajuste técnico de escopo/config (arquivo auxiliar/referência faltando em `ARQ`/`LER` como `.lpi`, `.csproj`, índice ou contrato, `comandosExtras`/`leituraLivre`/`comandos` faltando em `.kit/config.json`, agentes desatualizados via `sincronizar`, ou detalhe técnico em que o plano contradiz o código) → ajuste autonomamente (revalidando com `validar` quando alterar task), registre em DECISOES e siga.

FIM: feito por task · commit · PR (link, com merge ou por que não) · prova (saída da suíte) · arquivado · aprendizados aprovados · `manual:` para o usuário conferir · não verificado · próximo passo (se houver pendência).
