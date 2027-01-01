# Procurar lê cada arquivo uma vez só
NIVEL: direto — 1 correção em 2 arquivos, sem mudar a saída. Alternativa: índice guardado em disco, se projeto com milhares de arquivos virar rotina.

DECISOES
- Causa medida: `procurar` abre cada arquivo 3 vezes (`indexar`, `mapa`, `ocorrencias`); abrir arquivo é mais da metade do tempo no Windows
- Protótipo com 4.000 arquivos: 8,2 s → 4,1 s; Donds-Logistica: 1,0 s → 0,72 s; saída idêntica
- Texto guardado só durante a busca, com teto de memória. Índice em disco ficou fora: mais código e risco de resposta velha

ACEITE
- dado um projeto com N arquivos, quando `procurar` com nome exato, então cada arquivo de código é lido 1 vez, com a mesma saída

## Tasks
### T-021: Ler cada arquivo uma vez só no procurar
- [x] Concluída
- TIPO: api · DEP: nenhuma · RISCO: baixo
- OBJ: `procurar` e `procurarDireto` lerem cada arquivo do disco uma vez por busca
- LIB: nenhuma
- ARQ: nucleo/procurar.mjs · nucleo/mapa.mjs · testes/sem-llm.test.mjs (teste)
- LER: nucleo/procurar.mjs:105-140 · nucleo/procurar.mjs:214-228 · nucleo/procurar.mjs:318-350 · nucleo/procurar.mjs:415-455 · nucleo/mapa.mjs · testes/sem-llm.test.mjs:1-24 · testes/apoio.mjs
- CONTRATO:
  ```js
  export function leitorUnico({ ler = lerTexto, teto = 100e6 } = {}) // (abs) => texto; guarda o texto até somar teto letras
  export function indexar(dir, arquivos, { ler = lerTexto } = {}) // sem o 3º argumento, igual a hoje
  export function mapa(arquivo, { faixa = null, max = 40, texto = lerTexto(arquivo) } = {}) // sem texto, igual a hoje
  ```
- PADRÃO: copiar estilo de nucleo/procurar.mjs
- FAZER:
  1) `leitorUnico`: devolve o texto guardado; senão lê, guarda se couber no teto e devolve
  2) `indexar` lê por `ler` e passa o texto a `porLinhas`, que o passa a `mapa`
  3) `ocorrencias(dir, arquivos, nome, ler)` lê por `ler`
  4) `procurar` e `procurarDireto` criam um `leitorUnico()` por chamada e o passam aos dois
- TESTES: `procurarDireto` com nome exato lê cada arquivo de código 1 vez · segunda chamada vê o arquivo alterado entre as duas · `leitorUnico` com teto menor que o texto relê a cada uso · dentro do teto lê 1 vez
- NUNCA: guardar texto entre chamadas · mudar a saída
- PRONTO: `node --test testes/sem-llm.test.mjs` verde
