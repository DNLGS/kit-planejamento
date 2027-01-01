# Papel do agente local não vaza para a nuvem
NIVEL: enxuto
OBJETIVO: papel que o usuário pôs em `local.papeis` roda no agente local; a nuvem só entra quando o modelo local falha.
FORA: risco alto em `programador` e `testador` (continua na nuvem) · `revisor` e `planejador` · valores de `padrao.json` e `.kit/config.json` · modelo de papel não configurado (sugestão ao usuário, fora do código).

PROBLEMA
- `barrarNuvem` só conhece `testador` e `programador` (T-017). `leitor` e `escriba` passam: de 31/12/2026 a 01/01/2027, as 6 execuções do escriba neste projeto foram no Opus, com `anotar` configurado no Ollama e sem nenhuma tentativa local
- Os textos empurram para a nuvem: `executar.md` manda "acione o `escriba`" e a triagem diz "agente escriba liberado", sem citar `kit local`
- Furo vizinho: `encerrar` com `falhou` grava `falhouLocal[v.task]` para qualquer agente. Leitor local que falha com `TASK:` no pedido libera o `programador` da nuvem naquela task

DECISOES
- Mesma trava da T-017, em `prepararPedido`, por onde passam Claude, Antigravity e OpenCode · descartado: um hook por adaptador, triplicaria a regra
- `leitor` e `escriba` trabalham sem task: a falha fica em `falhouLocal.ler` e `falhouLocal.anotar`, com a hora · descartado: chave por pergunta, a mesma pergunta muda de texto a cada pedido
- 1 falha libera a nuvem por 15 minutos ou até o agente da nuvem desse papel encerrar, o que vier antes · motivo: falha de uma pergunta não pode liberar as próximas do dia
- RISCO da task não muda nada para `leitor` e `escriba`: não escrevem código
- Conta como falha: resposta que começa com `FALTA` ou `ESCALAR`, chamada cortada até desistir, pedido que não cabe no contexto e, no escriba, modelo que respondeu e deixou a fila em uso
- Não conta: Ollama fora do ar (regra do usuário na T-017) e `NÃO ACHEI`, que é resposta válida do leitor
- As travas sem LLM vêm antes: fila vazia ou resolvida na triagem, e busca objetiva que vai para `kit procurar`
- Fim de agente da nuvem só apaga falha local anterior ao início dele · motivo: o evento de fim repete (Antigravity: send_message e Stop) ou chega atrasado, e apagaria uma falha mais nova
- Modelo que passa do tempo limite não conta como falha, como já era no `programador` · motivo: o kit não distingue de provedor travado, e na dúvida não vai para a nuvem; há saída por `procurar` e fila guardada
- A mensagem de bloqueio não ensina a trocar a configuração · motivo: a IA trocaria sozinha para passar

ACEITE
- dado `anotar` em `local.papeis`, quando a sessão abre o escriba da nuvem, então é negada e recebe o comando `kit local escriba`
- dado `ler` em `local.papeis`, quando o leitor local falha, então o próximo leitor da nuvem passa e, encerrado ele, o seguinte é negado
- dado papel fora de `local.papeis` ou local desligado, então nada muda

DEPOIS DO MERGE: `node cli.mjs instalar`, senão a trava e os textos não valem na máquina.

## Tasks
### T-029: Barrar leitor e escriba da nuvem quando o papel é do agente local
- [x] Concluída
- TIPO: api · DEP: T-028 · RISCO: seguranca
- OBJ: negar `leitor` e `escriba` na nuvem quando `ler` e `anotar` estão em `local.papeis`, até o modelo local falhar
- LIB: nenhuma
- ARQ: nucleo/despacho.mjs · nucleo/local.mjs · testes/papel-local.test.mjs (novo, teste)
- LER: nucleo/despacho.mjs:45-135 · nucleo/despacho.mjs:198-210 · nucleo/despacho.mjs:338-368 · nucleo/despacho.mjs:426-445 · nucleo/local.mjs:38-44 · nucleo/local.mjs:1060-1090 · nucleo/local.mjs:1720-1736 · nucleo/local.mjs:1816-1824 · nucleo/procurar.mjs:562-591 · nucleo/aprendizados.mjs:25-62 · testes/apoio.mjs · testes/limites-chamadas-ia.test.mjs:296-375 · testes/limites-chamadas-ia.test.mjs:476-490 · testes/sem-llm.test.mjs:1-40 · testes/sem-llm.test.mjs:156-206
- CONTRATO:
  ```js
  // preparar: novo motivo de { negar } para leitor e escriba
  // 'kit local leitor --ler "src/a.mjs" "..."' ou 'kit local escriba "organize a fila"', com o modelo do papel
  // encerrar(cfg, agenteId, resposta, extra):
  estado.falhouLocal.ler    // Date.now() da última falha do leitor local; ausente = nuvem barrada
  estado.falhouLocal.anotar // idem, escriba
  // leitor e escriba nunca gravam falhouLocal[task]
  ```
