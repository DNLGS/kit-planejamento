# Mostrar primeiro os testes que importam o arquivo
NIVEL: direto — 1 linha de saída vira 2. Alternativa: uma lista só com os diretos na frente, se a saída ficar longa.

DECISOES
- Visto em `usos nucleo/ligacoes.mjs`: 45 testes em ordem alfabética, corte em 30, teste direto podia cair no "mais 15"

## Tasks
### T-027: Separar testes diretos dos ligados por tabela no usos
- [x] Concluída
- TIPO: api · DEP: nenhuma · RISCO: baixo
- OBJ: teste que importa o arquivo nunca ficar escondido pelo corte de 30 nomes
- LIB: nenhuma
- ARQ: nucleo/procurar.mjs · testes/usos.test.mjs (teste)
- LER: nucleo/procurar.mjs:146-165
- CONTRATO:
  ```
  TESTES DIRETOS (1): testes/frete.test.mjs
  TESTES POR TABELA (0): nenhum
  ```
- PADRÃO: copiar estilo de nucleo/procurar.mjs
- FAZER: 1) no lugar da linha TESTES, as duas do CONTRATO, cada uma com seu corte de 30 · 2) `testes` no retorno passa a trazer os diretos antes dos outros
- TESTES: texto igual ao exemplo · 32 testes por tabela não escondem 1 direto de nome `z` · nenhum uso mostra 4 linhas com `nenhum`
- NUNCA: mudar DIRETO e POR TABELA
- PRONTO: `node --test testes/usos.test.mjs` verde
