---
description: Escolhe qual IA, modelo e esforço cada tipo de trabalho usa neste projeto.
argumentos: "[papel modelo#esforço]"
so_usuario: true
---
ATUAL
!`{{KIT}} configurar`

PEDIDO: $ARGUMENTS

PAPEIS: orquestrar · planejar · ler · testar · programar · programar.forte · revisar · verificar · construir · anotar

1. PEDIDO completo (`programar sonnet#medium`) → aplique direto com o passo 4.
2. Senão → `{{KIT}} modelos` (modelos reais, preço, esforços aceitos). Mostre tabela: papel · atual · sugestão · motivo.
   CRITÉRIO (por preço e esforço; qualidade não foi medida, diga isso)
   - ler, verificar, construir, anotar: barato, esforço baixo
   - testar, programar: intermediário, esforço médio
   - planejar, revisar, programar.forte: melhor disponível, esforço alto
   - revisar: fornecedor diferente de programar, se houver
3. Aplique a sugestão sem perguntar (herdar a sessão se o modelo sugerido não existir). O usuário ajusta depois com PEDIDO.
4. Um por papel: `{{KIT}} configurar <opencode|claude|antigravity> <papel> <modelo#esforço>` · para herdar: `... <papel> -`
   O kit recusa modelo ou esforço que não existe e avisa sobre modelo gratuito (política de dados).
5. Especialidade (só se o projeto tem área com regra própria): `{{KIT}} especialidade <area> "<quando usar>"`. Cria `<docsDir>/agentes/programador-<area>.md`; preencha com as regras da área.
6. Diga: reabrir a sessão para carregar os agentes novos.

FIM: tabela final · avisos do kit, literais.
