# Conversa menor: saídas e planejador
NIVEL: enxuto
OBJETIVO: pôr menos texto na conversa: saída longa vai para arquivo e o planejador abre só a faixa que precisa dos documentos.
FORA: saída de comando que falha (o Claude Code já corta com começo e fim) · Antigravity e OpenCode na T-036.

DECISOES
- `bashOutputMaxChars` do Claude Code (2.1.261 ou mais novo): acima do limite a saída vai para arquivo, com prévia · descartado: cortar no CLI do kit, não pegaria `cat`, `sed` e `git diff`, que são a maior parte
- 12000 caracteres; valor do usuário vence · descartado: 4000 (mínimo), forçaria reler quase tudo
- Índice com faixas no pacote do planejador · descartado: barrar leitura inteira, ele precisa dela para reescrever documento

ACEITE
- dado o kit instalado, quando um comando devolve mais de 12 mil caracteres, então a conversa recebe a prévia e o caminho
- dado um documento grande em docsDir, quando o planejador abre, então o pacote traz as seções com as linhas

## Tasks
### T-036: Limitar a saída de comando no Claude Code
- [x] Concluída
- TIPO: api · DEP: nenhuma · RISCO: baixo
- OBJ: gravar `bashOutputMaxChars` no settings do Claude ao instalar e tirar ao remover
- LIB: nenhuma
- ARQ: adaptadores/instalador.mjs · testes/hooks-claude.test.mjs (teste)
- LER: adaptadores/instalador.mjs:44-72
- CONTRATO:
  ```js
  export function ajustarSettings(s, instalar, servidor = null) // settings novo
  ```
- PADRÃO: copiar estilo de adaptadores/instalador.mjs:44-72
- FAZER: 1) instalar: sem valor → 12000; com valor → mantém 2) remover: tira só se for 12000
- TESTES: instalar sem valor → 12000 · com 50000 → 50000, também depois de remover · remover → settings original
- NUNCA: mexer em outra chave do settings
- PRONTO: `node --test testes/hooks-claude.test.mjs` verde

### T-037: Dar ao planejador o índice dos documentos
- [x] Concluída
- TIPO: api · DEP: nenhuma · RISCO: baixo
- OBJ: o planejador abrir a faixa certa em vez do documento inteiro
- LIB: nenhuma
- ARQ: nucleo/pacote.mjs · textos/agentes/planejador.md · testes/indice-docs.test.mjs (novo, teste)
- LER: nucleo/pacote.mjs:262-276 · nucleo/pacote.mjs:490-505 · testes/apoio.mjs
- CONTRATO:
  ```js
  export function indiceDocs(cfg, teto = 6000) // texto ou ''
  ```
- PADRÃO: copiar estilo de nucleo/pacote.mjs:262-276
- FAZER: 1) documento `.md` de docsDir com 12 KB ou mais, fora de `arquivo/`: uma linha com o nome e cada `##` ou `### T-xxx` com `ini-fim` 2) título dentro de bloco de código não conta 3) passou do teto → só os nomes dos que faltaram 4) pacote do planejador traz o índice; o texto dele manda ler por faixa
- TESTES: documento grande → seções com faixas certas · pequeno e `arquivo/` → fora · `##` em bloco de código → fora · teto pequeno → nome sem seções · nenhum grande → vazio · pacote do planejador → tem o índice; do programador → não tem
- NUNCA: barrar a leitura inteira
- PRONTO: `node --test testes/indice-docs.test.mjs` verde
