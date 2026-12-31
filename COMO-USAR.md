# Como usar os comandos

Funciona igual no Antigravity, no Claude Code e no OpenCode. Abra a IA na pasta do projeto e digite o comando.

## O caminho normal

```
/kit-planejar o que você quer   →   /kit-executar
```

Voltou no dia seguinte e não lembra onde parou? `/kit-andamento`.

## Uma vez por projeto

**`/kit-novo`**: cria um projeto do zero. O agente conduz uma entrevista em rodadas curtas (problema, MVP, regras, stack, arquitetura e testes), confirma o resumo com você e gera a base do kit, os documentos e as tasks da 1ª sprint prontas para `/kit-executar`.

```
/kit-novo
/kit-novo api para controle de entregas com painel web
```

**`/kit-iniciar`**: prepara um projeto existente. Acha os comandos de teste e build e cria a configuração.
Pule se o projeto já tem a pasta `.kit`.

**`/kit-configurar`**: escolhe qual modelo faz cada serviço, na nuvem ou no Ollama. Sem nada, aplica uma sugestão para a nuvem e mostra a tabela; ajuste o que quiser depois. Vale só neste projeto, a não ser que você peça para todos.

**`/kit-configurar-global`**: igual ao `/kit-configurar`, mas grava sempre na configuração global da máquina (`~/.kit-agentes/padrao.json`), valendo em todos os projetos. O papel `planejar` também define o modelo exigido pela trava de `/kit-planejar`, `/kit-novo` e `/kit-investigar` e usado ao abrir pelo terminal (`kit planejar`, `kit novo`, `kit investigar`).

```
/kit-configurar-global
/kit-configurar
/kit-configurar programar sonnet#medium
/kit-configurar programar sonnet#medium em todos os projetos
/kit-configurar local ativo sim
/kit-configurar local programar qwen3.5:9b
```

No terminal (já abre a sessão interativa no modelo certo configurado para o papel):

```powershell
kit configurar-global antigravity planejar "Gemini Neon (High)"
kit planejar "o que você quer"
kit novo "ideia do projeto"
kit executar
```

Depois, feche e reabra a IA.

## No dia a dia

**`/kit-conhecimento`**: tem uma documentação? Passe antes de começar um projeto ou uma tarefa. A IA lê tudo, anota no Obsidian só o que é necessário e depois consulta lá primeiro, em qualquer comando. Aceita arquivo, pasta, link ou texto colado. PDF, Word, Excel e PowerPoint são convertidos para `.md` antes (precisa do MarkItDown; se faltar, ela mostra como instalar).

```
/kit-conhecimento docs/manual-api.pdf para a integração de pagamentos
/kit-conhecimento https://exemplo.com/docs/api
```

**`/kit-investigar`**: tem um bug sem causa óbvia? Investiga com evidência e reprodução controlada sem alterar código de produção, entregando um dossiê pronto para `/kit-planejar`.

```
/kit-investigar erro 500 ao emitir nota com CFOP 5353
```

**`/kit-planejar`**: explique o que quer, com suas palavras. Ele escolhe o tamanho do trabalho e cria as tasks. Só pergunta se a decisão for crítica; o que assumiu aparece no fim. Não escreve código.

```
/kit-planejar corrigir o frete de MG, deve ser 18,00 e está saindo 25,00
/kit-planejar tela de relatório de vendas por período, com filtro por cliente
```

**`/kit-executar`**: faz as tasks. Escreve o teste, programa, revisa, confere, aprova aprendizados, arquiva o plano pronto e faz o commit assim que terminar. Se o projeto está no GitHub, também abre o PR, faz o merge e atualiza a sua pasta. Não pede OK: mostra no fim o que fez.

```
/kit-executar            as próximas que estão prontas
/kit-executar T-012      só essa task
/kit-executar S-1        uma sprint inteira
```

**`/kit-rodar`**: executa todas as tasks prontas de uma vez, sem precisar chamar `/kit-executar` de novo. Abre uma **sessão nova (contexto limpo)** para cada lote, pula qualquer task que exigir decisão crítica (e quem depender dela) para seguir o resto, e no final entrega um resumo só com o que foi feito e as **decisões críticas** que precisam de você.