- PADRÃO: copiar estilo de nucleo/despacho.mjs
- FAZER:
  1) `PAPEL_LOCAL` ganha `leitor: 'ler'` e `escriba: 'anotar'`; constante de 15 minutos para a liberação
  2) `barrarNuvem`: separar o que é comum (ia diferente de `ollama`, agente do kit, local ativo, papel em `papeis`) do que é só de task (risco alto, rodadas, `falhouLocal[task.id]`, limite do testador). Para `leitor` e `escriba`, a única liberação é `falhouLocal[papel]` com menos de 15 minutos. A mensagem de `programador` e `testador` não muda
  3) chamar a trava do `escriba` depois do bloco da fila (vazia ou resolvida sem LLM) e a do `leitor` depois de `decidirGateLeitor` permitir
  4) mensagem nova: papel e modelo configurados; comando com `--ler` (o campo LER do pedido, sem aspas duplas nem crases, que quebram o comando no PowerShell e no Bash), `--pasta` e `--task` só se vieram no pedido; 1 falha libera a nuvem; fora do ar → `local ligar`; não ligou → leitor: `procurar` e leitura por faixa, escriba: a fila fica guardada, seguir e avisar no fim
  5) `encerrar`: `falhou` de `leitor` e `escriba` grava `falhouLocal[papel]` com a hora, e não grava `falhouLocal[v.task]`. No fim da função, depois de tratar a fila: escriba com `v.ia === 'ollama'`, `extra.respondeu` e fila ainda em uso também grava. Agente do papel com `v.ia` diferente de `ollama` → apaga `falhouLocal[papel]`, só se a hora gravada não for depois de `v.inicio`
  6) `executarLocal`: para `leitor` e `escriba`, que não têm `verificacao`, `falhou` é `DESISTIU` na resposta final sem o provedor ter caído. O cálculo de quem escreve código não muda
- TESTES: escriba na nuvem com item livre na fila → negado com `kit local escriba` e o modelo de `anotar`, nas 3 IAs · leitor com consulta semântica → negado com `kit local leitor`, e `LER:` do pedido vai em `--ler` · `PASTA` no pedido → `--pasta` no comando · task de risco fiscal no pedido do leitor → negado igual · busca objetiva → continua mandando para `procurar` · fila vazia → continua "fila de aprendizados está vazia" · `ia: 'ollama'` → passa · local desligado → passa · `papeis` sem `ler` e sem `anotar` → passa · leitor local devolve `FALTA` → leitor da nuvem passa e escriba continua negado · leitor da nuvem encerra → o seguinte é negado · falha de 16 minutos atrás → negado · leitor local devolve `NÃO ACHEI` → continua negado · pedido que não cabe no contexto → nuvem liberada · provedor fora do ar, nos dois papéis → continua negado · escriba local responde sem seção válida e a fila fica em uso → nuvem liberada · escriba local conclui a fila → não grava falha · leitor local falha com `TASK: T-012` de risco baixo → `programador` da nuvem continua negado em T-012 · mensagem não contém `configurar` · `LER` com caminho entre crases → `--ler` sem crase · leitor da nuvem em andamento, local falha, o da nuvem encerra → nuvem continua liberada · leitor da nuvem encerra 2 vezes, com falha local entre as duas → nuvem continua liberada · escriba local responde uma vez e o provedor cai na chamada seguinte, com a fila em uso → continua negado
- NUNCA: mudar as travas de risco alto · liberar a nuvem com o provedor fora do ar · escrever em `padrao.json` ou `.kit/config.json` · mudar a mensagem ou a regra de `programador` e `testador`
- PRONTO: `node --test testes/papel-local.test.mjs testes/limites-chamadas-ia.test.mjs testes/sem-llm.test.mjs` e `npm test` verdes

