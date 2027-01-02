---
description: Configura os modelos globais da máquina (valem para todos os projetos), na nuvem ou no Ollama.
argumentos: "[papel modelo#esforço] [local ...]"
so_usuario: true
---
ATUAL (GLOBAL DA MÁQUINA)
!`{{KIT}} configurar --maquina`

PEDIDO: $ARGUMENTS

REGRA: este comando SEMPRE grava na configuração global da máquina (`~/.kit-agentes/padrao.json`), usando `--maquina` em todo `configurar` abaixo. Nunca altere `.kit/config.json` do projeto atual.

PAPEIS: orquestrar · planejar · ler · testar · programar · programar.forte · revisar · revisar.leve · anotar
(build e verificação rodam direto pelo CLI — `kit compilar` e `kit verificar` — sem LLM.)
O papel `planejar` também define o modelo exigido pela trava de `/kit-planejar`, `/kit-novo` e `/kit-investigar` e usado automaticamente ao iniciar pelo terminal (`kit planejar`, `kit novo`, `kit investigar`).

1. PEDIDO completo (`antigravity planejar "Gemini Neon (High)"`, `programar sonnet#medium`, `local programar qwen3.5:9b`) → aplique direto com o passo 4 ou 5, sempre com `--maquina`.
2. Senão → `{{KIT}} modelos` (modelos reais, preço, esforços aceitos). Mostre tabela: papel · atual global · sugestão · motivo.
   CRITÉRIO (por preço e esforço; qualidade não foi medida, diga isso)
   - ler, anotar: barato, esforço baixo (só escalam para LLM quando `procurar` / `aprendizados processar` não bastam)
   - testar, programar: intermediário, esforço baixo ou médio (task já vem planejada)
   - orquestrar (usado no /rodar e `kit executar`): intermediário, esforço baixo ou médio
   - planejar, revisar, programar.forte: melhor disponível, esforço alto
   - revisar: fornecedor diferente de programar, se houver
   - revisar.leve (claude e antigravity; opcional): intermediário, esforço alto. O kit usa fora de risco fiscal, dinheiro e segurança, e na segunda revisão da task
3. Aplique a sugestão sem perguntar (herdar a sessão se o modelo sugerido não existir). O usuário ajusta depois com PEDIDO.
4. Nuvem, um por papel: `{{KIT}} configurar --maquina <opencode|claude|antigravity> <papel> <modelo#esforço>` · para herdar: `... <papel> -`
   O kit recusa modelo ou esforço que não existe e avisa sobre modelo gratuito (política de dados).
5. Ollama, só se PEDIDO falar dele (não ligue nem desligue por conta própria): `{{KIT}} configurar --maquina local <chave> <valor>`
   - `ativo sim|nao` · `modelo <m>` · `fallback <m>`
   - `<papel> <m>`: modelo próprio · `<papel> -`: usa o principal · `<papel> nuvem`: sai do Ollama
   - Aceita ler, anotar, testar e programar. Instalados: `{{KIT}} local status`.
6. Diga: reabrir a sessão para carregar os agentes globais atualizados (ou iniciar direto pelo terminal com `kit planejar`, `kit novo`, `kit executar`).

FIM: tabela global final · avisos do kit, literais.
