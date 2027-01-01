# Revisão aprovada vence quando o código é editado depois
NIVEL: direto — 1 regra, usada em 4 pontos. Alternativa: assinatura do conteúdo revisado, se aparecer edição que não passa por `registrarEdicao`.

DECISOES
- Visto na T-022: revisor aprovou 12:11:48, edição 12:12:25, suíte verde 12:19; o kit barrou nova revisão e `fechar` publicou com a aprovação antiga
- Causa 1: `rodarSuite` apaga `e.sujo` ("falta testar"), e a trava do revisor usava o mesmo registro para "falta revisar"
- Causa 2: `fechar`, `concluir` e `integrar` só olham se há APROVADO, sem olhar edição posterior
- Registro próprio, `e.editadoEm`, que a suíte não apaga · motivo: são duas perguntas diferentes
- Só arquivo de ARQ da task vence a revisão · motivo: edição de outra task não muda o que foi revisado
- Integrar a worktree não vence a revisão da própria task; para outra task com o mesmo arquivo em ARQ é edição nova · motivo: o revisor dela não viu essa versão
- A aprovação vale desde o início da revisão, não do fim · motivo: o que mudou enquanto ele lia pode não ter sido visto
- FORA: edição pelo shell, que o kit não registra hoje

ACEITE
- dado APROVADO, edição em ARQ e suíte verde, quando delegar ao revisor, então o kit deixa; quando `fechar`, `concluir` ou `integrar`, então recusa e pede nova revisão

## Tasks
### T-023: Vencer a revisão quando a task é editada depois
- [x] Concluída
- TIPO: api · DEP: nenhuma · RISCO: seguranca
- OBJ: aprovação do revisor ou do checar-diff só valer para o código que foi revisado, mesmo depois de suíte verde
- LIB: nenhuma
- ARQ: nucleo/despacho.mjs · nucleo/andamento.mjs · nucleo/paralelo.mjs · nucleo/fechar.mjs · nucleo/estado.mjs · testes/revisao-vencida.test.mjs (novo, teste) · testes/nucleo.test.mjs (teste)
- LER: nucleo/despacho.mjs:176-196 · nucleo/despacho.mjs:395-453 · nucleo/andamento.mjs:72-115 · nucleo/paralelo.mjs:130-180 · nucleo/fechar.mjs:56-112 · nucleo/estado.mjs:1-10 · nucleo/testes.mjs:108-118 · nucleo/caminhos.mjs:1-50 · testes/worktree-fechar.test.mjs · testes/apoio.mjs
- CONTRATO:
  ```js
  // despacho.mjs
  export const registrarEdicao = (cfg, caminho, sessao, { revisadaEm = '' } = {}) // revisadaEm: ID da task cuja revisão já viu esta versão
  export function editadaDesde(e, t, raiz, quando) // boolean: arquivo de t.escrita, dentro de raiz, editado depois de quando, fora a integração da própria task
  export function revisorAprovou(e, t, raiz) // boolean: APROVADO e sem edição posterior
  ```
- PADRÃO: copiar estilo de nucleo/despacho.mjs
- FAZER:
  1) `VAZIO` de estado.mjs ganha `editadoEm: {}`; `registrarEdicao` grava nele `{ quando, de, antes }` (`de` = `revisadaEm`; `antes` = hora da edição anterior que não era dessa task) e tira as entradas mais velhas que toda aprovação guardada (`vereditos.*.revisor` e `revisoesRapidas`) e que toda revisão em andamento: não vencem nada
  2) trava do revisor: só nega se toda task do lote passa em `revisorAprovou`; a conferência por `sujo` continua
  3) `faltasDe`: APROVADO com edição posterior → `houve edição depois da revisão (delegue ao revisor de novo com "TASK: <id>")`, salvo task direta ou checar-diff válido; `revisaoRapidaValida` também vence com `editadaDesde`
  4) `fechar`: `jaRevisada` usa `revisorAprovou`, na worktree quando houver; vencida, segue pelo checar-diff, que aprova ou pede revisor
  5) `integrar`: aprovação vencida na worktree recusa com o mesmo texto; os arquivos integrados são registrados com `revisadaEm: id`, salvo integração forçada sem revisão válida
  6) veredito do revisor guarda também `desde` (início do agente); as comparações usam `desde ?? quando`
- TESTES: aprova → edita ARQ → suíte verde apaga `sujo` → revisor liberado, `faltasDe` acusa, `fecharLote` para em `revisor` · sem edição depois → revisor negado e sem falta · edição fora de ARQ → aprovação vale em `faltasDe` · nova aprovação depois da edição → vale · worktree editada depois da aprovação → `integrar` recusa · worktree sem edição depois → integra e, no checkout, a aprovação continua valendo · checar-diff aprovado e edição depois, com `sujo` limpo → `faltasDe` acusa `sem revisão` · integração forçada de aprovação vencida → segue vencida no checkout · integração de T-002, revisada ou direta, em arquivo que também é de T-001 aprovada → T-001 vence, T-002 não · edição enquanto o revisor lê → a aprovação nasce vencida, mesmo com outra edição depois · `fecharLote` com worktree vencida → para em `revisor` · duas aprovações, uma antiga e uma nova → a edição que vence a antiga não some
- NUNCA: mudar o que limpa `e.sujo` · aceitar aprovação vencida sem `--forcar`
- PRONTO: `node --test testes/revisao-vencida.test.mjs` verde
