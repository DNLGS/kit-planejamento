---
description: Planeja funcionalidade, correção ou projeto - sugere o tamanho do processo e a arquitetura, pesquisa e gera tasks prontas.
argumentos: "<o que você quer>"
---
ESTADO
!`{{KIT}} andamento`

PEDIDO: $ARGUMENTS

## 1. ENTENDER
- Obsidian primeiro: `{{KIT}} conhecimento buscar "<termos do pedido>" --todos`. Já foi tratado? O que achar vai para o DOSSIE, com o nome da nota.
- Localização: rode `{{KIT}} procurar "<termos/símbolo>"` (sem LLM) para achar onde vive, quem usa e teste existente; acione o agente `leitor` só quando precisar de resumo/explicação de fluxo ou se `procurar` escalar. 1 pedido por área.
- Arquivo que já existe e vai para ARQ → rode `{{KIT}} usos <arquivo>` (JS, TS e Delphi; sem LLM): quem quebra com a mudança vai para ARQ ou LER, e teste ligado vai para LER.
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

Decisão tomada pela regra Autonomia → anote em DECISOES com o motivo. Faltou informação não crítica → assuma o mais provável e marque `ASSUMIDO:` na task e no resumo final.

## 3. PESQUISAR (você, não o planejador)
Só o que o Obsidian não respondeu. Para cada lib ou serviço: já está no projeto? Versão? Assinatura exata, exemplo mínimo, limite, link oficial.
Preferência: o que já existe no projeto > biblioteca padrão > lib instalada > lib nova.

## 4. ESCREVER AS TASKS (direto em planos curtos · planejador em planos longos)
- **DIRETO** ou **ENXUTO com até 3 tasks** (`execucao.planejadorDireto !== false`): como você já leu o código e fechou o escopo, escreva o plano diretamente em `docsDir/planos/<nome>.md` (usando o formato exato de task do kit: `TIPO`, `DEP`, `RISCO`, `OBJ`, `LIB`, `ARQ`, `LER`, `CONTRATO`, `PADRÃO`, `FAZER`, `TESTES`, `NUNCA`, `PRONTO`) e rode `{{KIT}} validar` sem abrir sessão extra do `planejador`.
- **COMPLETO** ou **ENXUTO com 4+ tasks**: delegue ao `planejador`:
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
LER traz também o código que as tasks vão citar: o planejador só enxerga docsDir e LER. Banco → as migrações que criam ou mudam as tabelas do pedido, uma curta de exemplo e os arquivos de apoio dos testes.

COMPLETO: SPEC → DESIGN → PLAN → TASKS em sequência, sem esperar aprovação entre as etapas; confira cada uma com `validar` antes da próxima.

## 5. CONFERIR
- `{{KIT}} validar` → devolva os problemas ao planejador até zerar.
- Leia as tasks: alguém sem contexto executaria? Se não, o que falta vai para a task.

FIM: nível · tasks (ID, título, paralelas) · decisões tomadas · ASSUMIDOS · o que ficou fora. Informe que `/executar` (1 lote) ou `/rodar` (tudo automático com sessão nova por lote) está pronto; não peça permissão.
