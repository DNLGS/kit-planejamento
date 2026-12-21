---
description: Planeja funcionalidade, correção ou projeto - sugere o tamanho do processo e a arquitetura, pesquisa e gera tasks prontas.
argumentos: "<o que você quer>"
---
ESTADO
!`{{KIT}} andamento`

PEDIDO: $ARGUMENTS

## 1. ENTENDER
- Obsidian primeiro: `{{KIT}} conhecimento buscar "<termos do pedido>" --todos`. Já foi tratado? O que achar vai para o DOSSIE, com o nome da nota.
- Leitor: onde isso vive hoje, quem usa, teste existente. 1 pedido por área.
- Bug: ache a causa antes de planejar. Sem causa → a 1ª task é reproduzir.

## 2. TRIAGEM (sugira, com motivo)
| Nível | Quando | Gera |
|---|---|---|
| DIRETO | correção ou ajuste · até 3 arquivos · não muda contrato nem dados | 1 task (teste + código juntos) em `planos/` |
| ENXUTO | funcionalidade em 1 módulo · 2 a 5 tasks | 1 arquivo em `planos/` |
| COMPLETO | projeto novo · vários módulos · contrato público ou banco | SPEC → DESIGN → PLAN → TASKS |

- RISCO fiscal, dinheiro, dados ou segurança: mais teste e revisão, não mais documento.
- Projeto ou módulo novo: sugira também a arquitetura (camadas simples · monólito modular · hexagonal · script único...). A mais simples que atende; diga qual descartou e por quê.
- Padrão existente no projeto vence preferência.

Escolha o nível e siga, sem esperar resposta. Registre: `NIVEL: <x> — <motivo>. Alternativa: <y>, se <condição>.`

## AUTONOMIA (detalhe da regra Autonomia)
- Dúvida, pendência ou escolha entre opções: decida pela melhor (padrão do projeto > mais simples > mais reversível), anote em DECISOES com o motivo e siga. Não pergunte.
- Pergunte só se for CRÍTICO: ação irreversível ou destrutiva (apagar dados, migração sem volta) · dinheiro, dado real de produção ou segurança em que o palpite errado causa dano · pedido ambíguo cujas leituras geram planos incompatíveis e nada no projeto desempata. Uma pergunta, com recomendação.
- Commits e comentários de código: decida você, sem pedir. Commit segue as regras do `/executar` (git status, stage por caminho explícito, testes antes, sem push). Comente só o porquê não óbvio.
- Faltou informação não crítica: assuma o mais provável, marque `ASSUMIDO:` na task e no resumo final.

## 3. PESQUISAR (você, não o planejador)
Só o que o Obsidian não respondeu. Para cada lib ou serviço: já está no projeto? Versão? Assinatura exata, exemplo mínimo, limite, link oficial.
Preferência: o que já existe no projeto > biblioteca padrão > lib instalada > lib nova.

## 4. DELEGAR AO PLANEJADOR
```
NIVEL: DIRETO | ENXUTO | COMPLETO
LER: <arquivos e faixas que o leitor apontou>
DOSSIE
PEDIDO: ...
DECISOES: ...
LIB: nome versão · assinatura · exemplo · link
ONDE: arquivo:linha — o que tem
FORA: ...
```
COMPLETO: SPEC → DESIGN → PLAN → TASKS em sequência, sem esperar aprovação entre as etapas; confira cada uma com `validar` antes da próxima.

## 5. CONFERIR
- `{{KIT}} validar` → devolva os problemas ao planejador até zerar.
- Leia as tasks: alguém sem contexto executaria? Se não, o que falta vai para a task.

FIM: nível · tasks (ID, título, paralelas) · decisões tomadas · ASSUMIDOS · o que ficou fora. Informe que `/executar` (1 lote) ou `/rodar` (tudo automático com sessão nova por lote) está pronto; não peça permissão.
