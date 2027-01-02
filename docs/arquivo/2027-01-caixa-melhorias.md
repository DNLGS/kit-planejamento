# Caixa de melhorias mais útil
NIVEL: direto
OBJETIVO: corrigir `dc8ca5`, `a4bab6` e `ae506d` da caixa de melhorias.
FORA: `02fdf6` e `8ed3bc`.

DECISOES
- Chave da recusa de shell inclui o programa recusado (sem o `cd` da frente) · descartado: o comando inteiro, cada variação viraria um item
- Motivo do `FALTA` vai no `alvo`, que não entra na chave

ACEITE
- dado duas recusas de programas diferentes, quando registradas, então são dois itens
- dado o agente local que devolve `FALTA` sem gravar, quando registrado, então o alvo traz a linha do `FALTA`
- dado documento perto do limite, quando o planejador recebe o pacote, então há a saída `FALTA` para pedido de um arquivo só

## Tasks
### T-038: Separar recusas por programa, guardar o FALTA e dar saída no limite de linhas
- [x] Concluída
- TIPO: api · DEP: nenhuma · RISCO: baixo
- OBJ: o registro dizer qual recusa e qual falta aconteceu
- LIB: nenhuma
- ARQ: nucleo/melhorias.mjs · nucleo/local.mjs · nucleo/pacote.mjs · testes/melhorias-dedup.test.mjs (teste) · testes/vigia.test.mjs (teste) · testes/atritos.test.mjs (teste)
- LER: nucleo/melhorias.mjs:147-152 · nucleo/local.mjs:1554-1560 · nucleo/pacote.mjs:529-534
- CONTRATO:
  ```js
  const molde = (x) // string; recusa "só roda" termina com " [programa]"
  ```
- PADRÃO: copiar estilo de nucleo/melhorias.mjs:147-152
- FAZER: 1) chave com o programa do alvo 2) alvo do vigia com a linha do FALTA 3) aviso PERTO DO LIMITE diz quando devolver FALTA
- TESTES: `type` e `sed` → 2 itens · mesmo programa com `cd` na frente → 1 item · alvo traz o FALTA · pacote do planejador traz a saída
- NUNCA: mudar a chave dos outros tipos
- PRONTO: `node --test testes/melhorias-dedup.test.mjs testes/vigia.test.mjs testes/atritos.test.mjs` verde
