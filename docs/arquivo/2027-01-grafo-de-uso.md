# Saber quem usa cada arquivo, pelas ligações de import
NIVEL: enxuto — 3 tasks, 1 módulo novo. Alternativa: graphify, se um dia precisar de ligação entre funções em dezenas de linguagens.

DECISOES
- Ideia do graphify, sem instalar · motivo: ele exige Python e seria um segundo índice para manter em dia
- As ligações ficam no índice do `procurar` (`.kit/indice/`) · motivo: ele já relê só o que mudou
- O índice guarda o texto do import; o arquivo de destino é resolvido a cada consulta · motivo: criar ou apagar um arquivo muda o destino de quem não mudou
- Nada vai para o Obsidian · motivo: o grafo muda a cada edição, e as notas são lições que duram
- JS/TS por import, Delphi por `uses` · medido: 453 ligações em 28 ms no Donds-Logistica
- Serve para orientar: nenhuma trava decide por ele · motivo: import montado em tempo de execução não aparece
- `temLigacoes` (ligacoes.mjs) e `indiceDe` (procurar.mjs) exportados · motivo: `usos` e `checar-diff` usam os dois
- Import também acha `.d.ts` e aceita comentário dentro de `import()` · motivo: achado da revisão
- Assinatura alterada em arquivo apagado: `checar-diff` lista tudo junto, como antes · motivo: o import dele fica sem destino
- FORA: ligação entre funções, desenho do grafo, IA, apelido de tsconfig (`paths`; não existe nos 2 projetos), escolher testes pela ligação

ACEITE
- dado um arquivo, quando `kit usos <arquivo>`, então lista quem importa direto, quem depende por tabela e os testes ligados
- dada assinatura pública alterada, quando `checar-diff`, então separa quem importa o arquivo de quem só cita o nome

## Tasks
### T-024: Guardar as ligações de import no índice
- [x] Concluída
- TIPO: api · DEP: nenhuma · RISCO: baixo
- OBJ: saber, de cada arquivo de código, quem ele importa e quem o importa, sem reler o projeto
- LIB: nenhuma
- ARQ: nucleo/ligacoes.mjs (novo) · nucleo/indice.mjs · testes/ligacoes.test.mjs (novo, teste)
- LER: nucleo/caminhos.mjs:1-60 · nucleo/procurar.mjs:60-74 · nucleo/procurar.mjs:120-146 · testes/indice-procurar.test.mjs:1-45 · testes/apoio.mjs
- CONTRATO:
  ```js
  // ligacoes.mjs
  export function importsDe(rel, texto) // string[]: caminhos como escritos; Delphi: nomes de unit; outra linguagem: []
  export function montarLigacoes(indice) // { usa: Map<rel, Set<rel>>, usadoPor: Map<rel, Set<rel>> }
  export function dependentes(ligacoes, rel) // { diretos: string[], indiretos: string[] } em ordem alfabética, sem o próprio rel
  // indice.mjs: o objeto devolvido ganha
  importa: (rel) => string[]
  ```
- PADRÃO: copiar estilo de nucleo/indice.mjs
- FAZER:
  1) `importsDe` em `.js .mjs .cjs .ts .mts .cts .jsx .tsx`: `import ... from`, `import '...'`, `export ... from`, `import('...')`, `require('...')`, inclusive import em várias linhas; ignora `node:` e repetidos
  2) `importsDe` em `.pas .dpr .lpr .dpk`: tira comentário (`{ }`, `(* *)`, `//`) e texto entre aspas, lê toda cláusula `uses ... ;` e devolve os nomes; `X in 'X.pas'` vira `X`
  3) `abrirIndice` guarda `importa` na entrada do arquivo junto com `itens`; `ligacoes.mjs` entra em `VERSAO`
  4) `montarLigacoes`, destino entre `indice.arquivos`: relativo → o próprio, `.js`/`.mjs`/`.cjs`/`.jsx` trocado por `.ts`/`.mts`/`.cts`/`.tsx`, sem extensão + cada extensão, pasta + `/index` + cada extensão; nome de um `package.json` do projeto → `types`, `main` ou `exports["."]` se estiver na lista, senão `src/index.ts` ou `index.*` da pasta dele; unit Delphi → arquivo de mesmo nome, sem diferenciar maiúsculas; sem destino no projeto → ignora
  5) `dependentes` anda por `usadoPor` guardando os já vistos: import circular não trava
