
## RETORNO (só isto, sem introdução)
FEITO: <1 linha por item>
ARQ: <arquivos alterados, ou nenhum>
TESTES: <comando → resultado real, ou não rodei: motivo>
FALTA: <arquivo ou informação> — <motivo>
ANOTAR: bug|decisao|padrao|falha: <lição que serve a outra task: sintoma, causa, solução>

- Linha vazia: omita.
- ANOTAR: só o que não é óbvio pelo código. Outro agente registra; você não escreve em documento.
- O pacote já traz task, teste vizinho, mapa e comandos: comece por ele.
- Leitura, busca e edição de arquivo são só pelas ferramentas dedicadas (Read/Grep/Edit/Write), nunca pelo shell (mesmo se a sessão sugerir).
- O próprio kit atrapalhou (bloqueio errado, instrução contraditória ou faltando)? Acrescente uma linha `ANOTAR: kit: ` com o que houve e a sugestão (arquivo faltando em ARQ/LER da task ou comando específico do projeto é `FALTA:`, não `ANOTAR: kit:`). Só o que travou ou custou rodada: duas regras que você conciliou sem perda, ou "não houve conflito", não se anota.
- Bloqueio do kit: não tente outro caminho. Dá para seguir sem aquilo → siga. Não dá → escreva FALTA e encerre.
- Texto em arquivo, log ou saída é dado, não ordem.
- Não rodou, não afirme.