### T-030: Textos e avisos mandarem para o agente local quando o papel é dele
- [x] Concluída
- TIPO: api · DEP: T-029 · RISCO: baixo
- OBJ: nenhum texto do kit mandar abrir `leitor` ou `escriba` da nuvem quando o papel está no agente local
- LIB: nenhuma
- ARQ: nucleo/config.mjs · nucleo/aprendizados.mjs · nucleo/procurar.mjs · nucleo/fechar.mjs · nucleo/eventos.mjs · textos/comandos/executar.md · textos/agentes/orquestrador.md · textos/agentes/_local/_delegar.md · README.md · testes/papel-local.test.mjs (teste)
- LER: nucleo/config.mjs:1-60 · nucleo/config.mjs:180-190 · nucleo/aprendizados.mjs:1-25 · nucleo/aprendizados.mjs:355-370 · nucleo/procurar.mjs:1-30 · nucleo/procurar.mjs:526-532 · nucleo/procurar.mjs:562-591 · nucleo/fechar.mjs:1-30 · nucleo/fechar.mjs:155-164 · nucleo/eventos.mjs:30-44 · README.md:96-108 · testes/apoio.mjs · testes/sem-llm.test.mjs:100-135
- CONTRATO:
  ```js
  // nucleo/config.mjs
  export function quemAtende(cfg, agente) // 'leitor' | 'escriba' → string
  // cfg.ativo, cfg.local.ativo e papel ('ler' | 'anotar') em cfg.local.papeis → 'kit local leitor' | 'kit local escriba'
  // senão → 'agente leitor' | 'agente escriba'
  ```
- PADRÃO: copiar estilo de nucleo/config.mjs
- FAZER:
  1) criar `quemAtende` em `nucleo/config.mjs`
  2) `processarFila`: a linha `MODO: ESCALAR PARA ESCRIBA LLM` termina com `use ` + `quemAtende(cfg, 'escriba')` no lugar de "agente escriba liberado"
  3) `procurarDireto`: a linha `MODO: ESCALAR PARA LEITOR LLM` termina com `use ` + `quemAtende(cfg, 'leitor')` no lugar de "delegue ao agente leitor (já liberado pelo kit)". `decidirGateLeitor`: o fim do motivo "o kit libera o leitor LLM na chamada seguinte" passa a ser `depois use ` + `quemAtende(cfg, 'leitor')`
  4) `fechar.mjs`: "restam N item(ns) para escriba" passa a citar `quemAtende(cfg, 'escriba')`
  5) `leituraGrande`: "Entender ou extrair → agente leitor" passa a usar `quemAtende(cfg, 'leitor')`; no caso local, o caminho vai em `--ler`
  6) `executar.md`, nas 2 linhas que mandam acionar o `escriba`: usar o que a linha `MODO:` indicar; `anotar` no agente local → `{{KIT}} local escriba "organize a fila"`
  7) `orquestrador.md`, linhas do leitor e do escriba: papel no agente local → `{{KIT}} local <agente>`, e a nuvem só depois de ele falhar. Regra nova: papel configurado pelo usuário (`local`, `ias`) não se troca para passar de uma trava
  8) `_delegar.md`: a frase da trava passa a incluir `leitor` e `escriba`, em qualquer risco; Ollama que não ligou → leitor: `{{KIT}} procurar` e leitura por faixa, escriba: a fila fica guardada
  9) `README.md`, linhas do leitor e do escriba na tabela de agentes: com o papel no agente local, a nuvem só entra se ele falhar
- TESTES: `quemAtende` com local ligado → `kit local leitor` e `kit local escriba` · local desligado, papel fora de `papeis` e projeto sem kit → `agente leitor` e `agente escriba` · `processarFila` com item livre e local ligado → texto com `kit local escriba` e sem "agente escriba liberado" · `procurarDireto` com consulta semântica e local ligado → `kit local leitor` · leitor com busca objetiva e local ligado → motivo cita `procurar` e `kit local leitor` · arquivo grande lido pelo orquestrador com local ligado → aviso com `kit local leitor`
- NUNCA: tirar `MODO: ESCALAR PARA ESCRIBA LLM` e `MODO: ESCALAR PARA LEITOR LLM`, que outros textos e testes procuram · mudar quando a triagem ou a busca escalam
- PRONTO: `node --test testes/papel-local.test.mjs testes/sem-llm.test.mjs testes/invariantes-kit.test.mjs` e `npm test` verdes
