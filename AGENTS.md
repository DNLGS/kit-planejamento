# kit-agentes
Orquestrador de agentes de código com escopo fechado e travas determinísticas em Node para Claude Code, OpenCode e Antigravity.

STACK: Node.js >=22 (ESM `.mjs`, zero dependências externas) · `node:test` · Git · opcional Ollama / OpenAI-compatible · Obsidian

COMANDOS:
- test: `npm test` (suíte completa) ou `node --test testes/<arquivo>.test.mjs` (alvo único)
- testReport: `node --test --test-concurrency=4 --test-reporter=junit --test-reporter-destination={dir}/r.xml "testes/*.test.mjs"`
- build: nenhum (ESM puro)
- rodar: `node cli.mjs <comando>` · reinstalar na máquina: `node cli.mjs instalar`

ESTRUTURA:
- `cli.mjs` — ponto de entrada da CLI (`andamento`, `validar`, `checar-diff`, `fechar`, `preparar`, `rodar`, `melhorias`, `instalar`, `doutor`, etc.)
- `nucleo/` — regras determinísticas e estado: escopo (`escopo.mjs`), ciclo de subagentes (`despacho.mjs`), montagem de pacote (`pacote.mjs`), vigia (`vigia.mjs`), revisão rápida (`revisao-rapida.mjs`), aprendizados/Obsidian (`aprendizados.mjs`, `obsidian.mjs`), segurança (`seguranca.mjs`), build/testes (`build.mjs`, `testes.mjs`, `verificar.mjs`, `fechar.mjs`), paralelismo/git (`paralelo.mjs`, `publicar.mjs`, `git-local.mjs`), execução autônoma e local (`rodar.mjs`, `local.mjs`, `provedor-local.mjs`, `autocorrigir.mjs`), métricas e caixa (`custo.mjs`, `atividade.mjs`, `analisar.mjs`, `melhorias.mjs`)
- `adaptadores/` — hooks e instaladores por IA: `antigravity/hook.mjs`, `claude/hook.mjs`, `opencode/index.ts`, geração de agentes/skills (`gerar.mjs`), instalador (`instalador.mjs`) e catálogo de modelos (`modelos.mjs`)
- `textos/` — prompts-fonte de agentes (`agentes/`, `agentes/_local/`), comandos slash (`comandos/`), modelos de plano (`modelos/`) e cartões de linguagem (`linguagens/`)
- `testes/` — suíte `node:test` ponta a ponta (`*.test.mjs`, helper `apoio.mjs`)

PADROES:
- Zero dependências externas no `package.json`: use apenas módulos nativos `node:*`.
- Compatibilidade obrigatória Windows (PowerShell 5.1, caminhos `\`, casing insensível no FS/Git, Windows-1252/CRLF em projetos Delphi) e Linux (`windowsHide: true` em todo `spawn`/`execFileSync`).
- Toda mudança em `nucleo/`, `adaptadores/` ou `textos/` só entra em vigor na máquina após `node cli.mjs instalar`; nunca edite `~/.kit-agentes` diretamente.
- Travas de escopo, segurança e vigia vivem em código (não só em texto de prompt) e precisam de teste de regressão em `testes/`.
- `.kit/` está no `.gitignore` deste repositório (configuração local de desenvolvimento).

NUNCA:
- Adicionar dependência externa em `package.json` sem aprovação explícita.
- Enfraquecer travas de segurança (`seguranca.mjs`, escrita fora de `ARQ`, edição de teste pelo `programador` em risco alto) para fazer teste passar.
- Abrir janela de console no Windows (esquecer `windowsHide: true` em processos filhos).
- Rodar `git push` ou `gh pr merge --admin` sem pedido explícito.

DOCS: docs/ (sem SPEC global do legado; documente o módulo em `docs/planos/` quando for alterá-lo)
