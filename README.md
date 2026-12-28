# Kit de agentes (OpenCode, Claude Code e Antigravity)

Um núcleo de regras, um adaptador fino por IA. Cada agente faz um serviço, só dentro do escopo da task.

## Comandos

| Comando | Faz |
|---|---|
| `/kit-novo` | guia entrevista para projeto do zero, cria base do kit, docs e 1ª sprint |
| `/kit-iniciar` | detecta stack e comandos, cria `.kit/config.json` e `AGENTS.md` |
| `/kit-configurar` | modelo por tipo de tarefa, na nuvem ou no Ollama, neste projeto ou em todos |
| `/kit-conhecimento` | lê uma documentação e guarda no Obsidian o que é necessário |
| `/kit-investigar` | investiga um bug (evidência, reprodução e causa raiz) sem editar código |
| `/kit-planejar` | escolhe o tamanho (direto, enxuto, completo), pesquisa e gera as tasks |
| `/kit-executar` | teste → código → revisão → verificação → fechamento, commit e PR com merge (se houver GitHub), em paralelo quando dá |
| `/kit-rodar` | executa todas as tasks em sequência automática com sessão nova por lote e resumo só de decisões críticas |
| `/kit-revisar` | revisa e verifica, sem corrigir |
| `/kit-andamento` | onde parou e o próximo passo |
| `/kit-melhorias` | falhas e sugestões sobre o próprio kit, com proposta de correção |

## Instalar

