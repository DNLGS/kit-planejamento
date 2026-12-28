# Como usar os comandos

Funciona igual no Claude Code e no OpenCode. Abra a IA na pasta do projeto e digite o comando.

## O caminho normal

```
/planejar o que você quer   →   /executar
```

Voltou no dia seguinte e não lembra onde parou? `/andamento`.

## Uma vez por projeto

**`/novo`**: cria um projeto do zero. O agente conduz uma entrevista em rodadas curtas (problema, MVP, regras, stack, arquitetura e testes), confirma o resumo com você e gera a base do kit, os documentos e as tasks da 1ª sprint prontas para `/executar`.

```
/novo
/novo api para controle de entregas com painel web
```

**`/iniciar`**: prepara um projeto existente. Acha os comandos de teste e build e cria a configuração.
Pule se o projeto já tem a pasta `.kit`.

**`/configurar`**: escolhe qual modelo faz cada serviço, na nuvem ou no Ollama. Sem nada, aplica uma sugestão para a nuvem e mostra a tabela; ajuste o que quiser depois. Vale só neste projeto, a não ser que você peça para todos.

```
/configurar
/configurar programar sonnet#medium
/configurar programar sonnet#medium em todos os projetos
/configurar local ativo sim
/configurar local programar qwen3.5:9b
```

Depois, feche e reabra a IA.

## No dia a dia

**`/conhecimento`**: tem uma documentação? Passe antes de começar um projeto ou uma tarefa. A IA lê tudo, anota no Obsidian só o que é necessário e depois consulta lá primeiro, em qualquer comando. Aceita arquivo, pasta, link ou texto colado. PDF, Word, Excel e PowerPoint são convertidos para `.md` antes (precisa do MarkItDown; se faltar, ela mostra como instalar).

```
/conhecimento docs/manual-api.pdf para a integração de pagamentos
/conhecimento https://exemplo.com/docs/api
```

**`/planejar`**: explique o que quer, com suas palavras. Ele escolhe o tamanho do trabalho e cria as tasks. Só pergunta se a decisão for crítica; o que assumiu aparece no fim. Não escreve código.

```
/planejar corrigir o frete de MG, deve ser 18,00 e está saindo 25,00
/planejar tela de relatório de vendas por período, com filtro por cliente
```

**`/executar`**: faz as tasks. Escreve o teste, programa, revisa, confere, aprova aprendizados, arquiva o plano pronto e faz o commit assim que terminar. Se o projeto está no GitHub, também abre o PR, faz o merge e atualiza a sua pasta. Não pede OK: mostra no fim o que fez.

```
/executar            as próximas que estão prontas
/executar T-012      só essa task
/executar S-1        uma sprint inteira
```

**`/rodar`**: executa todas as tasks prontas de uma vez, sem precisar chamar `/executar` de novo. Abre uma **sessão nova (contexto limpo)** para cada lote, pula qualquer task que exigir decisão crítica (e quem depender dela) para seguir o resto, e no final entrega um resumo só com o que foi feito e as **decisões críticas** que precisam de você.

```
/rodar                      todas as tasks prontas
/rodar S-1                  só a sprint S-1
/rodar --ia antigravity     escolhendo a IA
```

Também pode rodar direto no terminal: `node "$HOME\.kit-agentes\cli.mjs" rodar`.

Com o agente local ativo, o kit liga o Ollama sozinho antes de cada lote. Se ele não ligar, se faltar o modelo configurado, ou se a IA bater no limite de uso, a fila para, avisa o motivo e não cria pendência nas tasks.

**`/revisar`**: procura problema no que mudou. Não corrige nada.

```
/revisar             tudo que mudou
/revisar T-012       só essa task
```

**`/andamento`**: mostra o que foi feito, o que falta e o próximo passo.

**`/melhorias`**: o kit atrapalhou ou podia ser melhor? Anote na hora, em qualquer projeto. Bloqueios e erros internos ele já anota sozinho. Sem texto, mostra tudo que foi coletado e propõe as correções (rode na pasta do repositório do kit para poder corrigir).

```
/melhorias o /planejar deveria mostrar o tempo estimado
/melhorias
```

## Qual usar?

| Quero... | Comando |
|---|---|
| Criar um projeto do zero | `/novo` e depois `/executar` ou `/rodar` |
| Executar todas as tasks direto (sessão nova por lote) | `/rodar` |
| Guardar uma documentação antes de começar | `/conhecimento` e depois `/novo` ou `/planejar` |
| Corrigir um bug | `/planejar` e depois `/executar` |
| Criar algo novo | `/planejar` e depois `/executar` |
| Só conferir o que mudou | `/revisar` |
| Saber onde parei | `/andamento` |
| Trocar a IA de um serviço | `/configurar` |
| Reclamar do kit ou ver o que corrigir nele | `/melhorias` |

## Bom saber

- Você não precisa compilar à mão: quando a IA muda código, o kit chama sozinho o agente construtor, que faz o build e devolve o erro para ela corrigir.
- O `/executar` faz commit automaticamente assim que pronto (com duas ou mais tasks independentes, trabalha em paralelo e faz um commit por task). Não quer commits? Escreva `sem commits` junto do comando.
- Projeto no GitHub: depois do commit vêm PR, merge e pull, sozinhos. Se o CI reprovar, houver conflito, faltar aprovação ou o projeto não tiver CI, o PR fica aberto e a IA avisa. Para o merge sair mesmo sem CI: `"mergeSemCi": true`. Só commit local, sem PR? Coloque `"publicarAoConcluir": false` no `.kit/config.json`.
- O que a IA aprende fica no Obsidian, na pasta `Kit`. Pode editar as notas por lá.
- Dá para começar numa IA e continuar na outra: o progresso fica salvo no projeto.
- Apareceu uma mensagem com `[kit]`? É uma trava avisando o motivo. Em geral a IA resolve sozinha; se ela parar, responda o que ela perguntar.
- Algo estranho? Na pasta do projeto, rode no terminal:

```powershell
node "$HOME\.kit-agentes\cli.mjs" doutor
```
