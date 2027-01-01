# Retorno do escriba conferido com a fila
NIVEL: enxuto
OBJETIVO: nenhuma nota inventada entra nos pendentes e nenhuma anotação da fila some sem alguém decidir.
FORA: trocar o modelo de `anotar` · qualidade do texto da nota · nota aprovada antes desta mudança · triagem sem LLM (`processarFila`), que continua igual

PROBLEMA
- 01/01/2027, escriba local (ornith 9b), fila de 5 itens: voltaram 8 notas. 5 eram refeitas da seção JÁ NO OBSIDIAN, uma delas ao contrário da original; 2 itens foram dados como "já no Obsidian", e 1 deles (lição da T-029) não estava lá
- Causa: `encerrar` (nucleo/despacho.mjs) grava toda nota bem formatada e chama `concluirFila`, sem comparar nota com item. A fila é apagada mesmo com item sem nota
- A ORIGEM veio com a data do exemplo do prompt (2026-12-17), não a do item
- Nota que veio da fila também pode errar: a do hook do Antigravity propunha como solução o próprio defeito

MEDIDA (59 anotações guardadas no estado e 99 notas com origem, deste projeto)
- Cobertura = termos do item que aparecem na nota (`termos` de nucleo/aprendizados.mjs; a nota sem as linhas TIPO, ORIGEM e GERAL)
- Nota do próprio item: 70% ou mais. Nota de outro assunto: no máximo 50%. Nenhum caso entre os dois
- Nas 8 notas do dia: 3 verdadeiras com 81% a 100%; 5 inventadas com até 22%

DECISOES
- Limite de 55%: fica no vão medido · descartado: numerar os itens e exigir o número na nota, o modelo pequeno erra o número e a nota inventada pode trazer um número válido
- Nota sem nenhum item com 55% → recusada. O item não se perde: sem nota, entra cru
- Item sem nota aceita → vira pendente com o texto original, com aviso e a nota mais parecida do Obsidian. Vale para qualquer descarte do escriba, inclusive "específico da task" · motivo: a triagem já procurou no Obsidian (80%) e não achou, então a palavra do modelo não basta; quem aprova descarta em 1 comando · descartado: devolver à fila, giraria sem fim
- A nota aceita leva o texto do item na linha `FILA:`, para quem aprova comparar. A linha sai quando a nota é aprovada
- ORIGEM é escrita pelo kit, com task e data do item
- Nota recusada não conta como falha do agente local nem libera a nuvem: a fila foi resolvida e nada se perdeu
- Vale para todo escriba, local ou da nuvem: os dois passam por `encerrar`
- RISCO baixo: mexe em anotação do kit, não em dado do usuário; a mudança só acrescenta conferência

ACEITE
- dada a fila real de 01/01/2027 e as notas que o escriba devolveu, quando ele encerra, então entram as 3 verdadeiras e os 2 itens sem nota com o texto original, e as inventadas ficam de fora
- dado um escriba que responde `PENDENTES: 0`, quando há item na fila, então o item aparece nos pendentes em vez de sumir

DEPOIS DO MERGE: `node cli.mjs instalar`, senão não vale na máquina.

## Tasks
### T-031: Conferir as notas do escriba com a fila antes de gravar
- [x] Concluída
- TIPO: api · DEP: nenhuma · RISCO: baixo
- OBJ: só entra nos pendentes nota que veio de item da fila, e item sem nota entra com o texto original
- LIB: nenhuma
- ARQ: nucleo/aprendizados.mjs · nucleo/alcance.mjs · nucleo/despacho.mjs · testes/escriba-conferido.test.mjs (novo, teste) · testes/nucleo.test.mjs (teste) · testes/sem-llm.test.mjs (teste)
- LER: nucleo/aprendizados.mjs:25-75 · nucleo/aprendizados.mjs:100-215 · nucleo/aprendizados.mjs:232-345 · nucleo/alcance.mjs:10-20 · nucleo/despacho.mjs:436-474 · testes/apoio.mjs · testes/nucleo.test.mjs:418-436 · testes/sem-llm.test.mjs:209-298 · testes/papel-local.test.mjs:1-33
- CONTRATO:
  ```js
  // nucleo/aprendizados.mjs
  export const itensEmUso = (raiz) => [{ tipo, texto, task, agente, data }] // o que está em em-processo.jsonl
  export function conferirRetorno(cfg, itens, notas)
  // → { entram: string[], recusadas: string[], semNota: number }
  // entram: seções "## " prontas para anotarPendentes · recusadas: títulos sem "## " · semNota: itens que entraram crus
  // encerrar(cfg, agenteId, resposta, extra): o retorno ganha, só quando o escriba concluiu a fila,
  // escriba: { entraram: number, recusadas: string[], semNota: number }
  ```