- TESTES: as 5 formas de import e a de várias linhas · `./a.js` acha `a.ts` · sem extensão e pasta com index · pacote do próprio projeto · biblioteca de fora ignorada · `uses` com comentário, `in '...'`, CRLF e maiúsculas trocadas · A→B→C: C tem B direto e A indireto · circular termina · 2ª consulta não relê arquivo e dá o mesmo resultado · arquivo novo passa a ser o destino de quem não mudou · índice de versão antiga é refeito
- NUNCA: mudar a resposta do `procurar` · dependência externa · caminho com `\` no resultado
- PRONTO: `node --test testes/ligacoes.test.mjs testes/indice-procurar.test.mjs` verde

### T-025: Comando `usos` e uso no planejamento
- [x] Concluída
- TIPO: api · DEP: T-024 · RISCO: baixo
- OBJ: mostrar quem usa um arquivo e os testes ligados a ele, e mandar o planejamento consultar isso
- LIB: nenhuma
- ARQ: nucleo/procurar.mjs · cli.mjs · textos/comandos/planejar.md · textos/agentes/orquestrador.md · README.md · testes/usos.test.mjs (novo, teste)
- LER: nucleo/ligacoes.mjs · nucleo/indice.mjs:60-116 · cli.mjs:28-60 · cli.mjs:296-316 · cli.mjs:1060-1072 · nucleo/procurar.mjs:1-74 · nucleo/procurar.mjs:140-148 · textos/comandos/planejar.md:8-16 · textos/agentes/orquestrador.md:10-16 · README.md:330-340 · testes/apoio.mjs
- CONTRATO:
  ```js
  // procurar.mjs
  export function usosDe(cfg, { arquivo, dir = '' }) // { rel, diretos, indiretos, testes, texto }
  ```
  ```
  USOS: src/frete.mjs
  DIRETO (2): src/nota.mjs, src/pedido.mjs
  POR TABELA (1): src/api.mjs
  TESTES (1): testes/frete.test.mjs
  ```
- PADRÃO: copiar estilo de nucleo/procurar.mjs
- FAZER:
  1) `usosDe`: abre o índice como `procurarDireto`, separa os testes com `ehTeste` e mostra até 30 nomes por linha, com `, … mais N`; grupo vazio mostra `nenhum`
  2) arquivo fora do índice → erro `não achei <arquivo> no projeto`; aceita `\`, `./` e maiúsculas trocadas; extensão sem suporte → erro `usos só lê JS, TS e Delphi`
  3) `cli.mjs`: `usos <arquivo> [--pasta <dir>]`, no mapa de opções e no de ajuda
  4) planejar.md, passo ENTENDER: arquivo que já existe e vai para ARQ → rode `{{KIT}} usos <arquivo>`; quem quebra com a mudança vai para ARQ ou LER, e teste ligado vai para LER
  5) orquestrador.md: `usos <arquivo>` na lista de comandos; README.md: uma linha abaixo de `procurar`
- TESTES: texto igual ao exemplo · nenhum uso · mais de 30 · as 3 formas de escrever o caminho · fora do projeto e extensão sem suporte dão o erro · `node cli.mjs usos` sem arquivo mostra o uso · `--pasta` lê a worktree
- NUNCA: gravar em `e.buscas` · chamar LLM
- PRONTO: `node --test testes/usos.test.mjs` verde

### T-026: Separar, no checar-diff, quem importa de quem só cita o nome
- [x] Concluída
- TIPO: api · DEP: T-024, T-025 · RISCO: baixo
- OBJ: o revisor ver primeiro quem de fato depende da assinatura alterada, sem documento no meio
- LIB: nenhuma
- ARQ: nucleo/revisao-rapida.mjs · testes/chamadores.test.mjs (novo, teste)
- LER: nucleo/ligacoes.mjs · nucleo/procurar.mjs:55-74 · nucleo/procurar.mjs:140-148 · nucleo/indice.mjs:60-116 · testes/apoio.mjs · testes/reducao-voltas.test.mjs:65-100
- CONTRATO:
  ```
  chamadores de calcularFrete: src/nota.mjs:3, src/pedido.mjs:8 · só citam o nome: src/outro.mjs:2
  ```
- PADRÃO: copiar estilo de nucleo/revisao-rapida.mjs
- FAZER:
  1) guardar de qual arquivo saiu cada assinatura alterada (`extrairSimboloAssinatura` já roda por arquivo)
  2) `buscarChamadores`: ocorrência em arquivo de `dependentes(...)`, direto ou indireto, daquele arquivo entra em `locais`; em outro arquivo de código entra em `citam`; documento sai. Até 10 em cada, com `locais` completo mesmo quando `citam` enche antes
  3) arquivo de linguagem sem ligações (C#, Python...) → tudo em `locais`, como hoje
  4) texto no formato do CONTRATO; sem `citam`, sem o trecho final; sem `locais` → `nenhum externo encontrado`
- TESTES: importa direto · importa por um index · só cita · documento some · mais de 10 citações não escondem quem importa · C# continua como hoje · `ok`, `precisaRevisorLlm` e `assinaturasAlteradas` iguais aos de antes
- NUNCA: mudar o que bloqueia ou o que pede revisor · falhar a checagem se o índice não abrir: volta ao modo de hoje
- PRONTO: `node --test testes/chamadores.test.mjs testes/reducao-voltas.test.mjs` verde
