---
description: Cria um projeto novo guiando uma entrevista estruturada para coletar requisitos, stack, arquitetura e gerar a base pronta para executar.
argumentos: "[nome ou ideia inicial do projeto]"
so_usuario: true
---
ESTADO
!`{{KIT}} andamento`

IDEIA INICIAL: $ARGUMENTS

ANTES DE PERGUNTAR: `{{KIT}} conhecimento buscar "<termos da ideia>" --todos`. O que já está no Obsidian não se pergunta de novo: confirme no resumo, citando a nota. O usuário apontou documentação que não está lá → faça antes o `/conhecimento` dela.

REGRA DESTE COMANDO: diferente da regra geral de não perguntar, aqui a **entrevista guiada** com o usuário é obrigatória. Não crie arquivos, código nem plano antes de concluir a entrevista e receber o OK do resumo final.

## 1. ONDE CRIAR
- Pasta atual vazia (ou só com `.git` / `README.md`): crie o projeto aqui.
- Pasta atual já tem outro projeto ou arquivos não relacionados: pergunte na 1ª rodada o nome e caminho da nova pasta (nunca sobrescreva projeto existente).

## 2. ENTREVISTA GUIADA (rodadas curtas)
- Faça **2 a 4 perguntas objetivas por rodada** (nunca despeje todas de uma vez).
- Pule o que a `IDEIA INICIAL` já respondeu.
- Sempre ofereça opções concretas com uma **recomendação** (use pergunta interativa quando disponível, ou lista curta numerada). Se o usuário disser "você escolhe", adote a opção mais simples e registre o motivo.
- Adapte a profundidade ao porte: script/ferramenta pequena pode fechar em 1-2 rodadas; sistema completo, em 3-4 rodadas.

Blocos da entrevista (um por rodada, na ordem):
1. **Problema, público e MVP:** o que o projeto resolve, quem vai usar, qual a primeira entrega que já funciona (MVP) e o que fica **explicitamente fora** agora.
2. **Funcionalidades, regras e dados:** principais fluxos (F-01, F-02...), regras de negócio críticas (dinheiro, fiscal, permissões, dados sensíveis/LGPD) e integrações externas (APIs, arquivos, serviços, filas).
3. **Stack, ambiente e restrições:** linguagem/framework preferidos (ou peça recomendação), onde vai rodar (web, API, CLI, desktop, mobile; Windows/Linux/cloud), banco de dados e restrições (hospedagem, equipe, prazo, compatibilidade).
4. **Qualidade, testes e operação:** estratégia de testes (unitário, integração, e2e), lint/build/format, pasta/repositório e se inicializa `git`.

## 3. ALINHAMENTO (antes de criar qualquer arquivo)
Apresente um resumo curto com:
- Objetivo, público, MVP e o que fica fora
- Funcionalidades principais e regras críticas
- Stack, arquitetura escolhida (a mais simples que atende) + alternativa descartada e motivo
- Nível de planejamento sugerido (`COMPLETO` para sistema novo; `ENXUTO` para utilitário pequeno de 2-5 tasks)
- Onde o projeto será criado

Peça confirmação ou ajustes ao usuário. Só avance após o OK.

## 4. PESQUISAR (você, não o planejador)
Para a stack e libs escolhidas: veja primeiro o que o Obsidian já tem; depois verifique versão estável, assinatura real, comandos de teste/lint/build e link oficial. Prefira biblioteca padrão > lib consolidada. Não invente API nem comando.

## 5. PREPARAR A BASE DO PROJETO
- Se for subpasta nova: crie a pasta e rode os comandos de preparação dentro dela.
- Inicialize `git init` (se ainda não for repositório git) e crie `.gitignore` adequado à stack.
- Rode `{{KIT}} iniciar` para criar `.kit/config.json` e `.kit/.gitignore`, preenchendo `comandos` (`test`, `testReport`, `lint`, `build`, `format`, `run`) conforme a stack definida. O conhecimento foi salvo com outro nome de projeto → preencha `"obsidian": { "projeto": "<nome usado>" }`.
- Crie `AGENTS.md` (até 200 linhas, no modelo do `/iniciar`: resumo, STACK, COMANDOS, ESTRUTURA, PADROES, NUNCA, DOCS) e `CLAUDE.md` contendo apenas `@AGENTS.md`.
- **Não crie código da aplicação aqui:** o esqueleto executável e o código nascem nas tasks pelo `/executar`.

## 6. GERAR DOCUMENTOS E PRIMEIRA SPRINT
Delegue ao `planejador` (se a pasta atual for o projeto; se criou em subpasta fora do workspace atual, gere os mesmos arquivos no formato do modelo dentro de `<pasta>/docs/`):
```
NIVEL: COMPLETO | ENXUTO
DOSSIE
PEDIDO: <resumo aprovado na entrevista>
OBJETIVO / PUBLICO / MVP / FORA: ...
FUNCIONALIDADES E REGRAS: ...
ARQUITETURA E STACK: <escolha · descartado · motivo>
DECISOES: ...
LIB: nome versão · assinatura · exemplo · link
```
- `COMPLETO`: `SPEC.md` → `CONSTITUTION.md` → `DESIGN.md` → `PLAN.md` → `tasks/S-1.md` (detalhe só a 1ª sprint; a 1ª task cria o esqueleto mínimo executável com o primeiro teste passando).
- `ENXUTO`: 1 arquivo em `planos/` com 2 a 5 tasks (1ª task cria a base + teste passando).
- Rode `{{KIT}} validar` até zerar problemas e rode `{{KIT}} doutor`.

FIM: pasta criada · stack e arquitetura · docs gerados · tasks da 1ª sprint (ID, título, paralelas) · decisões tomadas · resultado do `doutor` · próximo passo: `/executar` (1 lote) ou `/rodar` (tudo automático com sessão nova por lote; ou abrir a IA na pasta criada) e `/configurar` se quiser ajustar modelos.
