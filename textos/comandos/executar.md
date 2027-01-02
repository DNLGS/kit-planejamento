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
- **RISCO baixo (perfil padrão/rápido), TASK DIRETA ou TIPO infra/config** → pule o passo 1 (`testador`): o `programador` escreve o teste (vermelho) e o código (verde) na mesma sessão LLM.
- **RISCO alto (fiscal, dinheiro, dados, segurança), `TDD: separado` ou perfil `rigoroso`** → rode os passos 1, 2 e 3.
1. testador → testes falhando pelo motivo certo. (`TESTES: nenhum`, `RISCO: baixo` no padrão, ou `TIPO: infra/config` → pule).
2. programador → testes passando. Ele recebe os trechos de `LER`/`ARQ` no pacote e roda o teste/build permitido (quando rodar a suíte/build inteira verde, o kit reaproveita a prova no `fechar`).
3. revisor → em `RISCO: baixo`, rode primeiro `{{KIT}} checar-diff <T-xxx>` (ou deixe o `{{KIT}} fechar` checar): se devolver `APROVADO SEM LLM`, pule o `revisor`. Quando precisar de `revisor` LLM (risco alto, assinatura pública alterada ou diff > 120 linhas), prefira **1 única revisão consolidada por lote** (`TASK: T-011, T-012`). APROVADO segue · REPROVADO: separe os achados por tipo de arquivo — defeito em **código de produção** volta ao passo 2 (`programador` / `programador-forte`), defeito em **arquivo de teste** (em tasks com TDD separado / risco alto) volta ao passo 1 (`testador`, nunca `programador`). Não releia arquivos inteiros nem rode scripts manuais de BOM/CRLF/Windows-1252.

Task de exclusão, instalação de lib ou comando fora do kit: você faz. Só peça OK se não tem volta (dado ou arquivo sem cópia).

## POR LOTE (1 único comando composto)
4. PRONTO pede formatador do projeto inteiro (`npm run format`) → antes de fechar, rode você o formatador só nos arquivos de ARQ; agente não roda.
   Rode `{{KIT}} fechar <T-011 ...> [--commit "<mensagem>"] [--publicar "<título do PR>"] [--cobertura] [--sem-commits]` (um único passo determinístico sem LLM). `fechar`, `testar`, `autocorrigir` e `local <agente>` podem passar de 10 min: rode em segundo plano e espere terminar (Claude Code: `run_in_background: true`, `timeout: 7200000`); em primeiro plano o shell corta no meio:
   - integra worktrees do lote, roda `checar-diff`, `compilar` (reaproveitando prova fresca), `verificar` (reaproveitando suíte fresca), `concluir`, `aprendizados processar`, `arquivar` (se 100% concluído) e, com `--commit`/`--publicar`, faz stage explícito só de `ARQ` + `docsDir`, commita e publica PR.
   - Se devolver `PRECISA REVISOR LLM`, delegue 1 único `revisor` para as tasks indicadas e repita `{{KIT}} fechar`.
   - Se devolver `FORMATAR:`, rode o formatador nos arquivos indicados e repita `{{KIT}} fechar`.
   - Se build ou suíte reprovarem → passo 2 e repita `{{KIT}} fechar`.
   - Se `aprendizados` reportar itens restantes para o `escriba`, use o que a linha indicar (`{{KIT}} local escriba "organize a fila"` com `anotar` no agente local; senão, o agente `escriba`) e aprove com `{{KIT}} aprendizados aprovar ...`; se não sobrar nada, siga.
5. Se `fechar` indicar próximas tasks no ALVO, siga para o próximo lote. PR só no fim, um para todo o ALVO. Se o kit avisou de contexto alto, não siga na mesma conversa: informe o que falta e indique abrir uma nova com `/kit-executar`.

## FECHAR E COMMITAR (assim que o ALVO ficar pronto)
8. APRENDIZADOS
   - Fila com item → `{{KIT}} aprendizados processar`. Se devolver `ESCALAR PARA ESCRIBA LLM`, use o que a linha `MODO:` indicar (`{{KIT}} local escriba "organize a fila"` ou o agente `escriba`); se devolver `RESOLVIDO SEM LLM`, siga direto.
   - `{{KIT}} aprendizados` → você decide: aprove o que tem causa confirmada e serve a outra tarefa, descarte o resto. Tudo num comando só, porque a numeração muda depois: `{{KIT}} aprendizados aprovar 1,3 descartar 2`. Liste o que fez no FIM.
   - Antes de aprovar, compare SOLUCAO com a linha `FILA:`: contradiz → descarte e salve a lição certa com `{{KIT}} conhecimento salvar`. `SEM NOTA:` → aprove se serve a outra tarefa (vai o texto original); descarte se é repetida ou só daquela task.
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
   - Sem CI, o kit faz o merge sozinho. O PR só fica aberto por falta de CI com `mergeSemCi: false` → não é erro e o merge é do usuário: siga e dê o link no FIM. Não faça o merge nem ligue `mergeSemCi` por conta própria.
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
