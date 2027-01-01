# Trava do agente local em risco baixo
NIVEL: enxuto
OBJETIVO: em `RISCO: baixo`, `programador` e `testador` saem pelo `kit local` (OpenRouter ou Ollama); hoje isso é só texto de prompt e as sessões ignoram.
FORA: risco alto · `revisor` e `planejador` · edição pronta (`TROCAR`), que o kit aplica sem modelo · `adaptadores/`.

DECISOES
- Trava em `preparar` (`nucleo/despacho.mjs`), por onde passam Claude, Antigravity e OpenCode · descartado: um hook por adaptador, triplicaria a regra
- Falhou 1 vez no agente local, ou 1 rodada reprovada → nuvem liberada nessa task (decisão do usuário de 27/12/2026)
- Provedor fora do ar e edição pronta errada não contam como falha: parar e avisar, sem passar para a nuvem
- Falha guardada em `estado.falhouLocal[id]`, fora de `delegacoes`: `rodadas --zerar` recomeça a contagem, mas não apaga que o agente local já falhou

ACEITE
- dado o papel ligado em `local.papeis` e task de risco baixo, quando a nuvem tenta programar, então recebe o comando `kit local` pronto

## Tasks
### T-017: Barrar programador e testador da nuvem em risco baixo
- [x] Concluída
- TIPO: api · DEP: nenhuma · RISCO: seguranca
- OBJ: negar a delegação à nuvem quando o papel é do agente local e a task é de risco baixo, até a primeira falha dele
- LIB: nenhuma
- ARQ: nucleo/despacho.mjs · nucleo/local.mjs · nucleo/andamento.mjs · nucleo/estado.mjs · nucleo/autocorrigir.mjs · nucleo/rodar.mjs · cli.mjs · textos/agentes/_local/_delegar.md · testes/limites-chamadas-ia.test.mjs (teste)
- LER: nucleo/despacho.mjs:1-235 · nucleo/despacho.mjs:288-345 · nucleo/local.mjs:539-570 · nucleo/local.mjs:1700-1812 · nucleo/tarefas.mjs:138-166 · testes/apoio.mjs · testes/limites-chamadas-ia.test.mjs
- CONTRATO:
  ```js
  export function preparar(pedido) // { prompt } ou { negar }: novo motivo com o comando "kit local programador --task T-012"
  export function encerrar(cfg, agenteId, resposta, extra = {}) // extra.falhou: true → estado.falhouLocal[task] = 1; extra.respondeu: true no testador → estado.testadorLocal[task] += 1
  ```
- PADRÃO: copiar estilo das negativas de nucleo/despacho.mjs
- FAZER:
  1) `preparar`, depois do limite de rodadas: negar se `ia !== 'ollama'`, o agente é do kit, `cfg.local.ativo`, o papel (`testador` → `testar`, `programador` → `programar`) está em `cfg.local.papeis`, a task não é de risco alto, nenhuma rodada foi reprovada e `falhouLocal` está vazio
  2) a mensagem traz o modelo do papel e o comando com `--task` e, se o pedido tem `PASTA`, `--pasta`; diz que fora do ar é `local ligar` e, sem ligar, parar e avisar
  3) `encerrar` com `extra.falhou` grava `falhouLocal`
  4) `executarLocal` passa `falhou` quando a conferência do kit deu motivo, o pedido não era edição pronta (aplicada ou recusada) e a saída do teste não é falha de ambiente. Erro lançado pelo provedor não passa `falhou`, menos a chamada de ferramenta cortada repetida (500 "invalid tool call arguments"): o servidor está bom, quem falhou foi o modelo
  5) testador local em que o modelo respondeu `limites.maxTestadorPorTask` vezes → nuvem liberada para o testador; queda do provedor e edição pronta não contam
  5b) última chamada ao provedor caiu → não passa `falhou`, mesmo com o teste reprovado
  5c) `zerarRodadas(e, id)` em `nucleo/estado.mjs` grava `falhouLocal` se havia rodada reprovada e apaga a contagem; usam ela `rodadas --zerar`, `autocorrigir` e `rodar`; `concluir` e `desfazer` apagam `falhouLocal` e `testadorLocal`
  6) `_delegar.md`: escalar para a nuvem após 1 falha, não 2
- TESTES: risco baixo + programador na nuvem → negado com o comando · com `PASTA` → `--pasta` na mensagem · `programador-forte` sem falha → negado · `TDD: separado` + testador → negado com `local testador` · `ia: 'ollama'` → passa · risco fiscal → passa · local desligado → passa · papel fora de `papeis` → passa · após `falhou` → passa, e outra task continua negada · 1 rodada reprovada → passa · modelo que não altera nada → falha gravada e nuvem liberada · provedor fora do ar → continua negado · edição pronta que reprova, ou de trecho inexistente → continua negado · teste que cai por ambiente → continua negado · falha seguida de contagem zerada → nuvem liberada · testador local que respondeu no limite e contagem zerada → nuvem liberada · 2 quedas do provedor no testador, limite e contagem zerada → continua negado · provedor cai durante a correção → continua negado · rodada reprovada e contagem zerada → nuvem liberada · `desfazer` → negado de novo · chamada de ferramenta cortada até desistir → nuvem liberada
- NUNCA: mudar as travas de risco alto · passar para a nuvem quando o provedor está fora do ar
- PRONTO: `node --test testes/limites-chamadas-ia.test.mjs` e `npm test` verdes
