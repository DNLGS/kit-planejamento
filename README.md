# Kit de agentes (OpenCode, Claude Code e Antigravity)

Um núcleo de regras, um adaptador fino por IA. Cada agente faz um serviço, só dentro do escopo da task.

## Comandos

| Comando | Faz |
|---|---|
| `/kit-novo` | guia entrevista para projeto do zero, cria base do kit, docs e 1ª sprint |
| `/kit-iniciar` | detecta stack e comandos, cria `.kit/config.json` e `AGENTS.md` |
| `/kit-configurar` | IA e esforço por tipo de tarefa, neste projeto |
| `/kit-conhecimento` | lê uma documentação e guarda no Obsidian o que é necessário |
| `/kit-planejar` | escolhe o tamanho (direto, enxuto, completo), pesquisa e gera as tasks |
| `/kit-executar` | teste → código → revisão → verificação → fechamento e commit local, em paralelo quando dá |
| `/kit-rodar` | executa todas as tasks em sequência automática com sessão nova por lote e resumo só de decisões críticas |
| `/kit-revisar` | revisa e verifica, sem corrigir |
| `/kit-andamento` | onde parou e o próximo passo |

## Instalar

Precisa de Node 22 ou mais novo (`node --version`), git e Claude Code, OpenCode ou Antigravity.
Testado no Windows 10; macOS e Linux não foram testados.

Descompacte, abra o terminal na pasta e rode:

```powershell
node cli.mjs instalar --ia antigravity --simular
```

Mostra o que vai mudar, sem alterar nada. Se estiver de acordo:

```powershell
node cli.mjs instalar --ia antigravity
```

Para Claude Code, `--ia claude`; para OpenCode, `--ia opencode`. Sem `--ia`, instala nas três. Depois feche e reabra a IA.
A pasta descompactada pode ser apagada: tudo fica em `~/.kit-agentes`.

Em cada projeto, uma vez: abra a IA na pasta e digite `/kit-iniciar`. O uso do dia a dia está em [COMO-USAR.md](COMO-USAR.md).

Atualizar: descompacte a versão nova e instale de novo.

Desinstalar:

```powershell
node "$HOME\.kit-agentes\cli.mjs" instalar --remover
```

## Conhecimento no Obsidian

Todo conhecimento fica no vault do Obsidian, e a IA procura lá primeiro. O kit grava direto nos arquivos: não precisa do Obsidian aberto nem de plugin.

```
<vault>/Kit/Geral/                 vale para todos os projetos
<vault>/Kit/Projetos/<projeto>/    Documentos/ · Aprendizados/ · PENDENTES.md
```

- Um só vault na máquina: é achado sozinho. Mais de um: `node ~/.kit-agentes/cli.mjs conhecimento vault "<pasta>"` (vale para todos os projetos).
- O kit só lê e grava dentro de `Kit/`. Nota sua colocada ali também entra na busca. O trecho achado vai para a IA junto com o pedido.
- Opções em `"obsidian"` no `.kit/config.json`: `vault`, `pasta` (padrão `Kit`) e `projeto` (padrão: nome da pasta; mude se dois projetos têm pasta com o mesmo nome).
- Sem vault, nada se perde: as anotações esperam na fila `.kit/fila/`.
- Aprendizados antigos em `docs/aprendizados` ainda são lidos, depois do Obsidian. Para copiar: `conhecimento migrar`.
- SPEC, planos e tasks continuam no projeto.

### PDF, Word e Excel

`/kit-conhecimento` converte para `.md` com o [MarkItDown](https://github.com/microsoft/markitdown), da Microsoft: pdf, docx, pptx, xlsx, xls, msg, epub e html. Roda na sua máquina, sem enviar o documento a um serviço de conversão. Instale uma vez:

```powershell
winget install --id astral-sh.uv -e
```

Reabra o terminal e rode:

```powershell
uv tool install --python 3.12 "markitdown[pdf,docx,pptx,xlsx,xls,outlook]"
```

Sem ele o resto funciona igual. PDF digitalizado (só imagem) não tem texto para converter: a IA é avisada para ler as páginas. `.doc`, `.ppt` e `.odt`: salve antes no formato novo.

## O que muda na sua máquina

- Agentes e comandos na pasta global da IA (`~/.claude` ou `~/.config/opencode`) e, no Claude Code, hooks no `settings.json`. O resto do `settings.json` fica como está.
- Arquivo seu com o mesmo nome é trocado, com cópia em `~/.kit-agentes/backup/`. Desinstalar não devolve essa cópia: restaure à mão.
- **Em todos os projetos**, mesmo sem `/iniciar`: a IA não roda comando destrutivo (`rm -rf`, `git push --force`, `git reset --hard`, `git add .`...), não lê inteiro arquivo acima de 30 KB e, no Claude Code, não abre arquivo de segredo (`.env`, `.pfx`, chaves).
- **Em projeto com kit**: código editado e não compilado → a IA chama sozinha o agente construtor antes de encerrar, e `concluir` só aceita task com build verde. Ele acha o comando em Node (script `build`), .NET e Delphi (um `.dproj` na raiz); outro caso, preencha `comandos.build`. No Delphi o executável sai em `%TEMP%\kit-build`, sem tocar no do projeto. Para desligar a chamada automática: `"compilarAoEncerrar": false` no `.kit/config.json`.
- **Em projeto com kit**: a suíte de testes roda quando a IA encerra a resposta depois de editar código. Com várias sessões no mesmo projeto, só a que editou é avisada da falha. Para desligar: `"testarAoEncerrar": false` no `.kit/config.json`.
- Tasks em paralelo usam worktrees em `.worktrees/`, dentro do projeto e ignoradas pelo git só neste clone. Com Vitest ou Jest, exclua essa pasta na config de teste.
- `/kit-executar` faz commit local assim que pronto, sem pedir OK (no modo paralelo, um por task). Push, só se você pedir.

## Uso fora do chat

`node ~/.kit-agentes/cli.mjs <comando>`, na pasta do projeto:

- `rodar [alvo] [--ia antigravity|claude|opencode]`: executa todos os lotes em sessões novas (contexto limpo), pulando decisões críticas e resumindo só elas no fim
- `pendencias [resolver T-012|todas]`: lista ou marca como resolvidas as decisões críticas registradas no modo autônomo
- `conhecimento buscar "<termos>" [--todos]`, `listar`, `ler`, `converter`, `salvar`, `limpar`, `migrar`, `vault`: notas do kit no Obsidian
- `doutor`: prova que os hooks e a config estão ativos
- `compilar`: faz o build e mostra só os erros; funciona também em pasta sem kit
- `validar [T-012]`: confere as tasks sem usar IA
- `modelos [filtro]`: modelos reais, preço e esforços aceitos
- `configurar opencode programar <modelo#esforço>`: troca um papel (`-` volta a herdar da sessão)

Padrão da máquina para todos os projetos: `~/.kit-agentes/padrao.json`, no mesmo formato de `.kit/config.json`.

## Mexer no kit

- Regras em `nucleo/`, textos em `textos/`, tradução por IA em `adaptadores/`. IA nova = adaptador novo.
- Teste e reinstale: `node --test "testes/*.test.mjs"` e `node cli.mjs instalar`.
- Gerar o pacote para distribuir (só o que está em commit, sem o histórico): `git archive --prefix=kit-agentes/ -o ../kit-agentes.zip HEAD`.

Limite: os hooks cobrem as ferramentas do agente. Um teste do projeto ainda pode ler qualquer arquivo enquanto roda.