Precisa de Node 22 ou mais novo (`node --version`), git e Claude Code, OpenCode ou Antigravity.
Compatível com Windows, Linux e macOS (CI validado nos três sistemas).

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
- **Em todos os projetos**, mesmo sem `/iniciar`: a IA não roda comando destrutivo (`rm -rf`, `git push --force`, `git reset --hard`, `git add .`, `git checkout -- pasta/`, `find -delete`..., também por apelido, abreviação ou com opção no meio, como `git -C pasta`; citar um deles em mensagem de commit, `echo`, busca ou script Node/Python que só mexe em texto não bloqueia), não lê inteiro arquivo acima de 30 KB e, no Claude Code, não abre arquivo de segredo (`.env`, `.pfx`, chaves).
- **Em projeto com kit**: código editado e não compilado → a IA chama sozinha o agente construtor antes de encerrar, e `concluir` só aceita task com build verde. Ele acha o comando em Node (script `build`), .NET e Delphi (um `.dproj` na raiz); outro caso, preencha `comandos.build`. No Delphi o executável sai em `%TEMP%\kit-build`, sem tocar no do projeto. Para desligar a chamada automática: `"compilarAoEncerrar": false` no `.kit/config.json`.
- **Em projeto com kit**: a suíte de testes roda quando a IA encerra a resposta depois de editar código. Com várias sessões no mesmo projeto, só a que editou é avisada da falha. Para desligar: `"testarAoEncerrar": false` no `.kit/config.json`.
- Arquivo Windows-1252 (Delphi antigo): os agentes leem e alteram por `cli.mjs ler <arquivo> <início-fim>` e `cli.mjs trocar <arquivo>`, que mantêm acento e quebra de linha. A cópia de antes fica em `%TEMP%\kit-edicoes`.
- Tasks em paralelo usam worktrees em `.worktrees/`, dentro do projeto e ignoradas pelo git só neste clone. Com Vitest ou Jest, exclua essa pasta na config de teste.
- `/kit-executar` faz commit assim que pronto, sem pedir OK (no modo paralelo, um por task).
- **Projeto com `origin` no GitHub**: depois do commit, o kit abre o PR, espera o CI, faz o merge e atualiza o checkout, sem pedir OK. Precisa do [GitHub CLI](https://cli.github.com) com login (`gh auth login`); sem ele, sem remoto ou fora do GitHub, fica no commit local.
  - O PR vai para a branch padrão do repositório. Se você está em `develop`, `staging`, `homolog` ou `release`, vai para ela mesma.
  - Leva **todos** os commits locais que ainda não estão no GitHub, inclusive os seus. Merge na branch padrão pode disparar deploy, se o repositório tiver.
  - Sem CI no repositório, o PR fica aberto para você fazer o merge; só o que muda apenas documentos entra direto. Para o kit fazer o merge mesmo sem CI: `"mergeSemCi": true` no `.kit/config.json` do projeto ou em `~/.kit-agentes/padrao.json` (todos).
  - Não publica com suíte ou build vermelho, conflito, CI reprovado, arquivo de segredo nos commits ou chave e token de formato conhecido (GitHub, AWS, Google, Stripe, chave privada...) dentro de qualquer arquivo. Senha comum escrita no código ele não reconhece. Não passa por cima de aprovação obrigatória: o PR fica aberto. Repositório que só aceita squash ou rebase também fica com o PR aberto.
  - Para desligar: `"publicarAoConcluir": false` no `.kit/config.json` do projeto ou em `~/.kit-agentes/padrao.json` (todos).

## Falhas e sugestões do próprio kit

O kit anota sozinho, sem gastar tokens, o que deu errado nele em qualquer projeto: bloqueios, erros internos e, no Claude Code, agente que terminou sem veredito. Os agentes acrescentam sugestões com `ANOTAR: kit: ...`, e você com `/kit-melhorias <texto>`.

- Fica só na sua máquina, em `~/.kit-agentes/melhorias.jsonl`. Atualizar ou desinstalar o kit não apaga.
- Guarda o motivo, o arquivo ou comando barrado e o nome do projeto. Senhas e tokens em formato conhecido são mascarados; comando que toca arquivo de segredo não é guardado.
- Cada registro traz a versão do kit e quando ela foi instalada. Problema dado como corrigido que acontece de novo aparece como VOLTOU, aqui e no `/kit-andamento`.
- O tempo e as reprovações de cada agente ficam em `~/.kit-agentes/custo.jsonl`.
- **Disjuntor**: para o trabalho com 3 erros internos ou 20 atritos abertos (agente sem veredito ou defeito que voltou) nas últimas 24 h após a última instalação, 12 reprocessos (retrabalhos) na mesma task ou o mesmo bloqueio 10 vezes em 2 horas. Sugestões e travas normais não disparam o disjuntor, e trava marcada com `--normal` não conta nem repetida. Limites em `"disjuntor"` no `.kit/config.json`.
- **Autocorreção**: é a tentativa de resolver quando o disjuntor dispara. No `/kit-rodar`, ou com `cli.mjs autocorrigir`, uma sessão de IA tenta corrigir o kit numa cópia temporária do repositório dele e roda `npm test`.
  - Com `"autoAplicar": "tudo"` (padrão), passando em todos os testes, o próprio kit faz `merge --ff-only`, reinstala, sincroniza o projeto, resolve os itens corrigidos, libera o disjuntor e **retoma a fila automaticamente**.
  - Para exigir aprovação quando mexer em travas/testes: `"autocorrigir": { "autoAplicar": "seguro" }`. Para sempre parar na branch `kit/autocorrecao-...` esperando aprovação: `"autocorrigir": { "autoAplicar": "nunca" }`.
  - Para desligar no `/kit-rodar`: `"autocorrigir": { "ativo": false }` no `.kit/config.json` do projeto ou em `~/.kit-agentes/padrao.json` (todos).
- `/kit-melhorias`, no repositório do kit, junta os casos repetidos, separa defeito de trava que funcionou e propõe a correção.

## Agente local (Ollama)

Modelo pequeno erra mais com pedido grande e não percebe o próprio erro. Por isso o kit:

- **Escreve arquivo novo por partes** (JS e TS, em projeto com TypeScript): pede o esqueleto (validando que todas as funções pedidas entraram), depois uma função por vez, e a cada uma manda só o item dela (compactando funções já prontas se o arquivo ficar grande). Também escreve **arquivos de teste novos em lotes curtos** (2 casos por vez) quando `TESTES` tem 3 ou mais casos. Em arquivo JS/TS existente, o agente conta com `editar_funcao` para substituir uma função/método inteiro pelo nome sem copiar o trecho antigo. Para desligar o modo por partes: `"local": { "porPartes": false }`.
- **Leitor com lista fechada**: o kit indexa o projeto (declarações, rotas, casos de teste, títulos de documento), e o modelo só escolhe entre lugares que existem. Todo trecho citado é conferido no arquivo; a linha quem dá é o kit. `NÃO ACHEI` só depois de duas voltas e com a lista do que foi olhado. Nome de código citado na pergunta (`renovarToken`) é buscado pelo kit no projeto inteiro. Para desligar: `"local": { "leitorPorMapa": false }`.
- **Devolve o teste reprovado**: compila, mas o teste do PRONTO falha → o modelo recebe o caso de teste, a falha e a função, uma falha por vez, e para depois de 3 voltas sem melhora. Só fica a versão que falha menos. Falha de ambiente (banco fora do ar, comando que não existe) não vira correção. Passar no teste não prova a regra: o retorno cita as funções mudadas e alerta se alguma perdeu `throw`/validações. Para desligar: `"local": { "corrigirPeloTeste": false }`.
- **Barra nome inventado também em arquivo de teste** (TypeScript): pacote, exportação e método de biblioteca que não existem. O que ainda falta criar no próprio projeto continua permitido, porque o teste nasce antes.
- **Mostra a declaração real no erro**: a assinatura do método parecido e os campos do tipo pedido, em vez de só "não existe".
- **Segura o modelo na memória por 30 minutos** entre uma delegação e outra (`"manterCarregado": "30m"`; o padrão do Ollama é 5). Para liberar a memória antes: `ollama stop <modelo>`.
- **Recusa esqueleto que nasce errado**: arquivo de teste no lugar do código, falta do que o CONTRATO exporta (task com um arquivo de código só), construtor que recebe valores e não guarda nada e, em JavaScript, sintaxe de TypeScript, import de arquivo ou pacote que o projeto não tem e código que o Node recusa ao carregar, como nome declarado duas vezes (precisa de TypeScript no projeto).
- **Pesquisa na internet quando falta informação** (programador e testador; **desligada por padrão**): ligada, o modelo tem a ferramenta `pesquisar_internet`, e o kit pesquisa sozinho quando a correção pelo teste não resolve (erro de método, exportação ou código do Node; API pouco comum no código, como `Intl.DurationFormat`; ou o próprio modelo diz que falta informação) e quando o mesmo erro volta na conversa.
  - Não pesquisa erro de lógica ou de regra: aí o que resolve é o teste.
  - Fontes fixas: MDN, documentação do Node, npm (só pacote que já está no `package.json`) e Stack Overflow. Até 3 pesquisas por task.
  - Só a pergunta sai da máquina, sem nome do projeto, nome composto de função ou arquivo da task (`validarCfop`), caminhos, links, e-mails e números longos.
  - A resposta fica em `Kit/Pesquisas` no Obsidian, com fonte e data, e é reaproveitada por 180 dias. Teste verde → a nota vira "confirmada por teste" e entra nos aprendizados pendentes da sua aprovação. Teste vermelho → não é reaproveitada.
  - Para ligar: `"local": { "pesquisarNaInternet": true }`. Com o `qwen3.5:9b`, em 3 tasks de API pouco comum e 3 voltas, não trouxe acerto (0 de 9 com e sem) e levou 71% mais tempo. Outro modelo pode aproveitar melhor: meça antes de deixar ligada.
- **Pensa só quem você quiser**: `"pensar"` aceita `true`, `false` ou a lista de papéis (padrão: `["programar"]`). Quem escreve pensando ganha mais espaço de resposta. Chamada de ferramenta que chega cortada é pedida de novo ao mesmo modelo. Resposta vazia com arquivo alterado não vira FALTA: vale o que o kit conferiu.
- **Confere a cada gravação**: sintaxe de JS, JSON, Python (se `python` instalado) e Go (se `gofmt` instalado), e tipos em TypeScript. Import que falta, extensão `.js` faltando (ESM/NodeNext) e `import type` (`verbatimModuleSyntax`) o próprio kit acerta, sem gastar tentativa do modelo. Outras linguagens não são conferidas, e o retorno diz isso.
- **Aplica edição pronta sem modelo**: `TROCAR: <arquivo>` no pedido, com blocos `<<<<<<<`, `=======`, `>>>>>>>` em linhas inteiras.
- **Não confia no relato**: o retorno termina com `CONFERIDO PELO KIT` (arquivos alterados, compilação e o teste da task). "FEITO" desmentido vira `FALTA`.
- **Só pesa para quem usa**: as regras de como delegar ao Ollama (`textos/agentes/_local/_delegar.md`) entram no início da sessão só com `local.ativo` ligado. Ligou no meio da sessão: reabra, ou `local regras`.
- **Fala curto com ele**: instruções próprias em `textos/agentes/_local/` e, no pedido de cada função, nada das outras. Do arquivo de exemplo que não cabe inteiro vão as funções parecidas com o pedido.
- **Avisa quando o contexto estoura**: o Ollama cortaria o começo do pedido em silêncio. O kit compacta resultados antigos em lote quando o prompt passa de 78% do contexto, tira o mais antigo se estourar e, se ainda não couber, devolve `FALTA`.
- **Amostragem separada para pensamento e código direto**: com `think: false` (edição por partes, prefill, JSON schema e papéis diretos) envia `temperature: 0.1`, `repeat_penalty: 1.02`, `presence_penalty: 0`, `min_p: 0.05` e `top_p: 0.9`; com `think: true` (ex.: `programar`) envia `temperature: 0.6`, `top_p: 0.95`, `top_k: 20`, `min_p: 0`, `repeat_penalty: 1.0` e `presence_penalty: 0` (evitando loops e queda de precisão do modo thinking em Qwen3/3.5 com temperatura muito baixa). Configurável em `"local": { "opcoes": { ... } }`. Força `think: false` em chamadas com prefill ou JSON schema e aceita deslocamento uniforme de recuo no `editar_arquivo`. No servidor Ollama, definir `OLLAMA_FLASH_ATTENTION=1` e `OLLAMA_KV_CACHE_TYPE=q8_0` permite dobrar o contexto na mesma VRAM.
- **Segunda tentativa limpa quando o teste falha**: se o `programador` termina com erro de compilação ou teste do `PRONTO` reprovado, o kit restaura os arquivos e tenta limpo no modelo `fallback` (`"fallbackAoFalhar": true`) e/ou em novas tentativas do mesmo modelo (`"tentativas": 2` para Best-of-N), ficando sempre com a versão que falha menos.
- **Benchmark de prova integrado**: `local benchmark` roda 5 casos reais isolados (validação com exceções, edição cirúrgica, classe LRU+TTL, parser com edge cases e localização pelo leitor), conferidos por testes determinísticos, comparando taxa de acerto, tempo, `tok/s` e passos entre modelos, quantizações (ex.: `qwen3.5:9b` vs Unsloth `UD-Q4_K_XL`) e presets de amostragem.
- **Confere o modelo ao ligar**: `local ligar` lê as variáveis `OLLAMA_*` do Windows e falha se o modelo configurado não estiver instalado (com fallback instalado, só avisa).
- **Guia compacto da linguagem/runtime**: injeta automaticamente no `programador` e `testador` locais (~220 tokens) os globais/built-ins que nunca se importam (evitando alucinações como `import { Error } from 'std:errors'`), stdlib real, config do compilador e lista fechada de pacotes do manifesto (suporta JS, TS, Python, C#, Go, Rust, Java e Delphi; extensível com notas em `Kit/Geral/Linguagens/<linguagem>.md`). Inspecione com `local guia [arquivo|linguagem]`; para desligar: `"local": { "guiaLinguagem": false }`.

## Uso fora do chat

`node ~/.kit-agentes/cli.mjs <comando>`, na pasta do projeto:

- `rodar [alvo | pausar | retomar] [--ia antigravity|claude|opencode] [--minutos N] [--minutos-total N] [--custo-max USD]`: executa todos os lotes em sessões novas (contexto limpo), pula decisões críticas, aceita pausa limpa entre lotes, teto global de tempo/custo e notificações configuráveis (`"notificacoes": { "ativo": true, "desktop": true, "webhook": "..." }`).
- `desfazer <T-012> [--sem-git] [--simular]`: reverte com segurança (`git revert`) uma task concluída, reabre o checkbox no plano e limpa vereditos/rodadas.
- `limpar [--simular] [--worktrees] [--temp] [--logs] [--tudo]`: remove worktrees/branches órfãs, temporários antigos sem lock ativo e rotaciona logs (`melhorias.jsonl`, `custo.jsonl`, `atividade.jsonl`).
- `pendencias [resolver T-012|todas]`: lista ou marca como resolvidas as decisões críticas registradas no modo autônomo
- `conhecimento buscar "<termos>" [--todos]`, `listar`, `ler`, `converter`, `salvar`, `limpar`, `migrar`, `vault`, `local`: notas do kit no Obsidian (ou em `~/.kit-agentes/conhecimento/` sem Obsidian com `conhecimento local`; busca semântica híbrida opcional em `"conhecimento": { "buscaSemantica": true }`)
- `melhorias [anotar "<texto>" | resolver <código|todas> [--normal]]`: falhas e sugestões sobre o próprio kit. `--normal` é para a trava que funcionou: pode acontecer de novo sem aviso
- `custo [T-012] [--todos]`: tempo, tokens, custo estimado (USD) e revisões reprovadas, por task, agente e modelo local
- `publicar ["<título>"]`: PR/MR, merge (`"publicacao": { "estrategia": "auto|merge|squash|rebase", "provedor": "auto|github|gitlab" }`) e pull dos commits locais. Pode repetir: continua o PR/MR aberto
- `doutor`: prova que os hooks e a config estão ativos
- `compilar`: faz o build e mostra só os erros; funciona também em pasta sem kit
- `validar [T-012]`: confere as tasks sem usar IA
- `modelos [filtro]`: modelos reais, preço e esforços aceitos
- `local status | local ligar | local regras | local modelo <m> [--fallback <m2>] | local benchmark [--modelos m1,m2] [--rodadas N] [--tentativas N] [--com-fallback] [--salvar relatorio.json] | local <agente> [--task T-012] "<pedido>"`: delega subagente localmente no Ollama com as mesmas travas e estado do kit, ou executa a bateria de benchmark. Sem a instrução na linha, ela vem da entrada padrão
- `painel [--porta 4789] [--abrir]`: sobe um servidor local (`http://127.0.0.1:4789`) para acompanhar ao vivo todos os projetos e modelos (Claude, Antigravity, OpenCode e Ollama), incluindo streaming de texto/pensamento do modelo local enquanto o painel estiver aberto — sem interferir na execução e sem gastar tokens extras
- `configurar`: tabela de quem faz cada papel, na nuvem e no Ollama. Só a opção pedida é gravada; o resto continua seguindo o padrão do kit
  - `configurar opencode programar <modelo#esforço>`: troca um papel na nuvem (`-` volta a herdar)
  - `configurar local ativo sim|nao`, `configurar local modelo <m>`, `configurar local fallback <m>`: liga o Ollama e escolhe os modelos
  - `configurar local provedor <nome> <url|-> [--chave-env VAR] [--contexto N] [--sem-partes]`: cadastra um provedor OpenAI-compatible extra (ex.: `deepseek` em `https://api.deepseek.com` com `--chave-env DEEPSEEK_API_KEY --sem-partes`)
  - `configurar local programar <m>`: modelo próprio para o papel (ex.: `deepseek/deepseek-flash`, `-` volta ao principal, `nuvem` tira o papel do agente local)
  - `configurar --maquina ...`: o mesmo, valendo em todo projeto que não define o próprio

Padrão da máquina para todos os projetos: `~/.kit-agentes/padrao.json`, no mesmo formato de `.kit/config.json`.

## Mexer no kit

- Regras em `nucleo/`, textos em `textos/`, tradução por IA em `adaptadores/`. IA nova = adaptador novo.
- Teste e reinstale: `node --test "testes/*.test.mjs"` e `node cli.mjs instalar`.
- Gerar o pacote para distribuir (só o que está em commit, sem o histórico): `git archive --prefix=kit-agentes/ -o ../kit-agentes.zip HEAD`.

Limite: os hooks cobrem as ferramentas do agente. Um teste do projeto ainda pode ler qualquer arquivo enquanto roda.