- PADRÃO: copiar estilo de nucleo/aprendizados.mjs
- FAZER:
  1) `itensEmUso` em `nucleo/aprendizados.mjs`, com `linhas(emUso(raiz))`
  2) `conferirRetorno`, parte das notas: para cada nota, termos únicos do texto sem as linhas `TIPO:`, `ORIGEM:` e `GERAL:`; itens dela = os que têm `sobreposicao(termos únicos do item.texto, termos da nota) >= 0.55` (constante com comentário da medida). Nenhum item → título em `recusadas`
  3) nota aceita: linha `ORIGEM:` com `task · data` dos itens dela, sem repetir, separados por vírgula; troca a que existe ou acrescenta no fim; item sem task e sem data não mexe na ORIGEM. Depois, uma linha `FILA: <item.texto em 1 linha>` por item
  4) `conferirRetorno`, parte dos itens: item que nenhuma nota aceita cobriu vira seção `## <texto em 1 linha, até 90 caracteres>`, com `TIPO` do item, `SINTOMA: <texto inteiro em 1 linha>`, `CAUSA: não confirmada`, `SOLUCAO: ver SINTOMA`, `ORIGEM: task · data`, `GERAL: nao` e `SEM NOTA: o escriba não escreveu nota deste item; mais parecida no Obsidian: <nota ou "nenhuma">`. A nota parecida vem de `buscar(item.texto, carregar(cfg), 1)[0]?.nota`
  5) título que já existe em `lerPendentes`, em `carregar` ou nesta mesma entrega ganha ` (2)`, ` (3)`...: `anotarPendentes` joga fora título repetido, e o item sumiria
  6) `gravarAprendizado`: tirar as linhas `FILA:` e `SEM NOTA:` antes de gravar
  7) `nucleo/alcance.mjs`: `assunto` ignora também as linhas `FILA:` e `SEM NOTA:`
  8) `encerrar`: nos dois casos em que hoje a fila é concluída (notas válidas; `PENDENTES: 0` com `VEREDITO: OK`), `conferirRetorno(cfg, itensEmUso(cfg.principal), novos)`, depois `anotarPendentes` com `entram` e só então `concluirFila`. As condições para concluir não mudam. Acrescentar `escriba` ao retorno
  9) `testes/nucleo.test.mjs`, teste "escriba: o kit grava no Obsidian o que ele devolve": o pendente esperado ganha `ORIGEM: T-012` e a linha `FILA:`. Nenhuma outra asserção muda
- TESTES: fila real de 5 itens com 8 notas (3 verdadeiras, 5 inventadas) → 5 pendentes, 3 com `FILA:` e 2 com `SEM NOTA:`, e as 5 inventadas em `recusadas` · ORIGEM com a data errada do modelo → sai a task e a data do item · `PENDENTES: 0` e `VEREDITO: OK` com 1 item → 1 pendente cru e fila vazia · uma nota que cobre 2 itens → 2 linhas `FILA:` e nenhum `SEM NOTA:` · nota do item com título igual ao de nota já aprovada → entra com ` (2)` · dois itens com os mesmos 90 primeiros caracteres e sem nota → 2 pendentes · aprovado → a nota gravada não tem `FILA:` nem `SEM NOTA:` · `GERAL: sim` com nome do projeto só na linha `FILA:` → continua `sim` · evento de fim repetido → nada entra de novo · resposta sem seção válida com `PENDENTES: 1` → fila guardada, como hoje
- NUNCA: apagar a fila antes de gravar os pendentes · mudar `processarFila`, `lerDoEscriba` ou a cobrança do vigia · gravar `falhouLocal` por nota recusada
- PRONTO: `node --test testes/escriba-conferido.test.mjs testes/nucleo.test.mjs testes/sem-llm.test.mjs testes/papel-local.test.mjs testes/alcance.test.mjs testes/local.test.mjs` e `npm test` verdes

### T-032: Mostrar o que o kit recusou e orientar quem aprova
- [x] Concluída
- TIPO: api · DEP: T-031 · RISCO: baixo
- OBJ: quem chama o escriba local vê o resultado conferido, e os textos ensinam a comparar a nota com a linha `FILA:`
- LIB: nenhuma
- ARQ: nucleo/local.mjs · textos/agentes/escriba.md · textos/comandos/executar.md · testes/escriba-conferido.test.mjs (teste)
- LER: nucleo/local.mjs:1816-1850 · nucleo/despacho.mjs:436-474 · textos/comandos/executar.md:30-48 · testes/papel-local.test.mjs:1-33 · testes/apoio.mjs
- CONTRATO:
  ```js
  // executarLocal(...).resposta do escriba, quando encerrado.escriba existe, termina com:
  // CONFERIDO PELO KIT (vale mais que o relato)
  // - entraram nos pendentes: 5
  // - recusadas, não vieram da fila (5): título A · título B                 só se houver
  // - sem nota do escriba, entraram com o texto original: 2                 só se houver
  ```
- PADRÃO: copiar estilo de nucleo/local.mjs
- FAZER:
  1) `executarLocal`: depois de `encerrar`, acrescentar o bloco do CONTRATO à resposta quando `encerrado?.escriba` existe
  2) `textos/agentes/escriba.md`, item 1 de COMO: nota só nasce de item da FILA; JÁ NO OBSIDIAN serve só para comparar, nunca para reescrever. O kit recusa nota que não veio da FILA e guarda com o texto original o item que ficou sem nota
  3) `textos/comandos/executar.md`, passo APRENDIZADOS: antes de aprovar, comparar SOLUCAO com a linha `FILA:`; contradiz → descartar e salvar a lição certa com `{{KIT}} conhecimento salvar`. `SEM NOTA:` → aprovar se serve a outra tarefa (vai o texto original), descartar se é repetida ou só daquela task
- TESTES: escriba local com 1 nota da fila e 1 inventada → resposta com `CONFERIDO PELO KIT`, `entraram nos pendentes: 1` e o título da inventada · só nota verdadeira → bloco sem linha de recusada nem de sem nota · fila resolvida na triagem → resposta sem o bloco
- NUNCA: mudar o formato do RETORNO pedido ao escriba · mudar o bloco `CONFERIDO PELO KIT` de quem escreve código
- PRONTO: `node --test testes/escriba-conferido.test.mjs testes/local.test.mjs testes/papel-local.test.mjs testes/invariantes-kit.test.mjs` e `npm test` verdes
