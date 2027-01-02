---
description: Escolhe qual modelo faz cada tipo de trabalho, na nuvem ou no Ollama, neste projeto ou em todos.
argumentos: "[papel modelo#esforço] [local ...] [em todos os projetos]"
so_usuario: true
---
ATUAL
!`{{KIT}} configurar`

PEDIDO: $ARGUMENTS

PAPEIS: orquestrar · planejar · ler · testar · programar · programar.forte · revisar · revisar.leve · anotar
(build e verificação rodam direto pelo CLI — `kit compilar` e `kit verificar` — sem LLM.)
Coluna `local` com modelo → o papel vai para o Ollama, e o modelo da nuvem fica de reserva.
PEDIDO fala em "todos os projetos" ou "máquina" → `--maquina` em todo `configurar` abaixo. Senão, só este projeto.

1. PEDIDO completo (`programar sonnet#medium`, `local programar qwen3.5:9b`) → aplique direto com o passo 4 ou 5.
2. Senão → `{{KIT}} modelos` (modelos reais, preço, esforços aceitos). Mostre tabela: papel · atual · sugestão · motivo.
   CRITÉRIO (por preço e esforço; qualidade não foi medida, diga isso)
   - ler, anotar: barato, esforço baixo (só escalam para LLM quando `procurar` / `aprendizados processar` não bastam)
   - testar, programar: intermediário, esforço baixo ou médio (task já vem planejada)
   - orquestrar (usado no /rodar): intermediário, esforço baixo ou médio
   - planejar, revisar, programar.forte: melhor disponível, esforço alto
   - revisar: fornecedor diferente de programar, se houver
   - revisar.leve (claude e antigravity; opcional): intermediário, esforço alto. O kit usa fora de risco fiscal, dinheiro e segurança, e na segunda revisão da task
3. Aplique a sugestão sem perguntar (herdar a sessão se o modelo sugerido não existir). O usuário ajusta depois com PEDIDO.
4. Nuvem, um por papel: `{{KIT}} configurar [--maquina] <opencode|claude|antigravity> <papel> <modelo#esforço>` · para herdar: `... <papel> -`
   O kit recusa modelo ou esforço que não existe e avisa sobre modelo gratuito (política de dados).
5. Ollama, só se PEDIDO falar dele (não ligue nem desligue por conta própria): `{{KIT}} configurar [--maquina] local <chave> <valor>`
   - `ativo sim|nao` · `modelo <m>` · `fallback <m>`
   - `<papel> <m>`: modelo próprio · `<papel> -`: usa o principal · `<papel> nuvem`: sai do Ollama
   - Aceita ler, anotar, testar e programar. Instalados: `{{KIT}} local status`.
6. Especialidade (só se o projeto tem área com regra própria): `{{KIT}} especialidade <area> "<quando usar>"`. Cria `<docsDir>/agentes/programador-<area>.md`; preencha com as regras da área.
7. Diga: reabrir a sessão para carregar os agentes novos e as regras do Ollama.

FIM: tabela final · avisos do kit, literais.
