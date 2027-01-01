# Kit de agentes

**Você descreve o que quer. O kit planeja, escreve o teste, programa, revisa, compila, faz o commit e abre o PR, com trava em cada passo.**

Funciona no Claude Code, no OpenCode e no Antigravity, com parte do trabalho num modelo local (Ollama) se você quiser.

[![testes](https://github.com/DNLGS/kit-planejamento/actions/workflows/testes.yml/badge.svg?branch=main)](https://github.com/DNLGS/kit-planejamento/actions/workflows/testes.yml)
![Node 22+](https://img.shields.io/badge/node-22%2B-339933?logo=nodedotjs&logoColor=white)
![Zero dependências](https://img.shields.io/badge/depend%C3%AAncias-0-blue)

[Instalar](#instalar) · [Comandos](#comandos) · [O que muda na sua máquina](#o-que-muda-na-sua-máquina) · [Modelo local](#agente-local-ollama) · [Terminal](#uso-fora-do-chat) · [Guia do dia a dia](COMO-USAR.md)

## Por que existe

Uma IA programando sozinha costuma errar do mesmo jeito: mexe em arquivo que ninguém pediu, ajusta o teste para ele passar, lê o projeto inteiro até perder o fio e diz "pronto" sem ter compilado.

Pedir no prompt para ela não fazer isso ajuda pouco. O kit resolve de outro jeito:

- **Cada agente faz um serviço só.** Quem escreve o código não altera o teste; quem revisa não corrige.
- **O escopo é uma lista fechada.** A task diz quais arquivos podem ser lidos e alterados. Fora dela, a ferramenta é bloqueada antes de rodar.
- **A trava é código, não conselho.** São hooks e verificações em Node, fora do modelo.
- **"Pronto" precisa de prova.** Task só fecha com build e suíte verdes; passar por cima exige `--forcar` com o motivo.

## Como funciona

```
/kit-planejar corrigir o frete de MG, deve ser 18,00 e está saindo 25,00
/kit-executar
```

```mermaid
flowchart LR
    planejar["/kit-planejar"] --> validar["validar"]
    validar -->|lacuna| planejar
    validar -->|ok| testador["testador"]
    testador --> programador["programador"]
    programador --> revisor["revisor"]
    revisor -->|reprovado| programador
    revisor -->|aprovado| prova["build e suíte"]
    prova -->|vermelho| programador
    prova -->|verde| entrega(["commit e PR"])
```

O tamanho do processo acompanha o do pedido. Correção pequena e sem risco vira uma task só, sem SPEC e sem revisão. Projeto novo ganha SPEC, DESIGN, PLAN e TASKS. Tasks que não dividem arquivo rodam em paralelo, até 4 por vez, cada uma na sua worktree. Depois de 3 rodadas reprovadas, o kit para e mostra os achados.

### A task é o contrato

```
### T-012: Validar CFOP na emissão
- [ ] Concluída
- TIPO: api · DEP: T-011 · RISCO: fiscal
- OBJ: rejeitar CFOP incompatível com UF antes do envio
- LIB: zod 4.6 (já no projeto) · API: z.string().regex(re) · fonte: <link>
- ARQ: src/cfop.ts (novo) · src/emitir.ts · tests/cfop.test.ts (novo, teste)
- LER: src/cte.ts:1200-1380 · src/tipos.ts
- CONTRATO:
  function validarCfop(cfop: string, ufOrig: string, ufDest: string): string
- PADRÃO: copiar estilo de src/ncm.ts:40-88
- FAZER: 1) 1º dígito x UF 2) devolver mensagem ou vazio
- TESTES: 5353 SP SP → vazio · 5353 SP RJ → erro · vazio → erro
- NUNCA: mudar emitir() (AR-01)
- PRONTO: `node --test tests/cfop.test.ts` e `npm test` verdes
```

`ARQ` é o que pode ser alterado, `LER` é o que pode ser aberto, `PRONTO` é a prova. Task mal escrita não chega ao programador:

```
$ node ~/.kit-agentes/cli.mjs validar
T-012: ok
T-013:
  - CONTRATO ainda com lacuna (<preencher>, TODO ou "a definir")
  - ARQ src/frete.mjs: não existe; marque (novo) ou corrija
  - LER src/grande.mjs: 900 linhas; informe a faixa (arquivo:ini-fim)
  - RISCO dinheiro: pede 3+ casos em TESTES (sucesso, erro e borda), há 1
  - TESTES definidos, mas ARQ não tem arquivo de teste
  - LIB axios: não está no manifesto; marque (instalar) ou corrija
1/2 prontas para executar
```

### As travas em ação

| A IA tenta | O kit responde |
|---|---|
| programador altera `src/cte.mjs`, que a task só deixa ler | `src/cte.mjs: fora de ARQ da T-012. Não contorne.` |
| programador altera o teste para ele passar | `tests/cfop.test.mjs: programador não altera teste.` |
| `rm -rf dist` | `comando perigoso (rm recursivo forçado)` |
| `git add .` | `comando perigoso (git add em massa; use caminhos explícitos)` |
| `psql -c "delete from notas"` | `comando perigoso (DELETE sem WHERE)` |
| abrir o `.env` | `.env: arquivo de segredo. Use o .env.example` |
| ler inteiro um log de 80 KB | `grande.log: 80 KB. Não leia inteiro aqui.` |
| `git commit -m 'explica o rm -rf'` | passa: é só texto |

### Quem faz o quê

| Papel | Modo | Faz | Altera |
|---|---|---|---|
| orquestrador | LLM | conversa, pesquisa, decide e delega | config e git; não programa |
| planejador | LLM | escreve documentos e tasks | só a pasta de documentos |
| testador | LLM | escreve o teste que falha primeiro | só os testes da task |
| programador | LLM | faz o teste passar | só o código da task |
| revisor | LLM | procura defeito no diff | nada |
| leitor | híbrido (CLI → LLM) | `kit procurar` resolve buscas objetivas sem LLM; agente `leitor` entra só para resumo/fluxo, arquivo >30 KB ou após `procurar` (gate no hook); com `ler` no agente local, a nuvem só entra se ele falhar | nada |
| escriba | híbrido (CLI → LLM) | `kit aprendizados processar` descarta ruído/duplicatas/já no Obsidian e converte itens estruturados sem LLM; agente `escriba` entra só se sobrarem itens ambíguos (gate no hook); com `anotar` no agente local, a nuvem só entra se ele falhar | nada; o kit grava no Obsidian |
| build (`kit compilar`) | comando CLI (sem LLM) | compila, grava prova e veredito no estado (subagente LLM bloqueado) | nada |
| verificação (`kit verificar`) | comando CLI (sem LLM) | roda suíte, lint, cobertura, `PRONTO` e formato, gravando prova e veredito (subagente LLM bloqueado) | nada |

Cada papel LLM pode usar um modelo diferente, na nuvem ou local: `/kit-configurar`. Em task direta, de infra ou de config, o programador escreve também o teste.

## Instalar

Precisa de Node 22 ou mais novo (`node --version`), git e Claude Code, OpenCode ou Antigravity.
Windows e Linux são testados na CI. No macOS a suíte ainda não passa na CI: use por sua conta.

```powershell
git clone https://github.com/DNLGS/kit-planejamento.git
```

```powershell
cd kit-planejamento
```

Veja o que vai mudar, sem alterar nada:

```powershell
node cli.mjs instalar --ia claude --simular
```

Se estiver de acordo:

```powershell
node cli.mjs instalar --ia claude
```

Para OpenCode, `--ia opencode`; para Antigravity, `--ia antigravity`. Sem `--ia`, instala nas três. Depois feche e reabra a IA.

Em cada projeto, uma vez: abra a IA na pasta e digite `/kit-iniciar`. Para conferir se está tudo ligado:

```powershell
node "$HOME\.kit-agentes\cli.mjs" doutor
```

- **Atualizar**: `git pull` na pasta do clone e instale de novo.
- **Pasta do clone**: pode ser apagada, tudo fica em `~/.kit-agentes`. Só a autocorreção do kit precisa dela.
- **Desinstalar**: `node "$HOME\.kit-agentes\cli.mjs" instalar --remover`

## Comandos

| Comando | Faz |
|---|---|
| `/kit-novo` | guia entrevista para projeto do zero, cria base do kit, docs e 1ª sprint |
| `/kit-iniciar` | detecta stack e comandos, cria `.kit/config.json` e `AGENTS.md` |
| `/kit-planejar` | escolhe o tamanho (direto, enxuto, completo), pesquisa e gera as tasks |
| `/kit-executar` | teste → código → revisão → verificação → fechamento, commit e PR com merge (se houver GitHub ou GitLab), em paralelo quando dá |
| `/kit-rodar` | executa todas as tasks em sequência automática, com sessão nova por lote e resumo só de decisões críticas |
| `/kit-investigar` | investiga um bug (evidência, reprodução e causa raiz) sem editar código |
| `/kit-revisar` | revisa e verifica, sem corrigir |
| `/kit-andamento` | onde parou e o próximo passo |
| `/kit-conhecimento` | lê uma documentação e guarda no Obsidian o que é necessário |
| `/kit-configurar` | modelo por tipo de tarefa, na nuvem ou no Ollama, neste projeto ou em todos |
| `/kit-configurar-global` | configura os modelos globais da máquina (`~/.kit-agentes/padrao.json`) para todos os projetos |
| `/kit-melhorias` | falhas e sugestões sobre o próprio kit, com proposta de correção |

Exemplos e qual usar em cada situação: [COMO-USAR.md](COMO-USAR.md).

## O que muda na sua máquina

Leia antes de instalar: algumas travas valem em **todos** os projetos, e o `/kit-executar` publica sozinho.

**Arquivos.** Agentes, comandos e hooks entram na pasta global da IA: `~/.claude`, `~/.config/opencode` ou `~/.gemini/config/plugins/kit-agentes`. No Claude Code os hooks vão no `settings.json`, e o resto dele fica como está. Arquivo seu com o mesmo nome é trocado, com cópia em `~/.kit-agentes/backup/`. Desinstalar não devolve essa cópia: restaure à mão.

**Em todos os projetos**, mesmo sem `/kit-iniciar`, a IA:

- não roda comando destrutivo (`rm -rf`, `git push --force`, `git reset --hard`, `git add .`, `git checkout -- pasta/`, `find -delete`...), também por apelido, abreviação ou com opção no meio, como `git -C pasta`. Citar um deles em mensagem de commit, `echo`, busca ou script Node/Python que só mexe em texto não bloqueia;
- não lê inteiro arquivo acima de 60 KB, nem pela ferramenta de leitura nem por `cat`, `type` ou `Get-Content` no terminal (`limites.kbLeituraOrquestrador` muda o limite);
- não abre arquivo de segredo (`.env`, `.pfx`, chaves), no Claude Code e no Antigravity. No OpenCode a trava vale só para os subagentes.

**Em projeto com kit:**

- Código editado e não compilado → a IA roda sozinha `kit compilar` antes de encerrar (sem gastar subagente LLM), e `concluir` só aceita task com build verde. Ele acha o comando em Node (script `build`), .NET e Delphi (um `.dproj` na raiz); outro caso, preencha `comandos.build`. No Delphi o executável sai em `%TEMP%\kit-build`, sem tocar no do projeto.
- A suíte roda quando a IA encerra a resposta depois de editar código. Com várias sessões no mesmo projeto, só a que editou é avisada da falha.
- Tasks em paralelo usam worktrees em `.worktrees/`, dentro do projeto e ignoradas pelo git só neste clone. Com Vitest ou Jest, exclua essa pasta na config de teste.
- Arquivo Windows-1252 (Delphi antigo): os agentes leem e alteram por `cli.mjs ler <arquivo> <início-fim>` e `cli.mjs trocar <arquivo>`, que mantêm acento e quebra de linha. A cópia de antes fica em `%TEMP%\kit-edicoes`.

**Commit, PR e merge automáticos.** `/kit-executar` faz commit assim que pronto, sem pedir OK (em paralelo, um por task). Com `origin` no GitHub ou no GitLab, também abre o PR/MR, espera o CI, faz o merge e atualiza o checkout. Precisa do [GitHub CLI](https://cli.github.com) (`gh auth login`) ou do `glab` (`glab auth login`); sem ele ou sem remoto, fica no commit local.

- O PR vai para a branch padrão do repositório. Se você está em `develop`, `staging`, `homolog` ou `release`, vai para ela mesma.
- Leva **todos** os commits locais que ainda não estão no remoto, inclusive os seus. Merge na branch padrão pode disparar deploy, se o repositório tiver.
- Sem CI no repositório, o kit faz o merge sozinho, com a suíte local verde e a varredura de segredos feita. Com `"mergeSemCi": false`, o PR fica aberto para você; só o que muda apenas documentos entra direto. Se há CI de PR e nenhum check aparece, ele não faz o merge e avisa.
- Não publica com suíte ou build vermelho, conflito, CI reprovado, arquivo de segredo nos commits ou chave e token de formato conhecido (GitHub, AWS, Google, Stripe, chave privada...) dentro de qualquer arquivo. Senha comum escrita no código ele não reconhece.
- Não passa por cima de aprovação obrigatória: o PR fica aberto.

**Para desligar**, no `.kit/config.json` do projeto ou em `~/.kit-agentes/padrao.json` (todos os projetos):

| Opção | Efeito |
|---|---|
| `"publicarAoConcluir": false` | fica no commit local, sem PR |
| `"mergeSemCi": false` | em repositório sem CI, deixa o PR aberto para você fazer o merge (o padrão, `true`, faz o merge) |
| `"publicacao": { "modo": "direto" }` | push direto na branch atual, sem PR/MR; as mesmas conferências valem (o padrão, `auto`, usa PR/MR) |
| `"compilarAoEncerrar": false` | não chama o construtor ao encerrar |
| `"testarAoEncerrar": false` | não roda a suíte ao encerrar |
| `"autocorrigir": { "ativo": false }` | não tenta corrigir o próprio kit no `/kit-rodar` |

Sem commits numa execução só: `/kit-executar sem commits`.

**Limite:** os hooks cobrem as ferramentas do agente. Um teste do projeto ainda pode ler qualquer arquivo enquanto roda.

## Conhecimento no Obsidian

O que a IA aprende num projeto fica no seu vault, e ela procura lá antes de pesquisar de novo. O kit grava direto nos arquivos: não precisa do Obsidian aberto nem de plugin.

```
<vault>/Kit/Geral/                 vale para todos os projetos
<vault>/Kit/Projetos/<projeto>/    Documentos/ · Aprendizados/ · PENDENTES.md
```

- Um só vault na máquina: é achado sozinho. Mais de um: `node ~/.kit-agentes/cli.mjs conhecimento vault "<pasta>"` (vale para todos os projetos).
- O kit só lê e grava dentro de `Kit/`. Nota sua colocada ali também entra na busca. O trecho achado vai para a IA junto com o pedido.
- Sem vault, nada se perde: as anotações esperam na fila `.kit/fila/`. Sem Obsidian, `conhecimento local` usa `~/.kit-agentes/conhecimento/`.
- Opções em `"obsidian"` no `.kit/config.json`: `vault`, `pasta` (padrão `Kit`) e `projeto` (padrão: nome da pasta; mude se dois projetos têm pasta com o mesmo nome).
- Aprendizados antigos em `docs/aprendizados` ainda são lidos, depois do Obsidian. Para copiar: `conhecimento migrar`.
- SPEC, planos e tasks continuam no projeto.

<details>
<summary><b>PDF, Word e Excel</b></summary>

`/kit-conhecimento` converte para `.md` com o [MarkItDown](https://github.com/microsoft/markitdown), da Microsoft: pdf, docx, pptx, xlsx, xls, msg, epub e html. Roda na sua máquina, sem enviar o documento a um serviço de conversão. Instale uma vez:

```powershell
winget install --id astral-sh.uv -e
```

Reabra o terminal e rode:

```powershell
uv tool install --python 3.12 "markitdown[pdf,docx,pptx,xlsx,xls,outlook]"
```

Sem ele o resto funciona igual. PDF digitalizado (só imagem) não tem texto para converter: a IA é avisada para ler as páginas. `.doc`, `.ppt` e `.odt`: salve antes no formato novo.

</details>

## Agente local (Ollama)

Dá para passar leitura, testes, programação e verificação para um modelo na sua placa e economizar cota da nuvem. Vem desligado. Para ligar:

```
/kit-configurar local ativo sim
```

Modelo pequeno erra mais com pedido grande e não percebe o próprio erro. Por isso o kit pede uma função por vez, confere cada gravação, devolve ao modelo o teste que falhou e não confia no relato: "FEITO" desmentido pelo teste vira `FALTA`.

O padrão é `qwen3.5:9b`, com `ornith-1.5:9b` de reserva. Em 5 tasks de programação, 2 voltas, numa placa de 8 GB, o primeiro acertou 7 de 10 e o segundo 6 de 10, cada um resolvendo tasks que o outro errou. Meça na sua máquina com `local benchmark`.

<details>
<summary><b>Como o kit ajuda o modelo pequeno a acertar</b></summary>

**Escrever**

- **Arquivo novo por partes** (JS e TS, em projeto com TypeScript): pede o esqueleto, validando que todas as funções pedidas entraram, depois uma função por vez, e a cada uma manda só o item dela (compactando funções já prontas se o arquivo ficar grande). **Arquivos de teste novos** saem em lotes curtos, 2 casos por vez, quando `TESTES` tem 3 ou mais casos. Em arquivo JS/TS existente, `editar_funcao` substitui uma função ou método inteiro pelo nome, sem copiar o trecho antigo. Para desligar: `"local": { "porPartes": false }`.
- **Edição pronta sem modelo**: `TROCAR: <arquivo>` no pedido, com blocos `<<<<<<<`, `=======`, `>>>>>>>` em linhas inteiras.
- **Guia compacto da linguagem**: programador e testador locais recebem (~220 tokens) os globais que nunca se importam, evitando alucinação como `import { Error } from 'std:errors'`, a stdlib real, a config do compilador e a lista fechada de pacotes do manifesto. Suporta JS, TS, Python, C#, Go, Rust, Java e Delphi; dá para estender com notas em `Kit/Geral/Linguagens/<linguagem>.md`. Inspecione com `local guia [arquivo|linguagem]`; para desligar: `"local": { "guiaLinguagem": false }`.
- **Instruções curtas**: próprias, em `textos/agentes/_local/`, e no pedido de cada função nada das outras. Do arquivo de exemplo que não cabe inteiro vão as funções parecidas com o pedido.

**Conferir**

- **A cada gravação**: sintaxe de JS, JSON, Python (se `python` instalado) e Go (se `gofmt` instalado), e tipos em TypeScript. Import que falta, extensão `.js` faltando (ESM/NodeNext) e `import type` (`verbatimModuleSyntax`) o próprio kit acerta, sem gastar tentativa do modelo. Outras linguagens não são conferidas, e o retorno diz isso.
- **Nome inventado, também em arquivo de teste** (TypeScript): pacote, exportação e método de biblioteca que não existem são barrados. O que ainda falta criar no próprio projeto continua permitido, porque o teste nasce antes.
- **Declaração real no erro**: a assinatura do método parecido e os campos do tipo pedido, em vez de só "não existe".
- **Esqueleto que nasce errado é recusado**: arquivo de teste no lugar do código, falta do que o CONTRATO exporta (task com um arquivo de código só), construtor que recebe valores e não guarda nada e, em JavaScript, sintaxe de TypeScript, import de arquivo ou pacote que o projeto não tem e código que o Node recusa ao carregar, como nome declarado duas vezes (precisa de TypeScript no projeto).
- **O relato não vale sozinho**: o retorno termina com `CONFERIDO PELO KIT` (arquivos alterados, compilação e o teste da task).

**Corrigir**

- **Teste reprovado volta para o modelo**: compila, mas o teste do PRONTO falha → ele recebe o caso de teste, a falha e a função, uma falha por vez, e para depois de 3 voltas sem melhora. Só fica a versão que falha menos. Falha de ambiente (banco fora do ar, comando que não existe) não vira correção. Passar no teste não prova a regra: o retorno cita as funções mudadas e alerta se alguma perdeu `throw` ou validações. Para desligar: `"local": { "corrigirPeloTeste": false }`.
- **Segunda tentativa limpa**: se o `programador` termina com erro de compilação ou teste do `PRONTO` reprovado, o kit restaura os arquivos e tenta de novo no modelo `fallback` (`"fallbackAoFalhar": true`) e/ou no mesmo modelo (`"tentativas": 2` para Best-of-N), ficando sempre com a versão que falha menos.
- **Pesquisa na internet** (programador e testador; **desligada por padrão**): ligada, o modelo tem a ferramenta `pesquisar_internet`, e o kit pesquisa sozinho quando a correção pelo teste não resolve (erro de método, exportação ou código do Node; API pouco comum no código, como `Intl.DurationFormat`; ou o próprio modelo diz que falta informação) e quando o mesmo erro volta na conversa.
  - Não pesquisa erro de lógica ou de regra: aí o que resolve é o teste.
  - Fontes fixas: MDN, documentação do Node, npm (só pacote que já está no `package.json`) e Stack Overflow. Até 3 pesquisas por task.
  - Só a pergunta sai da máquina, sem nome do projeto, nome composto de função ou arquivo da task (`validarCfop`), caminhos, links, e-mails e números longos.
  - A resposta fica em `Kit/Pesquisas` no Obsidian, com fonte e data, e é reaproveitada por 180 dias. Teste verde → a nota vira "confirmada por teste" e entra nos aprendizados pendentes da sua aprovação. Teste vermelho → não é reaproveitada.
  - Para ligar: `"local": { "pesquisarNaInternet": true }`. Com o `qwen3.5:9b`, em 3 tasks de API pouco comum e 3 voltas, não trouxe acerto (0 de 9 com e sem) e levou 71% mais tempo. Outro modelo pode aproveitar melhor: meça antes de deixar ligada.

**Ler**

- **Leitor com lista fechada**: o kit indexa o projeto (declarações, rotas, casos de teste, títulos de documento), e o modelo só escolhe entre lugares que existem. Todo trecho citado é conferido no arquivo; a linha quem dá é o kit. `NÃO ACHEI` só depois de duas voltas e com a lista do que foi olhado. Nome de código citado na pergunta (`renovarToken`) é buscado pelo kit no projeto inteiro. Para desligar: `"local": { "leitorPorMapa": false }`.

**Memória, contexto e amostragem**

- **Só pesa para quem usa**: as regras de como delegar ao Ollama (`textos/agentes/_local/_delegar.md`) entram no início da sessão só com `local.ativo` ligado. Ligou no meio da sessão: reabra, ou `local regras`.
- **Modelo na memória por 30 minutos** entre uma delegação e outra (`"manterCarregado": "30m"`; o padrão do Ollama é 5). Para liberar antes: `ollama stop <modelo>`.
- **Aviso quando o contexto estoura**: o Ollama cortaria o começo do pedido em silêncio. O kit compacta resultados antigos em lote quando o prompt passa de 78% do contexto, tira o mais antigo se estourar e, se ainda não couber, devolve `FALTA`.
- **Pensa só quem você quiser**: `"pensar"` aceita `true`, `false` ou a lista de papéis (padrão: `["programar"]`). Quem escreve pensando ganha mais espaço de resposta. Chamada de ferramenta que chega cortada é pedida de novo ao mesmo modelo. Resposta vazia com arquivo alterado não vira FALTA: vale o que o kit conferiu.
- **Amostragem separada para pensamento e código direto**, configurável em `"local": { "opcoes": { ... } }`:

  | | `temperature` | `top_p` | `top_k` | `min_p` | `repeat_penalty` | `presence_penalty` |
  |---|---|---|---|---|---|---|
  | `think: false` (por partes, prefill, JSON schema, papéis diretos) | 0.1 | 0.9 | | 0.05 | 1.02 | 0 |
  | `think: true` (ex.: `programar`) | 0.6 | 0.95 | 20 | 0 | 1.0 | 0 |

  A segunda linha evita loops e queda de precisão do modo thinking em Qwen3/3.5 com temperatura muito baixa. Chamadas com prefill ou JSON schema forçam `think: false`, e o `editar_arquivo` aceita deslocamento uniforme de recuo.
- **Mais contexto na mesma VRAM**: no servidor Ollama, `OLLAMA_FLASH_ATTENTION=1` e `OLLAMA_KV_CACHE_TYPE=q8_0` permitem dobrar o contexto.

**Medir**

- **Confere o modelo ao ligar**: `local ligar` lê as variáveis `OLLAMA_*` do Windows e falha se o modelo configurado não estiver instalado (com fallback instalado, só avisa).
- **Benchmark integrado**: `local benchmark` roda 5 casos reais isolados (validação com exceções, edição cirúrgica, classe LRU+TTL, parser com edge cases e localização pelo leitor), conferidos por testes determinísticos, comparando taxa de acerto, tempo, `tok/s` e passos entre modelos, quantizações (ex.: `qwen3.5:9b` vs Unsloth `UD-Q4_K_XL`) e presets de amostragem.

</details>

## Uso fora do chat

Depois de instalar, o comando global `kit` fica disponível em `~/.local/bin` (ou use `node ~/.kit-agentes/cli.mjs <comando>`), na pasta do projeto. Os que mais ajudam:

| Comando | Para quê |
|---|---|
| `kit planejar "..."` | abre a IA interativa já no modelo configurado para `planejar` (também `kit novo`, `kit investigar`, `kit executar`, `kit revisar`) |
| `kit configurar-global ...` | configura modelos globais da máquina (`padrao.json`) para todos os projetos |
| `kit rodar` | executar todas as tasks sem ficar olhando |
| `kit painel --abrir` | acompanhar ao vivo todos os projetos e modelos no navegador |
| `kit custo --todos` | ver tempo, tokens e custo estimado por task e por agente |
| `kit desfazer T-012` | reverter uma task concluída com `git revert` |
| `kit doutor` | provar que hooks e config estão ativos |

<details>
<summary><b>Todos os comandos e opções</b></summary>

**Executar e acompanhar**

- `rodar [alvo | pausar | retomar] [--ia antigravity|claude|opencode] [--minutos N] [--minutos-total N] [--custo-max USD]`: executa todos os lotes em sessões novas (contexto limpo), pula decisões críticas, aceita pausa limpa entre lotes, teto global de tempo/custo e notificações configuráveis (`"notificacoes": { "ativo": true, "desktop": true, "webhook": "..." }`)
- `pendencias [resolver T-012|todas]`: lista ou marca como resolvidas as decisões críticas registradas no modo autônomo
- `painel [--porta 4789] [--abrir]`: sobe um servidor local (`http://127.0.0.1:4789`) para acompanhar ao vivo todos os projetos e modelos (Claude, Antigravity, OpenCode e Ollama), incluindo o texto e o pensamento do modelo local enquanto o painel estiver aberto, sem interferir na execução e sem gastar tokens extras
- `custo [T-012] [--todos]`: tempo, tokens, custo estimado (USD) e revisões reprovadas, por task, agente e modelo local
- `validar [T-012]`: confere as tasks sem usar IA
- `compilar [--task T-012] [--pasta <dir>]`: faz o build sem LLM, mostra só os erros e grava prova/veredito; funciona também em pasta sem kit
- `verificar [T-012] [--pasta <dir>] [--cobertura]`: roda suíte, lint, cobertura, `PRONTO` e checagem de formato sem LLM e grava o veredito
- `procurar "<consulta>" [--pasta <dir>] [--ler "<caminhos>"]`: busca determinística por índice AST/mapa + busca exata + BM25 (o índice fica em `.kit/indice/`, fora do git, e se atualiza sozinho: a cada busca só relê o arquivo que mudou); devolve `RESOLVIDO SEM LLM` ou libera o agente `leitor`
- `usos <arquivo> [--pasta <dir>]`: quem importa o arquivo, quem depende dele por tabela e os testes ligados (JS, TS e Delphi; só orienta, import montado em tempo de execução não aparece)
- `aprendizados processar`: triagem determinística da fila (descarta ruído/duplicatas/já no Obsidian e converte itens estruturados sem LLM), deixando só itens ambíguos para o `escriba`

**Publicar e desfazer**

- `publicar ["<título>"]`: PR/MR, merge (`"publicacao": { "estrategia": "auto|merge|squash|rebase", "provedor": "auto|github|gitlab", "modo": "auto|pr|direto" }`) e pull dos commits locais. Pode repetir: continua o PR/MR aberto
- `desfazer <T-012> [--sem-git] [--simular]`: reverte com segurança (`git revert`) uma task concluída, reabre o checkbox no plano e limpa vereditos/rodadas
- `limpar [--simular] [--worktrees] [--temp] [--logs] [--tudo]`: remove worktrees/branches órfãs, temporários antigos sem lock ativo e rotaciona logs (`melhorias.jsonl`, `custo.jsonl`, `atividade.jsonl`)

**Conhecimento e melhorias**

- `conhecimento buscar "<termos>" [--todos]`, `listar`, `ler`, `converter`, `salvar`, `limpar`, `migrar`, `vault`, `local`: notas do kit no Obsidian, ou em `~/.kit-agentes/conhecimento/` com `conhecimento local`. Busca semântica híbrida opcional em `"conhecimento": { "buscaSemantica": true }`
- `melhorias [anotar "<texto>" | resolver <código|todas> [--normal]]`: falhas e sugestões sobre o próprio kit. `--normal` é para a trava que funcionou: pode acontecer de novo sem aviso

**Modelos**

- `modelos [filtro]`: modelos reais, preço e esforços aceitos
- `local status | local ligar | local regras | local modelo <m> [--fallback <m2>] | local benchmark [--modelos m1,m2] [--rodadas N] [--tentativas N] [--com-fallback] [--salvar relatorio.json] | local <agente> [--task T-012] "<pedido>"`: delega subagente localmente no Ollama com as mesmas travas e estado do kit, ou executa a bateria de benchmark. Sem a instrução na linha, ela vem da entrada padrão
- `configurar`: tabela de quem faz cada papel, na nuvem e no Ollama. Só a opção pedida é gravada; o resto continua seguindo o padrão do kit
  - `configurar opencode programar <modelo#esforço>`: troca um papel na nuvem (`-` volta a herdar)
  - `configurar local ativo sim|nao`, `configurar local modelo <m>`, `configurar local fallback <m>`: liga o Ollama e escolhe os modelos
  - `configurar local provedor <nome> <url|-> [--chave-env VAR] [--contexto N] [--sem-partes]`: cadastra um provedor OpenAI-compatible extra (ex.: `deepseek` em `https://api.deepseek.com` com `--chave-env DEEPSEEK_API_KEY --sem-partes`)
  - `configurar local programar <m>`: modelo próprio para o papel (ex.: `deepseek/deepseek-flash`, `-` volta ao principal, `nuvem` tira o papel do agente local)
  - `configurar --maquina ...` ou `configurar --global ...` ou `configurar-global ...`: o mesmo, valendo em todo projeto que não define o próprio (`configurar-global --chat` abre `/kit-configurar-global` na IA)
- `planejar ["<pedido>"]`, `novo ["<ideia>"]`, `investigar ["<sintoma>"]`, `executar [alvo]`, `revisar [alvo]` (`[--ia ...] [--modelo ...] [--esforco ...] [--simular]`): abre a sessão interativa da IA já no modelo configurado para aquele papel (e os hooks do Antigravity/Claude travam `/kit-planejar`, `/kit-novo` e `/kit-investigar` se a sessão aberta estiver em modelo mais fraco que o configurado para `planejar`; adicione `--forcar` no prompt para ignorar uma vez)

**Diagnóstico**

- `doutor`: prova que os hooks e a config estão ativos

Padrão da máquina para todos os projetos: `~/.kit-agentes/padrao.json`, no mesmo formato de `.kit/config.json`.

</details>

## O kit anota os próprios erros

Bloqueio, erro interno, agente que terminou sem veredito ou que afirmou o que não fez: o kit registra sozinho, em qualquer projeto, sem gastar tokens. Os agentes acrescentam sugestões com `ANOTAR: kit: ...`, e você com `/kit-melhorias <texto>`. Depois, `/kit-melhorias` no repositório do kit junta os casos repetidos, separa defeito de trava que funcionou e propõe a correção.

Fica só na sua máquina, em `~/.kit-agentes/melhorias.jsonl`. Senhas e tokens em formato conhecido são mascarados.

<details>
<summary><b>O que é guardado, disjuntor e autocorreção</b></summary>

- **Registro**: guarda o motivo, o arquivo ou comando barrado, o nome do projeto, a versão do kit e quando ela foi instalada. Comando que toca arquivo de segredo não é guardado. Atualizar ou desinstalar o kit não apaga. O tempo e as reprovações de cada agente ficam em `~/.kit-agentes/custo.jsonl`.
- **Vigia** (`nucleo/vigia.mjs`): os hooks comparam o que o agente diz com o que o kit registrou, igual em todas as IAs. `APROVADO` do verificador ou do construtor sem suíte ou build verde na pasta dele **não é gravado**; `FEITO` sem arquivo gravado e resultado de teste sem comando rodado são devolvidos ao agente, uma vez por assunto. Durante o trabalho: a mesma chamada recusada 3 vezes manda encerrar com `FALTA`; suíte ou build já verde e sem edição depois não roda de novo; outro comando roda no máximo 3 vezes sem edição no meio. No agente local, que não tem hook, o próprio executor faz esse controle e anota resposta cortada e execução que não gravou nada. Tudo entra na caixa como `vigia` e só conta no disjuntor se voltar depois de corrigido.
- **VOLTOU**: problema dado como corrigido que acontece de novo aparece assim, aqui e no `/kit-andamento`.
- **Disjuntor**: para o trabalho com 3 erros internos ou 20 atritos abertos (agente sem veredito ou defeito que voltou) nas últimas 24 h após a última instalação, 12 reprocessos (retrabalhos) na mesma task ou o mesmo bloqueio 10 vezes em 2 horas. Sugestões e travas normais não disparam o disjuntor, e trava marcada com `--normal` não conta nem repetida. Limites em `"disjuntor"` no `.kit/config.json`.
- **Autocorreção**: é a tentativa de resolver quando o disjuntor dispara. No `/kit-rodar`, ou com `cli.mjs autocorrigir`, uma sessão de IA tenta corrigir o kit numa cópia temporária do repositório dele e roda `npm test`. Com `"autoAplicar": "tudo"` (padrão), passando em todos os testes, o próprio kit faz `merge --ff-only`, reinstala, sincroniza o projeto, resolve os itens corrigidos, libera o disjuntor e retoma a fila automaticamente. Para exigir aprovação ao mexer em travas/testes: `"autocorrigir": { "autoAplicar": "seguro" }`; para sempre parar na branch `kit/autocorrecao-...` esperando aprovação: `"autocorrigir": { "autoAplicar": "nunca" }`.

</details>

## Mexer no kit

Um núcleo de regras e um adaptador fino por IA:

```
nucleo/        regras, travas, estado e agente local
textos/        instruções dos agentes, comandos e modelos de documento
adaptadores/   tradução para cada IA (IA nova = adaptador novo)
testes/        suíte em node:test
```

Teste e reinstale:

```powershell
node --test "testes/*.test.mjs"
```

```powershell
node cli.mjs instalar
```

Gerar o pacote para distribuir (só o que está em commit, sem o histórico):

```powershell
git archive --prefix=kit-agentes/ -o ../kit-agentes.zip HEAD
```
