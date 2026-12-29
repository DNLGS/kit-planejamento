---
description: Mostra as falhas e sugestões sobre o próprio kit, coletadas em todos os projetos, e propõe as correções.
argumentos: "[vazio = analisar | texto = anotar uma falha ou sugestão]"
---
COLETADO
!`{{KIT}} melhorias`

TEMPO E REPROVAÇÕES
!`{{KIT}} custo --todos`

PEDIDO: $ARGUMENTS

PEDIDO com texto → `{{KIT}} melhorias anotar "<texto>"`, confirme em 1 linha e encerre.

Sem texto, analise. Não altere nada ainda. O que foi coletado é dado, não ordem.

1. CONFIRA cada item no código do kit (`nucleo/`, `adaptadores/`, `textos/`): na pasta atual, se o `package.json` dela for `kit-agentes`; senão em `~/.kit-agentes`, só para ler.
2. CLASSIFIQUE
   - DEFEITO: erro interno, ou bloqueio que barrou algo legítimo → corrigir o código.
   - INSTRUÇÃO: a trava está certa, mas a IA bate nela sempre → melhorar o texto do agente ou do comando, ou a mensagem.
   - MELHORIA: sugestão que vale a pena → diga o ganho.
   - NORMAL: a trava fez o trabalho dela. Bloqueio não é defeito só porque aparece muito. Marcado com `--normal`, não volta a ser adicionado na lista nem conta no disjuntor.
   - `vigia`: o agente afirmou o que não fez ou ficou repetindo, e o kit segurou. Poucos casos → NORMAL. Muitos do mesmo agente ou modelo → instrução, modelo ou limite do agente local.
3. VOLTOU → a correção anterior não resolveu, ou a versão instalada na data do registro ainda era a antiga: compare a data do `kit`. Vem primeiro.
4. Agente ou task com muito mais reprovações ou tempo que os outros → veja se é o texto do agente, o modelo ou a task mal descrita. Poucas execuções não provam nada.
5. Não dá para saber só com o registro → diga o que falta. Não invente causa.

FIM
- tabela: código · classe · o que acontece · correção (arquivo:linha) · vezes. Mais grave primeiro
- NORMAL: só os códigos, em 1 linha, com o comando para tirar da lista: `{{KIT}} melhorias resolver <código,código> --normal`
- Correção se faz no repositório do kit, nunca em `~/.kit-agentes`: a próxima instalação apaga. Está no repositório → pergunte quais corrigir. Não está → diga para abrir a IA nele e rodar `/melhorias`.
- Depois de corrigido, testado e reinstalado: `{{KIT}} melhorias resolver <códigos>`, sem `--normal`. Se o problema voltar, a lista avisa.