```
/kit-rodar                      todas as tasks prontas
/kit-rodar S-1                  só a sprint S-1
/kit-rodar --ia antigravity     escolhendo a IA
```

Também pode rodar direto no terminal: `node "$HOME\.kit-agentes\cli.mjs" rodar`.

Com o agente local ativo, o kit liga o Ollama sozinho antes de cada lote. Se ele não ligar, se faltar o modelo configurado, ou se a IA bater no limite de uso, a fila para, avisa o motivo e não cria pendência nas tasks.

**`/kit-revisar`**: procura problema no que mudou. Não corrige nada.

```
/kit-revisar             tudo que mudou
/kit-revisar T-012       só essa task
```

**`/kit-andamento`**: mostra o que foi feito, o que falta e o próximo passo.

**`/kit-melhorias`**: o kit atrapalhou ou podia ser melhor? Anote na hora, em qualquer projeto. Bloqueios e erros internos ele já anota sozinho. Sem texto, mostra tudo que foi coletado e propõe as correções (rode na pasta do repositório do kit para poder corrigir).

```
/kit-melhorias o /kit-planejar deveria mostrar o tempo estimado
/kit-melhorias
```

## Qual usar?

| Quero... | Comando |
|---|---|
| Criar um projeto do zero | `/kit-novo` e depois `/kit-executar` ou `/kit-rodar` |
| Executar todas as tasks direto (sessão nova por lote) | `/kit-rodar` |
| Guardar uma documentação antes de começar | `/kit-conhecimento` e depois `/kit-novo` ou `/kit-planejar` |
| Investigar um bug antes de planejar | `/kit-investigar` e depois `/kit-planejar` |
| Corrigir um bug | `/kit-planejar` e depois `/kit-executar` |
| Criar algo novo | `/kit-planejar` e depois `/kit-executar` |
| Só conferir o que mudou | `/kit-revisar` |
| Saber onde parei | `/kit-andamento` |
| Trocar a IA de um serviço neste projeto | `/kit-configurar` |
| Configurar os modelos globais (todos os projetos) | `/kit-configurar-global` ou `kit configurar-global` |
| Iniciar planejamento/execução direto no modelo certo | `kit planejar "..."`, `kit novo "..."`, `kit executar` |
| Reclamar do kit ou ver o que corrigir nele | `/kit-melhorias` |

## Bom saber

- Você não precisa compilar à mão: quando a IA muda código, o kit exige `kit compilar` antes de encerrar (direto pelo CLI, sem gastar LLM) e devolve o erro para ela corrigir. Da mesma forma, `kit verificar` roda suíte, lint e cobertura sem LLM; `kit procurar` e `kit aprendizados processar` resolvem o que é determinístico e só liberam os agentes LLM `leitor`/`escriba` quando realmente precisa.
- O `/kit-executar` faz commit automaticamente assim que pronto (com duas ou mais tasks independentes, trabalha em paralelo e faz um commit por task). Não quer commits? Escreva `sem commits` junto do comando.
- Projeto no GitHub: depois do commit vêm PR, merge e pull, sozinhos. Se o CI reprovar, houver conflito, ou faltar aprovação, o PR fica aberto e a IA avisa. Projeto sem CI também recebe o merge; para o PR ficar aberto nesse caso: `"mergeSemCi": false`. Só commit local, sem PR? Coloque `"publicarAoConcluir": false` no `.kit/config.json`.
- O que a IA aprende fica no Obsidian, na pasta `Kit`. Pode editar as notas por lá.
- Dá para começar numa IA e continuar na outra: o progresso fica salvo no projeto.
- Apareceu uma mensagem com `[kit]`? É uma trava avisando o motivo. Em geral a IA resolve sozinha; se ela parar, responda o que ela perguntar.
- Quer acompanhar como o kit está se saindo (taxa de aprovação, tempo, tokens/custo, bloqueios e antes/depois de atualizações)? Rode no terminal:

```powershell
node "$HOME\.kit-agentes\cli.mjs" analisar
```

- Algo estranho? Na pasta do projeto, rode no terminal:

```powershell
node "$HOME\.kit-agentes\cli.mjs" doutor
```
