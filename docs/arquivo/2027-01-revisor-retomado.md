# Revisor retomado: aprovar só o código que ele leu
NIVEL: direto — 1 regra em 1 arquivo. Alternativa: proibir retomar revisor, se aparecer IA em que a leitura não passa pelo hook.

DECISOES
- Furo: revisor sem veredito, ou com mais de 2 h, sai de `emAndamento`; a limpeza de `editadoEm` apaga a edição e, retomado, ele aprova código que não viu
- Revisão a mais: retomado depois de reprovar, relê e aprova, mas a aprovação conta do início da 1ª rodada e nasce vencida
- Vale o que ele leu, não a hora em que foi retomado · motivo: retomar e abrir outro arquivo não prova que viu a edição
- Só conta a leitura que o adaptador afirma ser do arquivo inteiro (`inteiro: true`) · motivo: no Antigravity, `view_file_outline` e `view_code_item` chegam como leitura sem faixa; na dúvida, pede revisão a mais
- Arquivo que a IA corta sozinha também não conta: acima de 40.000 bytes, 800 linhas ou linha com mais de 2.000 caracteres
- Revisor local não manda `inteiro` · motivo: o executor corta a saída em 12.000 caracteres
- Leitura com faixa não conta · motivo: pode não incluir o trecho editado; no pior caso, pede uma revisão a mais

ACEITE
- dado revisor retomado, quando aprova, então a aprovação só vale se ele leu inteiro cada arquivo de ARQ depois da última edição

## Tasks
### T-028: Aprovação do revisor retomado valer só para o que ele leu
- [x] Concluída
- TIPO: api · DEP: nenhuma · RISCO: seguranca
- OBJ: revisor retomado não aprovar edição que não viu, e a aprovação de quem releu tudo valer
- LIB: nenhuma
- ARQ: nucleo/despacho.mjs · adaptadores/claude/hook.mjs · adaptadores/antigravity/hook.mjs · adaptadores/opencode/index.ts · testes/revisor-retomado.test.mjs (novo, teste)
- LER: nucleo/eventos.mjs:88-135 · testes/hooks-antigravity.test.mjs:1-50 · nucleo/despacho.mjs:286-340 · nucleo/despacho.mjs:380-412 · nucleo/despacho.mjs:434-504 · nucleo/estado.mjs:105-115 · nucleo/caminhos.mjs:1-60 · nucleo/vigia.mjs:84-95 · testes/revisao-vencida.test.mjs · testes/apoio.mjs
- CONTRATO:
  ```js
  // pedido de conferir/antes ganha:
  inteiro: boolean // a ferramenta devolve o arquivo todo; ausente = não prova nada
  // e.agentes[id] do revisor ganha:
  lidos: { [caminho absoluto com /]: hora } // última leitura liberada do arquivo inteiro
  // veredito do revisor, por task:
  desde // agora, se todo arquivo de ARQ editado depois de a.inicio foi lido inteiro depois da última edição; senão a.inicio
  // revisão em worktree: edição de ARQ no checkout principal depois de a.inicio → a.inicio
  ```
- PADRÃO: copiar estilo de nucleo/despacho.mjs
- FAZER:
  1) `registrarEdicao`: o corte conta `inicio` de todo revisor em `e.agentes`, não só dos em andamento. Enquanto o registro dele existe, ele pode ser retomado
  2) `conferir`: revisor, `acao === 'ler'`, `inteiro`, sem `faixa`, arquivo dentro do tamanho de DECISOES e sem motivo de bloqueio → grava a hora em `lidos`, com caminho absoluto resolvido como no resto do arquivo
  3) `encerrar`: `desde` por task, na raiz `a.worktree || cfg.raiz`, com a regra do CONTRATO; sem edição depois de `a.inicio`, continua `a.inicio`
  4) hooks mandam `inteiro`: Claude só `Read` sem `offset`, `limit` e `pages`; Antigravity só `view_file` e `read_file` sem StartLine e EndLine; OpenCode só `read` sem `offset` e `limit`
  5) a comparação de arquivo editado é a de `editadaDesde`, sem copiar a regra; caminho sem diferenciar maiúsculas no Windows
- TESTES: sem veredito → edita ARQ → edita outro arquivo → retomado sem ler aprova → vencida · `inicio` há 3 h, mesma sequência → vencida · reprova → edita → relê inteiro → aprova → vale, `concluir` passa com suíte verde e revisor novo é negado · o mesmo lendo só outro arquivo → vencida · sem ação nenhuma → vencida · lendo com faixa → vencida · relê e o arquivo é editado de novo antes do veredito → vencida · 2 arquivos editados e só 1 relido → vencida · lote com 2 tasks, só a relida vale · worktree: reler o arquivo do checkout principal não conta · pelo hook real do Antigravity: `view_file_outline` e `view_code_item` → vencida, `view_file` → vale · pelo hook real do Claude: `Read` → vale, com `limit` → vencida · arquivo acima de 40.000 bytes e arquivo com linha de 2.001 caracteres → vencida · leitura sem `inteiro` → vencida · worktree: ARQ editado no checkout principal depois do início, mesmo relendo a cópia → `desde` antigo, e a aprovação nasce vencida no checkout depois de integrar
- NUNCA: aceitar aprovação pela hora em que foi retomado · mudar `emAndamento` · mudar `e.sujo`
- PRONTO: `node --test testes/revisor-retomado.test.mjs testes/revisao-vencida.test.mjs` verde
