---
description: Investiga um bug de forma estruturada (evidência, reprodução e causa raiz), sem alterar código de produção.
argumentos: "<sintoma, erro ou cenário do bug>"
---
ESTADO
!`{{KIT}} andamento`

SINTOMA: $ARGUMENTS

META: encontrar e provar a causa raiz com evidência concreta, **sem alterar código de produção**.

## 1. HISTÓRICO E CONTEXTO
- Conhecimento primeiro: `{{KIT}} conhecimento buscar "<termos do sintoma>" --todos`. Já aconteceu antes ou há nota de armadilha ligada a isso?
- Localização: rode `{{KIT}} procurar "<termos/símbolo>"` (sem LLM) para localizar onde o sintoma nasce e quem chama esse fluxo; acione o agente `leitor` se precisar de análise semântica ou resumo do fluxo completo. Um pedido por área.

## 2. REPRODUZIR COM EVIDÊNCIA
- Confirme o erro rodando o comando ou teste existente mais próximo do cenário (ou descreva o passo mínimo de reprodução se depender de ambiente externo).
- Nunca altere código de produção nesta etapa. Se precisar de um teste mínimo de reprodução, deixe-o planejado para `/planejar`.

## 3. FECHAR CAUSA RAIZ
- Liste até 3 hipóteses objetivas e descarte as que a evidência desmente (citando `arquivo:linha` e saída real).
- Só declare causa raiz confirmada quando houver cadeia direta `entrada → código (arquivo:linha) → resultado errado`.
- Se ainda não der para provar (falta log, dado de produção ou ambiente), declare **INCONCLUSIVO** e liste exatamente qual evidência/instrumentação falta.

## 4. PRÓXIMO PASSO
Devolva o **DOSSIÊ DE CAUSA RAIZ**:
- **Sintoma e reprodução**: comando/cenário exato e saída observada.
- **Causa raiz** (ou estado inconclusivo): `arquivo:linha` + explicação em 2-4 linhas.
- **Hipóteses descartadas**: 1 linha cada.
- **Arquivos envolvidos** (`LER:` / `ARQ:` prováveis) e **riscos colaterais**.
- **Recomendação**: próximo comando sugerido (`/planejar corrigir <causa>` — com o nível sugerido: direto ou enxuto).
