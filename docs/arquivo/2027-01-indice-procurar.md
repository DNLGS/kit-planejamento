# Índice do procurar em disco, que se atualiza sozinho
NIVEL: direto — 1 módulo novo usado por `procurar`. Alternativa: SQLite (`node:sqlite`), descartado: experimental no Node 22 e sem ganho medido que pague.

DECISOES
- Medido em protótipo: 4.000 arquivos 4,5 s → 0,8 s; Donds-Logistica 1,1 s → 0,36 s; 152 buscas aleatórias e 18 mudanças com resposta idêntica
- Conferir tamanho, data de escrita e data de mudança (ctime) de cada arquivo a cada busca, sem vigia de pasta · motivo: mais simples e não fica velho
- Arquivo escrito há menos de 2 s é sempre relido · motivo: a data pode não distinguir duas escritas seguidas
- Índice em `.kit/indice/` do checkout principal, com `.gitignore` próprio (`*`) · motivo: guarda código do projeto e a worktree é apagada
- Versão do índice = data e tamanho dos módulos que extraem as declarações · motivo: reinstalar o kit refaz o índice
- Caminho do TypeScript do projeto entra na conferência · motivo: as declarações dependem dele
- `leitorUnico` (T-021) sai: o índice cumpre o papel

ACEITE
- dado um projeto já buscado e sem mudança, quando `procurar`, então nenhum arquivo de código é aberto
- dado qualquer mudança no projeto, quando `procurar`, então a resposta é a mesma de uma busca sem índice

## Tasks
### T-022: Guardar o índice do procurar em disco
- [x] Concluída
- TIPO: api · DEP: nenhuma · RISCO: baixo
- OBJ: `procurar` e o leitor local só relerem o arquivo que mudou desde a última busca
- LIB: nenhuma
- ARQ: nucleo/indice.mjs (novo) · nucleo/procurar.mjs · nucleo/checar.mjs · nucleo/local.mjs · README.md · testes/indice-procurar.test.mjs (novo, teste) · testes/sem-llm.test.mjs (teste)
- LER: nucleo/procurar.mjs · nucleo/checar.mjs:1-60 · nucleo/local.mjs:1448-1470 · nucleo/estado.mjs:60-90 · testes/apoio.mjs
- CONTRATO:
  ```js
  export function abrirIndice({ raiz, principal = '', lista, declaracoes, teto }) // { arquivos, texto(rel), declarados(rel), podeTer(rel, partes), itens(rel) }
  export const semAcento = (s) => string
  export function marcaTs(dir) // string; vazia sem TypeScript
  export function ordenar(itens, pergunta, { exatos, total, letras } = {}) // sem total e letras, igual a hoje
  export async function procurar({ dir, principal = '', pedido, perguntar, contexto, podeLer, log })
  ```
- PADRÃO: copiar estilo de nucleo/estado.mjs
- FAZER:
  1) `abrirIndice`: carrega, confere cada arquivo da lista, relê o que mudou, grava se algo mudou; sem `.kit` em `principal`, não grava
  2) gravação em arquivo temporário e troca; falhou, segue sem gravar; índice sem uso há 7 dias sai
  3) `procurarDireto` monta só os itens de arquivo que tem algum termo da pergunta; total e tamanho médio continuam os do conjunto inteiro
  4) `procurar` usa o mesmo índice; `local.mjs` passa `cfg.principal`
  5) `marcaTs(dir)` em `checar.mjs`: diz o TypeScript da pasta agora; mudou no disco, o próximo `acharTs` carrega o novo, mesmo em processo aberto
- TESTES: 2ª busca não abre arquivo · alterado, só ele é relido · novo, mesmo tamanho, mesma data, renomeado, apagado, ignorado, binário, Windows-1252, troca de commit → igual a sem índice · índice estragado é refeito · fora do git e sem segredo · worktree · TypeScript instalado, trocado e removido com o processo aberto · acima do teto · 6 processos juntos · leitor local
- NUNCA: gravar índice fora de `.kit` · guardar arquivo que `ehSegredo` reconhece · mudar a resposta
- PRONTO: `node --test testes/indice-procurar.test.mjs testes/sem-llm.test.mjs` verde
