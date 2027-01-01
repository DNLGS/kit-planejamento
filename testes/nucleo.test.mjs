import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { concluir, resumo } from '../nucleo/andamento.mjs';
import { trocar } from '../nucleo/ansi.mjs';
import { buscar, carregar, colher, concluirFila, enfileirar, lerFila, lerPendentes, migrar, pegarFila, resolverPendentes, termos } from '../nucleo/aprendizados.mjs';
import { arquivar, candidatos } from '../nucleo/arquivo.mjs';
import { comandoBuild, compilar, logDoBuild } from '../nucleo/build.mjs';
import { ehTeste, lerLista } from '../nucleo/caminhos.mjs';
import { lerConfig, lerModelo } from '../nucleo/config.mjs';
import { acharMarkitdown, converter, limparConvertidos } from '../nucleo/converter.mjs';
import { conferir, encerrar, preparar, registrarEdicao, vincular } from '../nucleo/despacho.mjs';
import { antes, depoisDeEditar, pedirBuild, precisaTestar } from '../nucleo/eventos.mjs';
import { comandosDe, decidir, perfilDe, tetoLeitura } from '../nucleo/escopo.mjs';
import { atualizar, donoDaTrava, lerEstado, travar } from '../nucleo/estado.mjs';
import { custos } from '../nucleo/custo.mjs';
import { mapa } from '../nucleo/mapa.mjs';
import { disjuntor, listarMelhorias, registrar, resolverMelhorias } from '../nucleo/melhorias.mjs';
import { vault } from '../nucleo/obsidian.mjs';
import { montar } from '../nucleo/pacote.mjs';
import { comandoTocaSegredo, ehSegredo, perigo, semDados } from '../nucleo/seguranca.mjs';
import { avisoRunner, criar, descartar, integrar, pastaDe, ver } from '../nucleo/paralelo.mjs';
import { executarSessaoCli, lerPendencias, ligarLocal, promptDoLote, registrarPendencia, removerPendencia, rodarFila, verificarIa } from '../nucleo/rodar.mjs';
import { acharTask, impeditivos, lerTasks, marcarFeitas, prontas, proximoId, validar } from '../nucleo/tarefas.mjs';
import { lerJUnit, rodarSuite } from '../nucleo/testes.mjs';
import { projeto, TASK } from './apoio.mjs';

const usar = (t, op) => { const p = projeto(op); t.after(p.fim); return p; };

// ---------- os 7 defeitos do kit antigo ----------

test('defeito 1: docsDir fora do padrão vale em tudo, também no config antigo', (t) => {
  const p = usar(t, { arquivos: { '.kit/config.json': null, 'docs/planos/cfop.md': null, '.claude/sdd.json': '{"docsDir":"sdd","test":"npm test","coverageMin":70}', 'sdd/TASKS.md': `## S-1\n${TASK}` } });
  assert.equal(p.cfg.ativo, true);
  assert.equal(p.cfg.legado, true);
  assert.equal(p.cfg.docsDir, 'sdd');
  assert.equal(p.cfg.comandos.test, 'npm test');
  assert.equal(p.cfg.coberturaMinima, 70);
  assert.equal(acharTask(p.cfg, 'T-012').titulo, 'Validar CFOP na emissão');
});

test('defeito 2: a busca não apaga números', () => {
  assert.deepEqual(termos('rejeição 539 no CT-e'), ['rejeic', '539', 'ct']);
});

test('defeito 3: reconhece teste em .NET e Delphi sem confundir código', () => {
  for (const f of ['Api.Tests/CupomTests.cs', 'Testes/TestCupom.pas', 'src/a.test.ts', 'tests/x.py', 'pkg/foo_test.go', 'src/test/java/FooTest.java']) assert.equal(ehTeste(f), true, f);
  for (const f of ['src/contest.ts', 'src/latest/a.ts', 'src/uAtestado.pas', 'src/protesto.pas', 'src/testador.ts']) assert.equal(ehTeste(f), false, f);
});

test('defeito 4: comando encadeado configurado passa; redirecionar, encadear e quebrar linha não', (t) => {
  const p = usar(t, { config: { comandos: { test: 'cd api && npm test' } } });
  const roda = (comando) => decidir({ cfg: p.cfg, agente: 'testador', acao: 'shell', comando });
  assert.equal(roda('cd api && npm test'), null);
  assert.equal(roda('cd api && npm test tests/a.test.ts'), null);
  assert.equal(roda(`cd "${p.raiz}" && cd api && npm test 2>&1 | tail -40`), null);
  for (const c of ['cd /outro && cd api && npm test', 'cd api && npm test | tail -5 src/a.ts', 'cd api && npm test x > src/a.ts', 'cd api && npm test\nrm -rf src', 'cd api && npm test; rm x', 'cat src/a.ts', 'cd api && npm test $(cat x)', 'node -e "1"', 'git checkout src/a.ts']) assert.ok(roda(c), c);
});

test('defeito 5: só aprendizado revisado é encontrado', (t) => {
  const corpo = '## Rejeição 539 CT-e duplicado\nAconteceu ao reenviar; consultar antes de reenviar.\n';
  const p = usar(t, { arquivos: {
    'docs/aprendizados/PENDENTES.md': corpo, 'docs/knowledge/2026-12-01-1000-sessao-abcd.md': corpo,
    'docs/aprendizados/2026-11.md': '## Schema do CT-e rejeição 539\nConsultar a chave antes de reenviar o CT-e duplicado.\n',
  } });
  const r = buscar('rejeição 539 duplicado', carregar(p.cfg));
  assert.deepEqual(r.map((x) => x.arquivo), ['2026-11.md']);
});

test('defeito 6: gravações simultâneas no estado não se perdem', async (t) => {
  const p = usar(t);
  const url = pathToFileURL(path.resolve('nucleo/estado.mjs')).href;
  const codigo = (n) => `import(${JSON.stringify(url)}).then(({atualizar})=>{for(let i=0;i<20;i++)atualizar(${JSON.stringify(p.raiz)},(e)=>{e.sujo['${n}-'+i]=1})})`;
  await Promise.all([1, 2, 3, 4].map((n) => new Promise((ok, erro) => spawn(process.execPath, ['-e', codigo(n)], { stdio: 'inherit', windowsHide: true }).on('exit', (c) => (c ? erro(new Error(`saída ${c}`)) : ok())))));
  assert.equal(Object.keys(lerEstado(p.raiz).sujo).length, 80);
});

test('defeito 7: programador de qualquer especialidade pode editar o que está na task', (t) => {
  const p = usar(t);
  const task = acharTask(p.cfg, 'T-012');
  assert.equal(decidir({ cfg: p.cfg, agente: 'programador-parser', task, acao: 'editar', caminho: 'src/cfop.mjs' }), null);
  assert.equal(perfilDe('ciot-agent').base, 'programador');
});

// ---------- config ----------

test('config: quebrada vale o padrão e avisa; sem projeto fica inativa; modelo com esforço', (t) => {
  const p = usar(t, { arquivos: { '.kit/config.json': '{ruim' } });
  assert.equal(p.cfg.ativo, true);
  assert.match(p.cfg.erro, /config\.json/);
  assert.equal(p.cfg.limites.linhasPorLeitura, 800);
  assert.deepEqual(lerModelo('opencode-go/glm-5.4#high'), { modelo: 'opencode-go/glm-5.4', esforco: 'high' });
  assert.equal(lerModelo(''), null);
  fs.rmSync(path.join(p.raiz, '.kit'), { recursive: true });
  assert.equal(lerConfig(p.raiz).ativo, false);
});

test('config: worktree usa a config e o estado do checkout principal', (t) => {
  const p = usar(t, { git: true });
  const wt = `${p.raiz}-T-012`;
  execFileSync('git', ['-C', p.raiz, 'worktree', 'add', '-q', wt, '-b', 'kit/T-012'], { stdio: 'ignore', windowsHide: true });
  t.after(() => fs.rmSync(wt, { recursive: true, force: true, maxRetries: 3 }));
  fs.rmSync(path.join(wt, '.kit'), { recursive: true });
  const c = lerConfig(path.join(wt, 'src'));
  assert.equal(c.ativo, true);
  assert.equal(c.raiz, wt);
  assert.equal(c.principal, p.raiz);
  assert.equal(c.comandos.build, 'npm run build');
});

// ---------- tarefas ----------

test('tarefas: lê o formato telegráfico', () => {
  const [t] = lerTasks(TASK);
  assert.deepEqual(t.escrita.map((a) => [a.caminho, a.novo, a.teste]), [['src/cfop.mjs', true, false], ['tests/cfop.test.mjs', true, true]]);
  assert.deepEqual(t.leitura.map((a) => [a.caminho, a.faixa]), [['src/grande.mjs', [400, 480]], ['src/cte.mjs', null], ['src/cte.mjs', null]]);
  assert.equal(t.campos.RISCO, 'fiscal');
  assert.match(t.campos.CONTRATO, /validarCfop/);
  assert.equal(t.feita, false);
});

test('tarefas: lê os rótulos do kit antigo', () => {
  const [t] = lerTasks('### T-001: Antiga\n- [x] Concluída\n- **Tipo:** api\n- **Depende de:** nenhuma\n- **Arquivos (escopo):** `src/a.ts`, `tests/a.test.ts`\n- **Objetivo:** fazer\n- **Testes TDD (escrever ANTES):**\n  - caso 1\n- **Pronto quando:** npm test passa\n');
  assert.equal(t.feita, true);
  assert.deepEqual(t.escrita.map((a) => a.caminho), ['src/a.ts', 'tests/a.test.ts']);
  assert.match(t.campos.TESTES, /caso 1/);
  assert.equal(t.campos.PRONTO, 'npm test passa');
});

test('tarefas: na task antiga só a falta de escopo impede', (t) => {
  const p = usar(t, { arquivos: { 'docs/TASKS.md': '### T-001: A\n- **Arquivos (escopo):** `src/nova.ts`\n- **Pronto quando:** ok\n### T-002: B\n- **Arquivos (escopo):** as telas\n- **Pronto quando:** ok\n' } });
  assert.deepEqual(impeditivos(validar(p.cfg, acharTask(p.cfg, 'T-001'))), []);
  assert.deepEqual(impeditivos(validar(p.cfg, acharTask(p.cfg, 'T-002'))), ['ARQ sem caminho de arquivo']);
});

test('tarefas: listas com faixa, crase, vírgula e url', () => {
  const l = lerLista('`src/u CTe.pas`:10-40 (estilo), src/b.ts:5 · https://x.com/a.html · zod@4.6 · node:assert/strict · Dockerfile · uCTe.dfm (novo).');
  assert.deepEqual(l.map((x) => [x.caminho, x.faixa]), [['src/u CTe.pas', [10, 40]], ['src/b.ts', [5, 5]], ['uCTe.dfm', null]]);
});

test('tarefas: validar aprova a boa e aponta cada problema da ruim', (t) => {
  const ruim = TASK.replace('T-012', 'T-013').replace('src/cfop.mjs (novo)', 'src/cfop.mjs').replace('src/grande.mjs:400-480', 'src/grande.mjs').replace('DEP: nenhuma', 'DEP: T-099')
    .replace('· 5353 SP RJ erro · vazio erro', '').replace(/- FAZER.*\n/, '').replace('LIB: nenhuma', 'LIB: zod 4 (já no projeto)').replace('`npm test` verde', 'funciona');
  const p = usar(t, { arquivos: { 'docs/planos/ruim.md': ruim, 'package.json': '{"dependencies":{"yup":"1"}}' } });
  assert.deepEqual(validar(p.cfg, acharTask(p.cfg, 'T-012')), []);
  const r = validar(p.cfg, acharTask(p.cfg, 'T-013')).join('\n');
  for (const e of [/falta FAZER/, /src\/cfop\.mjs: não existe/, /grande\.mjs: 900 linhas/, /DEP T-099/, /3\+ casos/, /LIB zod/, /aviso: PRONTO/]) assert.match(r, e);
  assert.equal(impeditivos(validar(p.cfg, acharTask(p.cfg, 'T-013'))).some((x) => x.startsWith('aviso')), false);
});

test('tarefas: aceita arquivo criado pela dependência e recusa task só de teste', (t) => {
  const depois = TASK.replace('T-012', 'T-013').replace('DEP: nenhuma', 'DEP: T-012').replace('src/cfop.mjs (novo)', 'src/cfop.mjs').replace('(novo, teste)', '(teste)');
  const so = TASK.replace('T-012', 'T-014').replace('src/cfop.mjs (novo) · ', '');
  const p = usar(t, { arquivos: { 'docs/planos/b.md': depois + so + so.replace('T-014', 'T-015').replace('TIPO: api', 'TIPO: teste') } });
  assert.deepEqual(validar(p.cfg, acharTask(p.cfg, 'T-013')), []);
  assert.match(validar(p.cfg, acharTask(p.cfg, 'T-014')).join(), /só tem teste/);
  assert.deepEqual(validar(p.cfg, acharTask(p.cfg, 'T-015')), []);
});

test('tarefas: próximas respeitam dependência e sobreposição; id não repete o arquivado', (t) => {
  const mk = (id, dep, arq, feita = ' ') => `### ${id}: x\n- [${feita}] Concluída\n- TIPO: api · DEP: ${dep}\n- ARQ: ${arq}\n`;
  const p = usar(t, { arquivos: {
    'docs/planos/cfop.md': null, 'docs/arquivo/2026-01-velho.md': mk('T-001', 'nenhuma', 'a.ts', 'x') + mk('T-040', 'nenhuma', 'a.ts', 'x'),
    'docs/planos/n.md': mk('T-041', 'T-001', 'src/a.ts') + mk('T-042', 'nenhuma', 'src/a.ts') + mk('T-043', 'nenhuma', 'src/b.ts') + mk('T-044', 'T-041', 'src/c.ts'),
  } });
  assert.deepEqual(prontas(p.cfg).map((x) => x.id), ['T-041', 'T-043']);
  assert.equal(proximoId(p.cfg), 'T-045');
});

test('tarefas: marca task em arquivo com CRLF sem trocar a quebra de linha', () => {
  const md = `${TASK}\n${TASK.replace('T-012', 'T-013')}`.replace(/\n/g, '\r\n');
  const r = marcarFeitas(md, ['T-013']);
  assert.deepEqual(r.marcadas, ['T-013']);
  assert.deepEqual(lerTasks(r.md).map((x) => x.feita), [false, true]);
  assert.equal(r.md.replace('- [x]', '- [ ]'), md);
});

// ---------- escopo ----------

test('escopo: programador e testador leem projeto livremente, mas só escrevem no que a task lista', (t) => {
  const p = usar(t);
  const task = acharTask(p.cfg, 'T-012');
  const d = (agente, acao, caminho, extra) => decidir({ cfg: p.cfg, agente, task, acao, caminho, ...extra });
  assert.equal(d('programador', 'ler', 'src/cte.mjs'), null);
  assert.equal(d('programador', 'ler', 'src/grande.mjs', { faixa: { ini: 395, qtd: 90 } }), null);
  assert.equal(d('programador', 'ler', 'src/grande.mjs', { faixa: { ini: 1, qtd: 100 } }), null);
  assert.match(d('programador', 'ler', 'src/grande.mjs'), /900 linhas\. Leia por faixa de até 800/);
  assert.equal(d('programador', 'ler', 'src/outro.mjs'), null);
  assert.equal(d('programador', 'buscar', '.'), null);
  assert.equal(d('programador', 'ler', 'package.json'), null);
  assert.equal(d('testador', 'ler', 'tests/vizinho.test.mjs'), null);
  assert.equal(d('programador', 'ler', 'tests/vizinho.test.mjs'), null);
  assert.equal(d('programador', 'ler', 'vitest.config.ts'), null);
  assert.equal(d('testador', 'ler', 'tsconfig.json'), null);
  assert.match(d('programador', 'ler', '.env'), /segredo/);
  assert.match(d('programador', 'ler', '../x.txt'), /fora de/);
  assert.match(d('programador', 'ler', 'src/cte.mjs', { linhasLidas: 5000 }), /teto/);
  assert.equal(d('programador', 'criar', 'src/cfop.mjs'), null);
  assert.match(d('programador', 'criar', 'tests/cfop.test.mjs'), /não altera teste/);
  assert.match(d('programador', 'editar', 'src/cte.mjs'), /fora de ARQ/);
  assert.equal(d('testador', 'criar', 'tests/cfop.test.mjs'), null);
  assert.match(d('testador', 'criar', 'src/cfop.mjs'), /só escreve teste/);
  fs.writeFileSync(path.join(p.raiz, 'src/cfop.mjs'), 'x');
  assert.match(d('programador', 'criar', 'src/cfop.mjs'), /altere com Edit/);
  assert.equal(d('programador', 'editar', 'src/cfop.mjs'), null);
  for (const a of ['web', 'mcp', 'delegar']) assert.ok(d('programador', a), a);
});

test('escopo: LER com arquivo de docs não estreita a busca do planejador em docs', (t) => {
  const p = usar(t, { arquivos: { 'docs/arquivo/velho.md': 'x' } });
  const liberados = [{ caminho: 'docs/planos/cfop.md', faixa: [1, 5] }, { caminho: 'src/cte.mjs', faixa: null }];
  const d = (acao, caminho, agente = 'planejador') => decidir({ cfg: p.cfg, agente, acao, caminho, liberados });
  for (const c of ['docs', 'docs/planos', 'docs/planos/cfop.md', 'src/cte.mjs']) assert.equal(d('buscar', c), null, c);
  // Fora de docs a trava continua: pasta, projeto inteiro, arquivo não liberado, arquivo morto e escrita.
  assert.match(d('buscar', '.'), /um arquivo por vez: docs\/ · src\/cte\.mjs$/);
  assert.match(d('buscar', 'src'), /um arquivo por vez: src\/cte\.mjs$/);
  assert.match(d('buscar', 'src/outro.mjs'), /só lê docs/);
  assert.match(d('buscar', 'docs/arquivo'), /arquivo morto/);
  assert.match(d('editar', 'src/cte.mjs'), /só escreve em docs/);
  assert.match(d('buscar', 'docs/arquivo', 'programador'), /arquivo morto/);
  assert.match(montar({ cfg: p.cfg, ia: 'claude', agente: 'planejador', liberados }), /Busca: docs\/ inteira \(exceto docs\/arquivo\/, que é arquivo morto\); fora dela, só os arquivos de LER/);
});

test('escopo: leitor, planejador, escriba, revisor, verificador e construtor', (t) => {
  const p = usar(t, { arquivos: { 'docs/arquivo/velho.md': 'x', 'README.md': 'x' } });
  const d = (agente, acao, caminho, extra) => decidir({ cfg: p.cfg, agente, acao, caminho, ...extra });
  assert.equal(d('leitor', 'buscar', '.'), null);
  assert.equal(d('leitor', 'ler', 'src/outro.mjs'), null);
  assert.match(d('leitor', 'ler', 'src/grande.mjs'), /900 linhas/);
  assert.match(d('leitor', 'ler', 'README.md'), /documento/);
  assert.match(d('leitor', 'editar', 'src/outro.mjs'), /não altera/);
  assert.equal(d('planejador', 'criar', 'docs/planos/novo.md'), null);
  assert.match(d('planejador', 'criar', 'src/a.mjs'), /só escreve em docs/);
  assert.match(d('planejador', 'ler', 'src/cte.mjs'), /só lê docs/);
  assert.equal(d('planejador', 'ler', 'src/cte.mjs', { liberados: [{ caminho: 'src/cte.mjs', faixa: null }] }), null);
  assert.match(d('escriba', 'ler', 'docs/arquivo/velho.md'), /arquivo morto/);
  assert.match(d('revisor', 'shell', null, { comando: 'npm test' }), /outro: nada/);
  assert.match(d('verificador', 'shell', null, { comando: 'npm test', cli: 'kit' }), /kit testar/);
  const task = { id: 'T-1', escrita: [], leitura: [], campos: { PRONTO: '`npm test` e `node --check src/a.js` sem erro; `rm -rf x` · `type a > b`' } };
  assert.equal(d('programador', 'shell', null, { task, comando: 'node --check src/a.js' }), null);
  assert.ok(d('programador', 'shell', null, { task, comando: 'rm -rf x' }));
  assert.ok(d('programador', 'shell', null, { task, comando: 'type a > b' }));
  assert.match(d('verificador', 'shell', null, { comando: 'npm run build', cli: 'kit' }), /só roda/);
  assert.equal(d('construtor', 'shell', null, { comando: 'kit compilar', cli: 'kit' }), null);
  assert.match(d('construtor', 'shell', null, { comando: 'npm run build', cli: 'kit' }), /só roda.*kit compilar/);
  assert.match(d('construtor', 'editar', 'src/outro.mjs'), /não altera/);
  assert.equal(d('construtor', 'ler', 'src/outro.mjs'), null);
  assert.equal(d('verificador', 'shell', null, { comando: 'node "C:/k/cli.mjs" testar', cli: 'node "C:/k/cli.mjs"' }), null);
});

// ---------- segurança, mapa, fila ----------

test('segurança: segredos e comandos destrutivos', () => {
  for (const s of ['.env', 'a/.env.local', 'C:\\x\\cert.pfx', 'id_rsa']) assert.equal(ehSegredo(s), true, s);
  for (const s of ['.env.example', 'src/environment.ts', 'chave.ts']) assert.equal(ehSegredo(s), false, s);
  assert.equal(comandoTocaSegredo('type .env'), true);
  for (const c of ['rm -rf src', 'git push --force', 'git add -A', 'git add .', 'git reset --hard HEAD', 'Remove-Item x -Recurse -Force', 'DROP TABLE x']) assert.ok(perigo(c), c);
  for (const c of ['rm a.txt', 'git push --force-with-lease', 'git add src/a.ts', 'npm run format', 'git add .gitignore']) assert.equal(perigo(c), null, c);
});

test('segurança: texto só citado passa; o que pode ser executado continua barrado', () => {
  const livres = [
    'echo "nunca use rm -rf x"',
    "echo '{\"command\":\"git reset --hard\"}' | grep hard",
    'git commit -m "fix: evita git reset --hard"',
    "git add a.mjs && git commit -q -m \"$(cat <<'EOF'\nfix: git add . e .env não bloqueiam\n\nCo-Authored-By: x\nEOF\n)\"",
    'grep -rn "DROP TABLE" src 2>/dev/null | head -5',
    'node "C:/k/cli.mjs" melhorias anotar "bloqueou git reset --hard citado"',
    "cat > a.test.mjs <<'EOF'\nperigo('git reset --hard'); // don't\nEOF\nnpm test",
  ];
  for (const c of livres) assert.equal(perigo(c), null, c);
  for (const c of ['echo "copie .env.local"', 'git commit -m "ignora .env"', "cat > t.mjs <<'EOF'\nler('.env')\nEOF"]) assert.equal(comandoTocaSegredo(c), false, c);

  const barrados = [
    'echo "rm -rf x" | bash', 'echo "rm -rf x" | grep rm | sh', 'echo "rm -rf x" > a.sh; bash a.sh', '{ echo "rm -rf x"; } | bash', 'for i in 1; do echo "rm -rf x"; done | sh',
    'echo "a"; rm -rf x', 'echo "$(rm -rf x)"', 'echo "`rm -rf x`"', 'echo "a\\"; rm -rf x; echo "b"', "echo a # don't\nrm -rf x # don't",
    'bash -c "rm -rf x"', 'pwsh -Command "Remove-Item x -Recurse -Force"', 'sqlcmd -Q "DROP TABLE x"', 'eval "rm -rf x"', 'xargs -I{} sh -c "rm -rf {}"',
    'rg --pre "rm -rf x" a', 'git commit -m "x" && git reset --hard', 'git commit -m "x" ; git add .',
    "bash <<'EOF'\nrm -rf x\nEOF", "cat > a.sh <<'EOF'\nrm -rf x\nEOF\nbash a.sh", "cat > a.txt <<'EOF'\nx\nEOF\nrm -rf x\nEOF", 'cat > a.txt <<EOF\n$(rm -rf x)\nEOF',
    "cat <<'EOF' | bash\nrm -rf x\nEOF", "git commit -m \"$(cat <<'EOF'\nx\nEOF\nrm -rf x\nEOF\n)\"", "echo \"\ncat > b <<'EOF'\n\"; rm -rf x\nEOF",
  ];
  for (const c of [...barrados, "sh -c 'rm -fr x'", '(rm -r -f x)', '/bin/rm -rf x', '\\rm --recursive --force x']) assert.ok(perigo(c), c);
  for (const c of ['docker run --rm -it img', 'npm run farm -rf', 'bash -c "rm a.txt"', 'bash -c "rm -r pasta"']) assert.equal(perigo(c), null, c);
  for (const c of ['grep "SENHA" ".env"', 'echo "x" > ".env"', 'echo "$(cat .env)"', 'cat ".env"', "cat > .env <<'EOF'\nx\nEOF", 'git commit -F ".env"', 'git commit -m "x" -- ".env"', 'node -e "ler(\'.env\')"']) assert.equal(comandoTocaSegredo(c), true, c);
  assert.equal(semDados('npm test'), 'npm test');
});

test('melhorias: avisa o que voltou depois de corrigido, ignora trava normal e guarda a versão', (t) => {
  const p = usar(t);
  const achar = (texto) => listarMelhorias().find((g) => g.texto === texto);
  for (const texto of ['defeito volta', 'trava normal']) registrar(p.cfg, { tipo: 'bloqueio', texto });
  assert.match(achar('defeito volta').kit, /^\d+\.\d+\.\d+ /);
  resolverMelhorias([achar('defeito volta').chave]);
  resolverMelhorias([achar('trava normal').chave], { normal: true });
  assert.equal(achar('defeito volta'), undefined);
  assert.equal(registrar(p.cfg, { tipo: 'bloqueio', texto: 'trava normal' }), false);
  assert.equal(registrar(p.cfg, { tipo: 'bloqueio', texto: 'defeito volta' }), true);
  assert.match(achar('defeito volta').voltou, /^\d{4}-/);
  assert.equal(achar('trava normal'), undefined);
  assert.equal(listarMelhorias()[0].texto, 'defeito volta');
  assert.match(resumo(p.cfg), /1 VOLTARAM/);
});

test('custo: soma tempo por task, ignora fim repetido e ambiente, e cobra a reprovação do programador', (t) => {
  const p = usar(t);
  const roda = (agente, ...respostas) => {
    const id = `c-${agente}-${Math.random()}`;
    const ia = agente === 'verificador' ? 'ollama' : 'claude';
    vincular(p.cfg, id, agente, preparar({ cfg: p.cfg, agente, prompt: 'TASK: T-012', ia, cli: 'kit' }).prompt);
    for (const r of respostas) encerrar(p.cfg, id, r);
  };
  roda('testador', 'FEITO: x');
  roda('programador', 'FEITO: x');
  roda('revisor', 'VEREDITO: REPROVADO', 'resumo sem veredito');
  roda('verificador', 'VEREDITO: REPROVADO - AMBIENTE');
  roda('revisor', 'VEREDITO: APROVADO');
  const { tasks, agentes } = custos({ projeto: path.basename(p.raiz) });
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].reprovacoes, 1);
  assert.equal(tasks[0].vezes, 5);
  assert.deepEqual(agentes.map((a) => [a.agente, a.vezes, a.reprovacoes]).sort(), [['programador', 1, 1], ['revisor', 2, 0], ['testador', 1, 0], ['verificador', 1, 0]]);
  assert.equal(custos({ projeto: 'outro' }).agentes.length, 0);
});

test('melhorias: mascara credencial, separa sugestões e nunca derruba quem chama', (t) => {
  const p = usar(t);
  const alvos = ['sqlcmd -U sa -P s3nha1 -Q x', 'isql -user a -password s3nha2', 'curl -H "Authorization: Bearer s3nha3s3nha3"', 'psql postgres://u:s3nha4@h/db', 'isql -pas s3nha5', 'mysql -u root -ps3nha6 loja', 'sqlcmd -U sa -Ps3nha7'];
  for (const alvo of alvos) assert.equal(registrar(p.cfg, { tipo: 'bloqueio', texto: 'teste de máscara', alvo }), true);
  for (const texto of ['subir limite para 400', 'subir limite para 500']) registrar(p.cfg, { tipo: 'sugestao', texto });
  for (const texto of ['reproduzir com claude -p e conferir o hook', 'mkdir -p docs/novo falhou', 'a opção -path x', 'rode -pasta x']) {
    registrar(p.cfg, { tipo: 'sugestao', texto });
    assert.ok(listarMelhorias().some((g) => g.texto === texto), texto);
  }
  const f = path.join(process.env.KIT_CASA, '.kit-agentes/melhorias.jsonl');
  assert.doesNotMatch(fs.readFileSync(f, 'utf8'), /s3nha/);
  fs.appendFileSync(f, '{linha quebrada\n');
  assert.equal(listarMelhorias().filter((g) => /subir limite/.test(g.texto)).length, 2);
  assert.equal(registrar({}, { tipo: 'erro', texto: 'sem projeto' }), false);
});

test('mapa: declarações Delphi (Windows-1252) e TypeScript com número de linha', (t) => {
  const p = usar(t);
  const f = path.join(p.raiz, 'u.pas');
  fs.writeFileSync(f, Buffer.from('unit u;\ninterface\n// Emiss\xe3o\ntype\n  TCTe = class\n    procedure Emitir(const A: string);\n  end;\nimplementation\nprocedure TCTe.Emitir(const A: string);\nbegin\nend;\nend.', 'latin1'));
  const m = mapa(f);
  assert.deepEqual(m.itens.map((x) => x.n), [1, 2, 5, 6, 8, 9]);
  assert.deepEqual(mapa(path.join(p.raiz, 'src/grande.mjs'), { faixa: [400, 480] }).itens.map((x) => x.n), [410, 460]);
});

test('aprendizados: colhe, deduplica, mascara, processa e só vale depois de aprovado', (t) => {
  const p = usar(t);
  const itens = colher('FEITO: x\nANOTAR: bug: CFOP 5353 exige UF igual, senha=abc123\n- **ANOTAR:** decisão: usar tabela em memória\nANOTAR: nada\n');
  assert.equal(itens.length, 2);
  assert.deepEqual(itens.map((x) => x.tipo), ['bug', 'decisao']);
  assert.doesNotMatch(itens[0].texto, /abc123/);
  assert.equal(enfileirar(p.raiz, [...itens, itens[0]], { task: 'T-012' }), 2);
  assert.equal(enfileirar(p.raiz, itens, { task: 'T-012' }), 0);
  assert.equal(pegarFila(p.raiz).fila.length, 2);
  enfileirar(p.raiz, [{ tipo: 'bug', texto: 'chegou durante o escriba' }], {});
  concluirFila(p.raiz);
  assert.deepEqual(lerFila(p.raiz).map((x) => x.texto), ['chegou durante o escriba']);

  const PEND = 'Kit/Projetos/Loja/PENDENTES.md';
  p.nota(PEND, '# Pendentes\n\n## CFOP 5353 exige UF igual\nOrigem e destino na mesma UF para CFOP 5353.\n\n## Outro assunto\nTexto longo o bastante para entrar na busca de aprendizados.\nGERAL: sim\n');
  assert.equal(carregar(p.cfg).length, 0);
  assert.equal(resolverPendentes(p.cfg, [1]), 1);
  assert.equal(lerPendentes(p.cfg).length, 1);
  assert.equal(buscar('CFOP 5353 UF', carregar(p.cfg)).length, 1);
  assert.ok(fs.existsSync(path.join(p.cofre, 'Kit/Projetos/Loja/Aprendizados/CFOP 5353 exige UF igual.md')));
  fs.appendFileSync(path.join(p.cofre, PEND), '\n## CFOP 5353 exige UF igual\nRepetido pelo escriba; não pode entrar duas vezes.\n');
  assert.equal(resolverPendentes(p.cfg, [2]), 1);
  assert.equal(carregar(p.cfg).length, 1);
  assert.equal(resolverPendentes(p.cfg, 'todos'), 1);
  assert.ok(fs.existsSync(path.join(p.cofre, 'Kit/Geral/Aprendizados/Outro assunto.md')));
  assert.equal(fs.existsSync(path.join(p.cofre, PEND)), false);
  assert.equal(fs.existsSync(path.join(p.raiz, 'docs/aprendizados')), false);
});

test('obsidian: vem antes dos docs antigos, não mistura projetos e migra sem apagar', (t) => {
  const velho = '## Rejeição 539 CT-e duplicado\nConsultar a chave antes de reenviar.\n\n## Prazo de cancelamento\nCancelar o CT-e em até 7 dias corridos.\n';
  const p = usar(t, { arquivos: { 'docs/aprendizados/2026-11.md': velho, 'docs/aprendizados/PENDENTES.md': '## Pendência velha\nAinda não aprovada por ninguém.\n' } });
  p.nota('Kit/Projetos/Loja/Documentos/Manual.md', '---\ntipo: x\n---\n# Manual\n\n## Rejeição 539 CT-e duplicado\nVersão nova da regra, do manual.\n');
  p.nota('Kit/Geral/Livre.md', 'Nota escrita à mão pela pessoa, sem nenhum subtítulo.');
  p.nota('Kit/Projetos/Outro/Documentos/X.md', '## Segredo do outro projeto\nNão pode aparecer aqui de jeito nenhum.\n');
  p.nota('Diario.md', '## Diário pessoal\nFora da pasta do kit, nunca é lido por ele.\n');
  const titulos = (op) => carregar(p.cfg, op).map((b) => b.texto.split('\n')[0]);
  assert.deepEqual(titulos(), ['## Rejeição 539 CT-e duplicado', '## Livre', '## Prazo de cancelamento']);
  assert.match(carregar(p.cfg)[0].texto, /Versão nova/);
  assert.ok(titulos({ todos: true }).includes('## Segredo do outro projeto'));
  assert.ok(!titulos({ todos: true }).includes('## Diário pessoal'));
  assert.match(resumo(p.cfg), /fora do Obsidian: 2/);
  assert.deepEqual(migrar(p.cfg), { aprovados: 1, pendentes: 1 });
  assert.deepEqual(migrar(p.cfg), { aprovados: 0, pendentes: 0 });
  assert.equal(fs.readFileSync(path.join(p.raiz, 'docs/aprendizados/2026-11.md'), 'utf8'), velho);
  assert.doesNotMatch(resumo(p.cfg), /fora do Obsidian/);
});

test('obsidian: acha o vault único do aplicativo; com vários ou nenhum, não adivinha', (t) => {
  const p = usar(t, { config: { obsidian: {} } });
  const f = path.join(process.env.KIT_CASA, 'obsidian/obsidian.json');
  t.after(() => fs.rmSync(path.dirname(f), { recursive: true, force: true }));
  assert.equal(vault(p.cfg).ausente, true);
  assert.match(resumo(p.cfg), /sem onde salvar/);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const gravar = (...v) => fs.writeFileSync(f, JSON.stringify({ vaults: Object.fromEntries(v.map((x, i) => [i, { path: x }])) }));
  gravar(p.cofre, path.join(p.cofre, 'apagado'));
  assert.equal(vault(p.cfg).raiz, p.cofre);
  gravar(p.cofre, p.raiz);
  assert.match(vault(p.cfg).erro, /há 2 vaults/);
  enfileirar(p.raiz, [{ tipo: 'bug', texto: 'não pode se perder' }], {});
  assert.match(pedir(p, 'escriba', 'organize').negar, /há 2 vaults[\s\S]*fila fica guardada/);
  assert.equal(lerFila(p.raiz).length, 1);
});

test('escriba: o kit grava no Obsidian o que ele devolve, uma vez só', (t) => {
  const p = usar(t);
  p.nota('Kit/Geral/NCM.md', '## NCM vazio na emissão\nPreencher NCM antes de emitir o CT-e, senão rejeita.\n');
  enfileirar(p.raiz, [{ tipo: 'bug', texto: 'NCM vazio na emissão rejeita' }, { tipo: 'bug', texto: 'CFOP sem UF quebra ao emitir CT-e com NCM divergente' }], { task: 'T-012' });
  const r = pedir(p, 'escriba', 'organize');
  assert.doesNotMatch(r.prompt, /NCM vazio na emissão rejeita/);
  assert.match(r.prompt, /JÁ NO OBSIDIAN[\s\S]*Preencher NCM/);
  vincular(p.cfg, 'e1', 'escriba', r.prompt);
  encerrar(p.cfg, 'e1', 'PENDENTES: 1\nVEREDITO: OK'); // disse que tem, mas não mandou: a fila fica (só o item que sobrou após triagem)
  assert.equal(lerFila(p.raiz).length, 1);
  const resposta = 'PENDENTES: 1\nDESCARTADOS: 0\nVEREDITO: OK\n\n## CFOP sem UF quebra\n**TIPO:** bug\n- CAUSA: UF vazia\nSOLUÇÃO: validar UF\n  antes de emitir\nGERAL: nao\n\nResumo final do agente.';
  encerrar(p.cfg, 'e1', resposta);
  assert.deepEqual(lerPendentes(p.cfg), ['## CFOP sem UF quebra\nTIPO: bug\nCAUSA: UF vazia\nSOLUCAO: validar UF antes de emitir\nGERAL: nao\nORIGEM: T-012\nFILA: CFOP sem UF quebra ao emitir CT-e com NCM divergente']);
  assert.equal(lerFila(p.raiz).length, 0);
  resolverPendentes(p.cfg, 'todos', { descartar: true });
  encerrar(p.cfg, 'e1', resposta); // evento repetido não ressuscita o descartado
  assert.equal(lerPendentes(p.cfg).length, 0);
});

test('converter: documentos viram .md, erro em um não para os outros e o original fica', (t) => {
  const p = usar(t, { arquivos: {
    // Imita a linha de comando do MarkItDown: <arquivo> -o <saída>.
    'falso.mjs': "import fs from 'node:fs'; const [a, , o] = process.argv.slice(2); if (a === '--version') process.exit(0); const s = fs.readFileSync(a, 'utf8'); if (s === 'ruim') { console.error('Traceback\\nPDF corrompido'); process.exit(1); } fs.writeFileSync(o, '# ' + s);",
    'doc/Manual ação.pdf': 'regra '.repeat(50), 'doc/sub/tabela.xlsx': 'celula '.repeat(50), 'doc/ruim.pdf': 'ruim', 'doc/scan.pdf': 'x',
    'doc/velho.doc': 'x', 'doc/~$aberto.docx': 'x', 'doc/leia.txt': 'x', 'doc/node_modules/x.html': 'x',
  } });
  const ferramenta = [process.execPath, path.join(p.raiz, 'falso.mjs')];
  assert.deepEqual(acharMarkitdown([['comando-que-nao-existe'], ferramenta]), ferramenta);
  assert.equal(acharMarkitdown([['comando-que-nao-existe']]), null);
  const r = Object.fromEntries(converter(p.raiz, [path.join(p.raiz, 'doc')], { ferramenta }).map((x) => [path.basename(x.origem), x]));
  assert.deepEqual(Object.keys(r).sort(), ['Manual ação.pdf', 'ruim.pdf', 'scan.pdf', 'tabela.xlsx', 'velho.doc']);
  assert.match(fs.readFileSync(r['Manual ação.pdf'].saida, 'utf8'), /^# regra/);
  assert.equal(path.basename(r['tabela.xlsx'].saida), 'sub - tabela.xlsx.md');
  assert.equal(r['ruim.pdf'].erro, 'PDF corrompido');
  assert.match(r['scan.pdf'].aviso, /digitalizado/);
  assert.match(r['velho.doc'].erro, /docx/);
  assert.throws(() => converter(p.raiz, ['https://x.test/a.pdf'], { ferramenta }), /não existe/);
  assert.equal(limparConvertidos(p.raiz), true);
  assert.ok(fs.existsSync(path.join(p.raiz, 'doc/Manual ação.pdf')));
});

// ---------- pacote e despacho ----------

test('pacote: leva task, regra citada, aprendizado, mapa e comandos, dentro do teto', (t) => {
  const p = usar(t, { arquivos: { 'docs/aprendizados/2026-11.md': '## CFOP e UF na emissão\nCFOP 5xxx só dentro do estado; validar antes do envio do CT-e.\n' } });
  const task = acharTask(p.cfg, 'T-012');
  const s = montar({ cfg: p.cfg, agente: 'programador', task });
  for (const e of [/### T-012/, /AR-01: emitir não muda/, /CFOP 5xxx só dentro/, /src\/grande\.mjs:400-480 \(900 linhas\)/, /410: export function f409/, /1: export function emitir/, /test: npm test/]) assert.match(s, e);
  assert.doesNotMatch(s, /SE-02/);
  const curto = montar({ cfg: { ...p.cfg, limites: { ...p.cfg.limites, pacote: 500 } }, agente: 'programador', task });
  // Task, leitura e comandos nunca são cortados; o resto (regra, aprendizado, mapa) encolhe.
  assert.ok(curto.includes(task.texto));
  assert.match(curto, /pacote cortado aqui \(500 caracteres\); a task acima está inteira/);
  assert.doesNotMatch(curto, /# MAPA/);
  assert.ok(curto.length < s.length, `${curto.length} de ${s.length}`);
});

test('pacote: revisor recebe o diff só dos arquivos da task', (t) => {
  const p = usar(t, { git: true });
  fs.writeFileSync(path.join(p.raiz, 'src/cfop.mjs'), 'export const novo = 1;\n');
  fs.writeFileSync(path.join(p.raiz, 'src/outro.mjs'), 'export const x = 2;\n');
  const s = montar({ cfg: p.cfg, agente: 'revisor', task: acharTask(p.cfg, 'T-012') });
  assert.match(s, /novo = 1/);
  assert.doesNotMatch(s, /x = 2/);
});

const pedir = (p, agente, prompt, ia = 'claude') => preparar({ cfg: p.cfg, agente, prompt, ia, cli: 'kit' });

test('despacho: recusa agente de fora, sem task, task inexistente e task inválida', (t) => {
  const p = usar(t, { arquivos: { 'docs/planos/ruim.md': '### T-050: x\n- [ ] Concluída\n- TIPO: api\n' } });
  assert.match(pedir(p, 'Explore', 'x').negar, /não é do kit/);
  fs.mkdirSync(path.join(p.raiz, '.claude/agents'), { recursive: true });
  fs.writeFileSync(path.join(p.raiz, '.claude/agents/ciot-agent.md'), 'x');
  assert.match(pedir(p, 'ciot-agent', 'x').negar, /programador só trabalha com task/);
  assert.match(pedir(p, '../ciot-agent', 'x').negar, /não é do kit/);
  assert.equal(pedir(p, 'web-fetch', 'x').prompt, 'x');
  assert.match(pedir(p, 'programador', 'faz aí').negar, /TASK: T-xxx/);
  assert.match(pedir(p, 'programador', 'TASK: T-999').negar, /não existe/);
  assert.match(pedir(p, 'testador', 'TASK: T-050').negar, /não está pronta[\s\S]*falta ARQ/);
});

test('despacho: ciclo completo com vínculo pela marca, leitura contada, ANOTAR e rodadas', (t) => {
  const p = usar(t);
  const r = pedir(p, 'programador', 'TASK: T-012\nLER: src/outro.mjs\nFaça.');
  assert.match(r.prompt, /\[kit:[0-9a-f]{8}\]/);
  assert.match(conferir({ cfg: p.cfg, agenteId: 'a1', agente: 'programador', acao: 'ler', caminho: 'src/cte.mjs' }), /sem pacote/);
  assert.equal(vincular(p.cfg, 'a1', 'programador', r.prompt).task, 'T-012');
  const c = (acao, caminho) => conferir({ cfg: p.cfg, agenteId: 'a1', agente: 'programador', acao, caminho });
  assert.equal(c('ler', 'src/outro.mjs'), null);
  assert.equal(c('ler', 'src/cte.mjs'), null);
  assert.equal(lerEstado(p.raiz).agentes.a1.linhas, 4);
  assert.match(pedir(p, 'programador', 'TASK: T-012').prompt, /kit:/);
  assert.equal(encerrar(p.cfg, 'a1', 'FEITO: ok\nANOTAR: padrão: validar antes de montar o XML').anotados, 1);
  assert.equal(lerFila(p.raiz)[0].task, 'T-012');

  for (let i = 1; i <= 3; i++) {
    const rev = pedir(p, 'revisor', 'TASK: T-012');
    vincular(p.cfg, `r${i}`, 'revisor', rev.prompt);
    assert.equal(encerrar(p.cfg, `r${i}`, 'ACHADOS: x\nVEREDITO: REPROVADO').veredito, 'REPROVADO');
    encerrar(p.cfg, `r${i}`, 'VEREDITO: REPROVADO'); // evento repetido não conta de novo
    assert.equal(lerEstado(p.raiz).rodadas['T-012'], i);
    if (i === 2) {
      p.cfg.ias.claude['programar.forte'] = 'opus#high';
      assert.match(pedir(p, 'programador', 'TASK: T-012').negar, /programador-forte/);
      assert.ok(pedir(p, 'programador-forte', 'TASK: T-012').prompt);
    }
  }
  assert.match(pedir(p, 'programador-forte', 'TASK: T-012').negar, /3 rodadas/);
});

test('despacho: sem marca, só vincula quando não há dúvida', (t) => {
  const p = usar(t);
  pedir(p, 'revisor', 'TASK: T-012');
  pedir(p, 'revisor', 'TASK: T-012');
  assert.equal(vincular(p.cfg, 'x', 'revisor', ''), null);
  pedir(p, 'leitor', 'Resuma como funciona emitir');
  assert.equal(vincular(p.cfg, 'y', 'leitor', '').agente, 'leitor');
});

test('despacho: segunda task no mesmo checkout pede worktree, e a worktree isola', (t) => {
  const p = usar(t, { git: true, arquivos: { 'docs/planos/b.md': TASK.replace('T-012', 'T-013').replaceAll('cfop.', 'uf.') } });
  const wt = `${p.raiz}-T-013`;
  execFileSync('git', ['-C', p.raiz, 'worktree', 'add', '-q', wt, '-b', 'kit/T-013'], { stdio: 'ignore', windowsHide: true });
  t.after(() => fs.rmSync(wt, { recursive: true, force: true, maxRetries: 3 }));
  vincular(p.cfg, 'a', 'programador', pedir(p, 'programador', 'TASK: T-012').prompt);
  assert.match(pedir(p, 'programador', 'TASK: T-013').negar, /worktree/);
  assert.match(pedir(p, 'programador', 'TASK: T-013\nPASTA: C:/Windows').negar, /não é worktree/);
  const r = pedir(p, 'programador', `TASK: T-013\nPASTA: ${wt}`);
  assert.ok(r.prompt.includes(`PASTA: ${wt}`));
  vincular(p.cfg, 'b', 'programador', r.prompt);
  const c = (acao, caminho, comando) => conferir({ cfg: p.cfg, agenteId: 'b', agente: 'programador', acao, caminho, comando });
  assert.equal(c('ler', path.join(wt, 'src/cte.mjs')), null);
  assert.match(c('ler', path.join(p.raiz, 'src/cte.mjs')), /fora de/);
  assert.equal(c('criar', path.join(wt, 'src/uf.mjs')), null);
  assert.equal(c('shell', null, `cd "${wt}" && npm test`), null);
  assert.ok(c('shell', null, 'cd .. && npm test'));
});

// ---------- testes, conclusão, arquivo morto ----------

test('testes: lê JUnit e separa passou, falhou e pulado', () => {
  const t = lerJUnit('<testsuite><testcase name="a" time="0.1"/><testcase classname="C" name="b"><failure message="x &lt; y">det</failure></testcase><testcase name="c"><skipped/></testcase></testsuite>');
  assert.deepEqual(t.map((x) => x.status), ['passou', 'falhou', 'pulado']);
  assert.equal(t[1].mensagem, 'x < y');
});

test('concluir: exige suíte verde depois da última edição e revisão aprovada', (t) => {
  const p = usar(t, { arquivos: { 'ok.js': 'process.exit(require("fs").existsSync("quebra") ? 1 : 0)' }, config: { comandos: { test: 'node ok.js' } } });
  assert.throws(() => concluir(p.cfg, 'T-012'), /não rodou.*sem revisão/);
  fs.writeFileSync(path.join(p.raiz, 'quebra'), '');
  assert.equal(rodarSuite(p.cfg).status, 'FALHOU');
  fs.rmSync(path.join(p.raiz, 'quebra'));
  registrarEdicao(p.cfg, path.join(p.raiz, 'src/cfop.mjs'));
  atualizar(p.raiz, (e) => { for (const k in e.sujo) e.sujo[k] -= 1000; });
  assert.equal(rodarSuite(p.cfg).status, 'PASSOU');
  assert.deepEqual(lerEstado(p.raiz).sujo, {});
  atualizar(p.raiz, (e) => { e.vereditos['T-012'] = { revisor: { veredito: 'REPROVADO', quando: Date.now() } }; });
  assert.throws(() => concluir(p.cfg, 'T-012'), /revisor reprovou/);
  atualizar(p.raiz, (e) => { e.vereditos['T-012'].revisor.veredito = 'APROVADO'; e.sujo.x = Date.now() + 1000; });
  assert.throws(() => concluir(p.cfg, 'T-012'), /edição depois/);
  atualizar(p.raiz, (e) => { e.sujo = {}; });
  assert.equal(concluir(p.cfg, 'T-012'), 'T-012 concluída');
  assert.equal(acharTask(p.cfg, 'T-012').feita, true);
  assert.match(resumo(p.cfg), /1\/1 concluídas[\s\S]*Prontos para arquivar: cfop/);
});

test('arquivar: move plano concluído e sprint fechada; recusa pendente', (t) => {
  const p = usar(t, { git: true, arquivos: { 'docs/TASKS.md': `# Tasks\n\n## S-1 Base\n\n${TASK.replace('[ ]', '[x]').replace('T-012', 'T-001')}\n## S-2 Resto\n\n${TASK.replace('T-012', 'T-002')}` } });
  assert.throws(() => arquivar(p.cfg, 'cfop'), /pendente: T-012/);
  assert.throws(() => arquivar(p.cfg, 's-2-resto'), /pendente/);
  const d = arquivar(p.cfg, 's-1-base');
  assert.match(fs.readFileSync(path.join(p.raiz, d), 'utf8'), /T-001/);
  const resto = fs.readFileSync(path.join(p.raiz, 'docs/TASKS.md'), 'utf8');
  assert.doesNotMatch(resto, /T-001/);
  assert.match(resto, /^# Tasks[\s\S]*## S-2 Resto[\s\S]*T-002/);
  fs.writeFileSync(path.join(p.raiz, 'docs/planos/cfop.md'), TASK.replace('[ ]', '[x]'));
  arquivar(p.cfg, 'cfop');
  assert.equal(fs.existsSync(path.join(p.raiz, 'docs/planos/cfop.md')), false);
  assert.match(fs.readFileSync(path.join(p.raiz, 'docs/arquivo/INDICE.md'), 'utf8'), /s-1-base[\s\S]*cfop/);
  assert.equal(candidatos(p.cfg).length, 1);
});

test('paralelo: cria, reserva, integra num commit e limpa sem tocar no node_modules', (t) => {
  const p = usar(t, { git: true, arquivos: { '.gitignore': 'node_modules/\n.env\n', 'node_modules/x/i.js': '1' } });
  const g = (...a) => execFileSync('git', ['-C', p.raiz, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  g('config', 'user.name', 't'); g('config', 'user.email', 't@t');
  assert.throws(() => criar(p.cfg, 'T-012'), /sem commit \(\.gitignore\)/);
  g('add', '.gitignore'); g('commit', '-qm', 'ig');
  const wt = criar(p.cfg, 'T-012');
  t.after(() => fs.rmSync(wt, { recursive: true, force: true, maxRetries: 3 }));
  assert.ok(fs.existsSync(path.join(wt, 'node_modules/x/i.js')));
  assert.throws(() => criar(p.cfg, 'T-012'), /reservada/);
  fs.writeFileSync(path.join(wt, 'src/cfop.mjs'), 'export const a = 1;\n');
  assert.throws(() => integrar(p.cfg, 'T-012'), /falta revisão/);
  atualizar(p.raiz, (e) => { e.vereditos['T-012'] = { revisor: { veredito: 'APROVADO' } }; });
  fs.writeFileSync(path.join(wt, 'solto.txt'), 'x');
  assert.throws(() => integrar(p.cfg, 'T-012'), /fora de ARQ: solto\.txt/);
  fs.rmSync(path.join(wt, 'solto.txt'));
  assert.match(ver(p.cfg, 'T-012'), /src\/cfop\.mjs[\s\S]*\+export const a = 1/);
  assert.match(integrar(p.cfg, 'T-012'), /integrada em/);
  assert.equal(fs.readFileSync(path.join(p.raiz, 'src/cfop.mjs'), 'utf8').trim(), 'export const a = 1;');
  assert.match(g('log', '-1', '--format=%s'), /T-012: Validar CFOP/);
  assert.equal(fs.existsSync(wt), false);
  assert.ok(fs.existsSync(path.join(p.raiz, 'node_modules/x/i.js')));
  assert.equal(g('branch', '--list', 'kit/*').trim(), '');
});

test('paralelo: em monorepo, pacote do projeto aponta para a worktree e a limpeza não toca no principal', (t) => {
  const p = usar(t, { git: true, arquivos: {
    '.gitignore': 'node_modules/\ndist/\n.env\n', 'node_modules/x/i.js': '1', 'node_modules/@loja/fora/i.js': '1', 'node_modules/@outro/y/i.js': '1',
    'packages/dominio/package.json': '{"name":"@loja/dominio","exports":"./dist/index.js"}', 'packages/dominio/src/index.js': 'principal', 'packages/dominio/dist/index.js': 'compilado',
  } });
  const g = (...a) => execFileSync('git', ['-C', p.raiz, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  g('config', 'user.name', 't'); g('config', 'user.email', 't@t');
  g('add', '.gitignore', 'packages'); g('commit', '-qm', 'ig');
  fs.symlinkSync(path.join(p.raiz, 'packages/dominio'), path.join(p.raiz, 'node_modules/@loja/dominio'), 'junction');
  const wt = criar(p.cfg, 'T-012');
  t.after(() => fs.rmSync(wt, { recursive: true, force: true, maxRetries: 3 }));
  const real = (...x) => fs.realpathSync.native(path.join(...x));
  assert.equal(real(wt, 'node_modules/@loja/dominio'), real(wt, 'packages/dominio'));
  assert.equal(fs.readFileSync(path.join(wt, 'node_modules/@loja/dominio/dist/index.js'), 'utf8'), 'compilado');
  // Dependência de verdade continua vindo do principal, com ou sem escopo.
  for (const f of ['x', '@loja/fora', '@outro/y']) assert.equal(real(wt, 'node_modules', f), real(p.raiz, 'node_modules', f));
  fs.writeFileSync(path.join(wt, 'packages/dominio/dist/index.js'), 'da task');
  assert.equal(fs.readFileSync(path.join(p.raiz, 'packages/dominio/dist/index.js'), 'utf8'), 'compilado');
  assert.match(ver(p.cfg, 'T-012'), /^sem mudança/);
  descartar(p.cfg, 'T-012');
  assert.equal(fs.existsSync(wt), false);
  for (const f of ['node_modules/x/i.js', 'node_modules/@loja/fora/i.js', 'node_modules/@outro/y/i.js', 'node_modules/@loja/dominio/src/index.js', 'packages/dominio/dist/index.js']) assert.ok(fs.existsSync(path.join(p.raiz, f)), f);
});

test('pacote: diz quais arquivos de ARQ já existem, só os que o perfil altera', (t) => {
  const p = usar(t, { arquivos: { 'src/cfop.mjs': 'export const a = 1;\n', 'tests/cfop.test.mjs': '// teste\n' } });
  const task = acharTask(p.cfg, 'T-012');
  const pacote = (agente, ia = 'claude') => montar({ cfg: p.cfg, ia, agente, task });
  assert.match(pacote('programador'), /JÁ EXISTE \(só edição pontual[^)]*\): src\/cfop\.mjs\n/);
  assert.match(pacote('testador', 'ollama'), /JÁ EXISTE \(só editar_arquivo[^)]*\): tests\/cfop\.test\.mjs\n/);
  assert.doesNotMatch(pacote('revisor'), /JÁ EXISTE/);
  // A trava continua igual: o aviso não libera a reescrita.
  assert.match(decidir({ cfg: p.cfg, agente: 'programador', task, acao: 'criar', caminho: 'src/cfop.mjs' }), /já existe: altere com Edit/);
  fs.rmSync(path.join(p.raiz, 'src/cfop.mjs'));
  assert.doesNotMatch(pacote('programador'), /JÁ EXISTE/);
});

test('leitura: recusa por tamanho no modelo local cita os parâmetros da ferramenta dele', (t) => {
  const p = usar(t);
  const task = acharTask(p.cfg, 'T-012');
  const ler = (faixa) => decidir({ cfg: p.cfg, ia: 'ollama', agente: 'programador', task, acao: 'ler', caminho: 'src/grande.mjs', faixa });
  assert.match(ler(), /Leia por faixa de até 800 \(informe inicio e fim\)/);
  assert.equal(ler({ ini: 400, qtd: 81 }), null);
});

test('paralelo: integrar com --forcar libera só a falta de revisão, mantendo a trava de ARQ', (t) => {
  const p = usar(t, { git: true, arquivos: { '.gitignore': '.env\n' } });
  const g = (...a) => execFileSync('git', ['-C', p.raiz, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  g('config', 'user.name', 't'); g('config', 'user.email', 't@t');
  g('add', '.gitignore'); g('commit', '-qm', 'ig');
  const wt = criar(p.cfg, 'T-012');
  t.after(() => fs.rmSync(wt, { recursive: true, force: true, maxRetries: 3 }));
  fs.writeFileSync(path.join(wt, 'src/cfop.mjs'), 'export const a = 1;\n');
  fs.writeFileSync(path.join(wt, 'solto.txt'), 'x');
  assert.throws(() => integrar(p.cfg, 'T-012'), /falta revisão/);
  assert.throws(() => integrar(p.cfg, 'T-012', { forcar: 'revisor aprovou no chat' }), /fora de ARQ: solto\.txt/);
  fs.rmSync(path.join(wt, 'solto.txt'));
  assert.match(integrar(p.cfg, 'T-012', { forcar: 'revisor aprovou no chat' }), /integrada em .*forçada: revisor aprovou no chat/);
});

test('pacote: testador recebe o começo do teste vizinho', (t) => {
  const p = usar(t, { arquivos: { 'tests/outro.test.mjs': "import test from 'node:test'; // estilo da casa\n" } });
  assert.match(montar({ cfg: p.cfg, agente: 'testador', task: acharTask(p.cfg, 'T-012') }), /TESTE VIZINHO.*tests\/outro\.test\.mjs\n.*estilo da casa/);
});

test('planejador recebe modelo do nível, próximo ID e comandos', (t) => {
  const p = usar(t);
  const r = pedir(p, 'planejador', 'NIVEL: ENXUTO\nLER: src/cte.mjs\nDOSSIE\n...').prompt;
  for (const e of [/MODELO ENXUTO/, /PRÓXIMO ID: T-013/, /test: npm test/, /1: export function emitir/]) assert.match(r, e);
});

test('rodar: executa em sessões novas por lote, pula decisão crítica e dependentes, e resume no fim', (t) => {
  const mk = (id, dep, arq) => `### ${id}: Task ${id}\n- [ ] Concluída\n- TIPO: api · DEP: ${dep}\n- ARQ: ${arq}\n`;
  const p = usar(t, {
    config: { limites: { paralelo: 1 } },
    arquivos: {
      'docs/planos/cfop.md': null,
      'docs/planos/fila.md': mk('T-001', 'nenhuma', 'src/a.mjs')
        + mk('T-002', 'T-001', 'src/b.mjs')
        + mk('T-003', 'T-002', 'src/c.mjs')
        + mk('T-004', 'T-001', 'src/d.mjs'),
    },
  });
  const marcar = (id) => {
    const f = path.join(p.raiz, 'docs/planos/fila.md');
    fs.writeFileSync(f, marcarFeitas(fs.readFileSync(f, 'utf8'), [id]).md);
  };
  const chamadas = [];
  const r = rodarFila(p.cfg, {
    ia: 'antigravity',
    cli: 'kit',
    executarSessao({ ia, prompt }) {
      chamadas.push({ ia, prompt });
      const id = prompt.match(/\/kit-executar (T-\d+)/)[1];
      if (id === 'T-002') return { status: 0, saida: 'CRITICO: T-002 — migração apaga coluna antiga | RECOMENDACAO: criar coluna nova em duas fases' };
      marcar(id);
      return { status: 0, saida: `${id} concluída` };
    },
  });

  assert.equal(chamadas.length, 3);
  assert.deepEqual(r.concluidas.map((x) => x.id), ['T-001', 'T-004']);
  assert.deepEqual(r.pendencias.map((x) => x.id), ['T-002']);
  assert.deepEqual(r.aguardando.map((x) => x.id), ['T-003']);
  assert.match(r.texto, /Sessões executadas: 3/);
  assert.match(r.texto, /T-002 \(Task T-002\): migração apaga coluna antiga/);
  assert.match(r.texto, /Recomendação: criar coluna nova em duas fases/);
  assert.match(r.texto, /Tasks aguardando essas decisões: T-003/);
  assert.match(resumo(p.cfg), /Decisões críticas pendentes: T-002/);

  // Simular não executa sessões e respeita pendências existentes.
  const sim = rodarFila(p.cfg, { ia: 'claude', simular: true, executarSessao: () => { throw new Error('não deveria chamar'); } });
  assert.match(sim.texto, /SIMULAÇÃO \(claude\): nenhuma task pronta/);

  // Resolver pendência libera T-002 e T-003.
  assert.equal(removerPendencia(p.raiz, 'T-002'), 1);
  assert.equal(lerPendencias(p.raiz).length, 0);
  registrarPendencia(p.raiz, { id: 'T-002', motivo: 'teste' });
  assert.equal(removerPendencia(p.raiz, 'todas'), 1);
});

test('rodar: sessão que falha sem concluir não entra em loop infinito', (t) => {
  const p = usar(t);
  let n = 0;
  const r = rodarFila(p.cfg, {
    ia: 'claude',
    limite: 5,
    executarSessao() { n++; return { status: 1, saida: 'erro de autenticação' }; },
  });
  assert.equal(n, 1);
  assert.equal(r.concluidas.length, 0);
  assert.equal(r.pendencias.length, 1);
  assert.match(r.pendencias[0].motivo, /sessão falhou \(código 1\)/);
});

test('rodar: sessão que encerra sem concluir guarda o que o concluir recusaria, não o fim da resposta', (t) => {
  const p = usar(t);
  const r = rodarFila(p.cfg, { ia: 'claude', executarSessao: () => ({ status: 0, saida: 'Implementei.\n**Aprendizados:** a fila tem 11 itens.' }) });
  assert.match(r.pendencias[0].motivo, /sem concluir a task: .*suíte não está verde.*sem revisão/);
  assert.doesNotMatch(r.pendencias[0].motivo, /Aprendizados/);
});

test('rodar: antigravity passa --dangerously-skip-permissions e erro de permissão ou saída vazia não grava pendência falsa', (t) => {
  let chamado;
  executarSessaoCli({
    ia: 'antigravity',
    prompt: 'oi',
    cwd: process.cwd(),
    modelo: 'pro',
    executar(bin, args) { chamado = { bin, args }; return { status: 0, stdout: 'ok', stderr: '' }; },
  });
  assert.equal(chamado.bin, 'agy');
  assert.ok(chamado.args.includes('--dangerously-skip-permissions'));
  assert.deepEqual(chamado.args.slice(0, 5), ['-p', 'oi', '--mode', 'auto', '--dangerously-skip-permissions']);
  assert.deepEqual(chamado.args.slice(5), ['--model', 'pro']);

  const p1 = usar(t);
  const rPerm = rodarFila(p1.cfg, {
    ia: 'antigravity',
    executarSessao: () => ({ status: 0, saida: 'permission check failed: user denied permission to run command' }),
  });
  assert.match(rPerm.interrompidoPorErro, /CLI negou permissão/);
  assert.match(rPerm.texto, /⚠️ CLI negou permissão/);
  assert.deepEqual(lerPendencias(p1.raiz), []);

  const p2 = usar(t);
  const rVazio = rodarFila(p2.cfg, {
    ia: 'antigravity',
    executarSessao: () => ({ status: 0, saida: '   ' }),
  });
  assert.match(rVazio.interrompidoPorErro, /saída vazia/);
  assert.deepEqual(lerPendencias(p2.raiz), []);
});

// ---------- falsos bloqueios corrigidos ----------

test('veredito: aceita variações de escrita, recusa pedido sem TASK e avisa quando falta', (t) => {
  const p = usar(t);
  let n = 0;
  const julgar = (resposta, agente = 'revisor', pedido = 'TASK: T-012') => {
    atualizar(p.raiz, (e) => { e.vereditos = {}; e.rodadas = {}; e.delegacoes = {}; });
    const id = `v${n++}`;
    const ia = agente === 'verificador' ? 'ollama' : 'claude';
    vincular(p.cfg, id, agente, preparar({ cfg: p.cfg, agente, prompt: pedido, ia, cli: 'kit' }).prompt);
    const r = encerrar(p.cfg, id, resposta);
    const e = lerEstado(p.raiz);
    return [e.vereditos['T-012']?.[agente]?.veredito, e.rodadas['T-012'] || 0, r.semVeredito];
  };
  for (const v of ['VEREDITO: APROVADO', '**VEREDITO:** APROVADO', '## VEREDITO\nAPROVADO', 'VEREDITO FINAL: APROVADO', 'Conferi tudo. VEREDITO: **APROVADO**', 'IMPORTANTE: x\nVEREDITO: APROVADO']) assert.deepEqual(julgar(v), ['APROVADO', 0, false], v);
  assert.deepEqual(julgar('VEREDITO: APROVADO', 'revisor', '**TASK:** T-012'), ['APROVADO', 0, false]);
  assert.deepEqual(julgar('VEREDITO: REPROVADO'), ['REPROVADO', 1, false]);
  assert.deepEqual(julgar('VEREDITO: REPROVADO - AMBIENTE', 'verificador'), ['REPROVADO', 0, false]);
  for (const v of ['APROVADO', 'VEREDITO: NÃO APROVADO', 'VEREDITO: APROVADO | REPROVADO']) assert.deepEqual(julgar(v), [undefined, 0, true], v);
  assert.match(pedir(p, 'revisor', 'Revise a T-012\nLER: src/cte.mjs').negar, /TASK: T-012/);
  assert.ok(pedir(p, 'revisor', 'LER: src/cte.mjs').prompt);
});

test('tarefas: PADRÃO não impede, genérico e tag não são lacuna, <preencher> é', (t) => {
  const p = usar(t);
  const v = (de, para) => {
    fs.writeFileSync(path.join(p.raiz, 'docs/planos/cfop.md'), TASK.replace(de, para));
    return impeditivos(validar(p.cfg, acharTask(p.cfg, 'T-012')));
  };
  const estilo = 'copiar estilo de src/cte.mjs';
  for (const x of ['como em src/', 'src/grande.mjs', 'usar System.SysUtils', 'src/**/*.mjs']) assert.deepEqual(v(estilo, x), [], x);
  v(estilo, 'como em src/');
  assert.equal(acharTask(p.cfg, 'T-012').leitura.some((a) => a.caminho.startsWith('src/') && !/\.mjs$/.test(a.caminho)), false);
  const assinatura = 'export function validarCfop(cfop, ufOrig, ufDest) // string';
  for (const x of ['f(): Promise<string>', 'Task<IReadOnlyList<Dto>> Validar()', '<CFOP>5353</CFOP>', '<Botao cor="x" />', 'const f = <TItem>(x: TItem) => x', 'valida todo item']) assert.deepEqual(v(assinatura, x), [], x);
  for (const x of ['f(): <tipo>', '<assinatura aqui>', 'TODO', 'a definir']) assert.match(v(assinatura, x).join(), /CONTRATO ainda com lacuna/, x);
});

test('task direta: programador escreve o teste e conclui sem revisão; com risco, não', (t) => {
  const direto = (risco) => `# x\nNIVEL: direto\n\n${TASK.replace('RISCO: fiscal', `RISCO: ${risco}`)}`;
  const p = usar(t, { arquivos: { 'docs/planos/cfop.md': direto('baixo') }, config: { comandos: { test: 'node -e 0' } } });
  const criarTeste = () => decidir({ cfg: p.cfg, agente: 'programador', task: acharTask(p.cfg, 'T-012'), acao: 'criar', caminho: 'tests/cfop.test.mjs' });
  assert.equal(criarTeste(), null);
  assert.match(pedir(p, 'programador', 'TASK: T-012').prompt, /# TASK DIRETA/);
  rodarSuite(p.cfg);
  fs.writeFileSync(path.join(p.raiz, 'docs/planos/cfop.md'), direto('fiscal'));
  assert.match(criarTeste(), /não altera teste/);
  assert.throws(() => concluir(p.cfg, 'T-012'), /sem revisão/);
  fs.writeFileSync(path.join(p.raiz, 'docs/planos/cfop.md'), direto('baixo'));
  assert.equal(concluir(p.cfg, 'T-012'), 'T-012 concluída');
});

test('testes: sem JUnit o relatório traz o resumo do runner; verificador recebe a cobertura mínima', (t) => {
  const p = usar(t, { arquivos: { 's.js': 'console.log("Tests  459 passed (459)")' }, config: { comandos: { test: 'node s.js', coverage: 'npm run cov' }, coberturaMinima: 70 } });
  const r = rodarSuite(p.cfg);
  assert.equal(r.status, 'PASSOU');
  assert.match(r.texto, /459 passed/);
  assert.match(pedir(p, 'verificador', 'TASK: T-012').negar, /kit verificar T-012/);
  assert.match(montar({ cfg: p.cfg, ia: 'claude', agente: 'verificador', task: acharTask(p.cfg, 'T-012'), cli: 'kit' }), /COBERTURA MÍNIMA: 70%/);
});

test('suíte ao encerrar: só segura a sessão que editou', (t) => {
  const p = usar(t, { arquivos: { 's.js': 'process.exit(1)' }, config: { comandos: { test: 'node s.js' } } });
  const f = path.join(p.raiz, 'src/cte.mjs');
  const antes = () => atualizar(p.raiz, (e) => { for (const m of [e.sujo, ...Object.values(e.editou)]) for (const k in m) m[k] -= 1000; });
  registrarEdicao(p.cfg, f, 'A');
  assert.deepEqual([precisaTestar(p.cfg, 'A'), precisaTestar(p.cfg, 'B')], [true, false]);
  registrarEdicao(p.cfg, f, 'B');
  antes();
  rodarSuite(p.cfg, { sessao: 'B' });
  // Vermelha na mão de B: B já sabe; A ainda precisa saber, uma vez. Sem pingue-pongue.
  assert.deepEqual([precisaTestar(p.cfg, 'A'), precisaTestar(p.cfg, 'B')], [true, false]);
  rodarSuite(p.cfg, { sessao: 'A' });
  assert.deepEqual([precisaTestar(p.cfg, 'A'), precisaTestar(p.cfg, 'B')], [false, false]);
  assert.throws(() => concluir(p.cfg, 'T-012'), /suíte não está verde/);
  // Subagente com sessão própria conta para quem o chamou; edição sem dono, para qualquer uma.
  atualizar(p.raiz, (e) => { e.agentes.sub = { sessao: 'A', inicio: Date.now() }; });
  registrarEdicao(p.cfg, f, 'sub');
  assert.deepEqual([precisaTestar(p.cfg, 'A'), precisaTestar(p.cfg, 'B')], [true, false]);
  registrarEdicao(p.cfg, f);
  assert.equal(precisaTestar(p.cfg, 'B'), true);
});

test('paralelo: worktree fica dentro do projeto, fora do git, e não suja o checkout principal', (t) => {
  const p = usar(t, { git: true, arquivos: { '.gitignore': '.env\n', 'package.json': '{"devDependencies":{"vitest":"4"}}' } });
  const g = (...a) => execFileSync('git', ['-C', p.raiz, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  g('config', 'user.name', 't'); g('config', 'user.email', 't@t');
  g('add', '.gitignore', 'package.json'); g('commit', '-qm', 'i');
  const wt = criar(p.cfg, 'T-012');
  assert.equal(path.relative(p.raiz, wt), path.join('.worktrees', 'T-012'));
  assert.doesNotMatch(g('status', '--porcelain'), /worktrees/);
  assert.match(avisoRunner(p.cfg), /vitest/);
  fs.writeFileSync(path.join(p.raiz, 'vitest.config.ts'), "exclude: ['.worktrees/**']");
  assert.equal(avisoRunner(p.cfg), '');
  registrarEdicao(lerConfig(wt), path.join(wt, 'src/cte.mjs'), 'A');
  assert.equal(precisaTestar(p.cfg, 'A'), false);
  assert.equal(precisaTestar(lerConfig(wt), 'A'), true);
  const antiga = path.join(path.dirname(p.raiz), `wt-${path.basename(p.raiz)}-T-099`);
  fs.mkdirSync(antiga);
  t.after(() => fs.rmSync(antiga, { recursive: true, force: true }));
  assert.equal(pastaDe(p.cfg, 'T-099'), antiga);
});

test('escopo: comando com barra normal ou invertida é o mesmo', (t) => {
  const p = usar(t, { config: { comandos: { test: 'tests\\rodar.bat' } } });
  const d = (comando) => decidir({ cfg: p.cfg, agente: 'programador', acao: 'shell', comando });
  assert.equal(d('tests/rodar.bat'), null);
  assert.equal(d('tests\\rodar.bat -v'), null);
  assert.ok(d('tests/rodar.bat && dir'));
});

// ---------- build ----------

test('build: acha o comando em Node, .NET e Delphi; config manda; na dúvida não adivinha', (t) => {
  const p = usar(t, { config: { comandos: {} } });
  const casos = [
    [{ 'package.json': '{"scripts":{"build":"tsc"}}' }, 'npm run build'],
    [{ 'package.json': '{"scripts":{"build":"tsc"}}', 'pnpm-lock.yaml': '' }, 'pnpm run build'],
    [{ 'package.json': '{"scripts":{"test":"x"}}' }, undefined],
    [{ 'package.json': '{ruim' }, undefined],
    [{ 'Api.csproj': '' }, 'dotnet build "Api.csproj"'],
    [{ 'Api.csproj': '', 'Loja.sln': '' }, 'dotnet build "Loja.sln"'],
    [{ 'A.csproj': '', 'B.csproj': '' }, undefined],
    [{}, undefined],
  ];
  for (const [arquivos, esperado] of casos) {
    for (const [f, x] of Object.entries(arquivos)) fs.writeFileSync(path.join(p.raiz, f), x);
    assert.equal(comandoBuild(p.cfg)?.comando, esperado, JSON.stringify(arquivos));
    for (const f of Object.keys(arquivos)) fs.rmSync(path.join(p.raiz, f));
  }
  assert.equal(comandoBuild({ ...p.cfg, comandos: { build: ' make ' } }).comando, 'make');
  assert.equal(compilar(p.cfg).status, 'SEM COMANDO');
});

test('build Delphi: escolhe o Studio pela versão, compila fora do projeto e devolve o .res', { skip: process.platform !== 'win32' }, (t) => {
  // O rsvars falso altera o .res, como o MSBuild faz, e encerra: basta para provar a restauração.
  const p = usar(t, { config: { comandos: {} }, arquivos: { 'App.dproj': '<Project><ProjectVersion>16.1</ProjectVersion></Project>', 'App.res': 'original', 'prog/Embarcadero/Studio/15.0/bin/rsvars.bat': '@echo estragado> App.res\r\n@echo u.pas(3): error E2003: Undeclared identifier\r\n@exit 1\r\n' } });
  const antes = process.env['ProgramFiles(x86)'];
  t.after(() => { process.env['ProgramFiles(x86)'] = antes; });
  process.env['ProgramFiles(x86)'] = path.join(p.raiz, 'prog');
  const { comando } = comandoBuild(p.cfg);
  assert.match(comando, /Studio\\15\.0\\bin\\rsvars\.bat" && MSBuild\.exe "App\.dproj"/);
  assert.match(comando, /DCC_ExeOutput="[^"]*kit-build/);
  assert.doesNotMatch(comando, /\/p:Config=|\/p:Platform=/);
  const comCfg = comandoBuild({ ...p.cfg, build: { config: 'Release', platform: 'Win32' } });
  assert.match(comCfg.comando, /MSBuild\.exe "App\.dproj" \/t:Build \/p:Config=Release \/p:Platform=Win32 \/p:DCC_ExeOutput=/);
  assert.equal(comCfg.preservar.length, 1);
  const comFlag = comandoBuild({ ...p.cfg, build: { config: 'Release', platform: 'Win32' } }, { config: 'Debug', platform: 'Win64' });
  assert.match(comFlag.comando, /\/p:Config=Debug \/p:Platform=Win64/);
  assert.throws(() => comandoBuild(p.cfg, { config: 'Release && whoami' }), /config de build inválida/);
  const r = compilar(p.cfg);
  assert.equal(r.status, 'FALHOU');
  assert.match(r.texto, /## Erros\nu\.pas\(3\): error E2003/);
  assert.equal(fs.readFileSync(path.join(p.raiz, 'App.res'), 'utf8'), 'original');
  fs.writeFileSync(path.join(p.raiz, 'App.dproj'), '<ProjectVersion>19.2</ProjectVersion>');
  assert.equal(comandoBuild(p.cfg), null); // Studio dessa versão não instalado
});

test('build ao encerrar: chama o construtor uma vez por leva de edição, só na sessão que editou', (t) => {
  const p = usar(t, { arquivos: { 'b.js': 'process.exit(require("fs").existsSync("quebra") ? 1 : 0)' }, config: { comandos: { build: 'node b.js' } } });
  const pede = (s) => Boolean(pedirBuild(p.cfg, s, 'kit'));
  const editar = (f, s) => registrarEdicao(p.cfg, path.join(p.raiz, f), s);
  const envelhecer = () => atualizar(p.raiz, (e) => { for (const m of Object.values(e.semBuild)) for (const k in m) m[k] -= 1000; for (const k in e.cobrouBuild) e.cobrouBuild[k] -= 1000; });
  assert.equal(pede('A'), false);
  editar('tests/a.test.mjs', 'A');
  assert.equal(pede('A'), false); // teste não entra no build
  editar('src/cte.mjs', 'A');
  assert.match(pedirBuild(p.cfg, 'A', 'kit'), /kit compilar/);
  assert.deepEqual([pede('A'), pede('B')], [false, false]);
  envelhecer();
  editar('src/cte.mjs', 'A');
  envelhecer();
  assert.equal(compilar(p.cfg, { sessao: 'A' }).status, 'PASSOU');
  assert.equal(pede('A'), false); // já compilado
  assert.equal(pedirBuild({ ...p.cfg, compilarAoEncerrar: false }, 'A', 'kit'), null);

  // concluir exige o build do código atual
  assert.doesNotMatch(tentar(() => concluir(p.cfg, 'T-012')), /build/);
  atualizar(p.raiz, (e) => { e.semBuild.A[path.join(p.raiz, 'src/cte.mjs').replaceAll('\\', '/')] = Date.now() + 1000; });
  assert.match(tentar(() => concluir(p.cfg, 'T-012')), /edição depois do último build/);
  fs.writeFileSync(path.join(p.raiz, 'quebra'), '');
  compilar(p.cfg);
  assert.match(tentar(() => concluir(p.cfg, 'T-012')), /build não está verde \(FALHOU\)/);
});
const tentar = (f) => { try { return f(); } catch (e) { return e.message; } };

// ---------- /kit-melhorias de 2026-12-22 ----------

test('pacote: o corte nunca tira comandos, formato nem limite de leitura', (t) => {
  const longa = TASK.replace('- FAZER: 1)', `- FAZER: ${'detalhe '.repeat(1200)}1)`);
  const p = usar(t, { arquivos: { 'docs/planos/cfop.md': longa } });
  const task = acharTask(p.cfg, 'T-012');
  const s = montar({ cfg: p.cfg, agente: 'programador', task });
  // A task passa do teto sozinha: vai inteira, com TESTES e PRONTO, e o que sobra para o resto tem limite.
  assert.ok(task.texto.length > 8000 && s.includes(task.texto));
  assert.ok(s.length < task.texto.length + 8000 / 4 + 1500, String(s.length));
  assert.match(s, /até 800 linhas por vez[\s\S]*# COMANDOS PERMITIDOS[\s\S]*test: npm test\nbuild: npm run build/);
  assert.match(montar({ cfg: p.cfg, agente: 'planejador', task, nivel: 'ENXUTO' }), /PRÓXIMO ID: T-013[\s\S]*MODELO ENXUTO/);
});

test('pacote: task longa não zera regra citada nem mapa', (t) => {
  const longa = TASK.replace('- FAZER: 1)', `- FAZER: ${'detalhe '.repeat(1200)}1)`);
  const p = usar(t, { arquivos: { 'docs/planos/cfop.md': longa } });
  const s = montar({ cfg: p.cfg, agente: 'testador', task: acharTask(p.cfg, 'T-012') });
  assert.match(s, /- PRONTO: `npm test` verde[\s\S]*AR-01: emitir não muda[\s\S]*# MAPA[\s\S]*410: export function f409/);
});

test('escriba: recebe só o que cabe, sem a task, e o resto da fila não se perde', (t) => {
  const p = usar(t);
  enfileirar(p.raiz, Array.from({ length: 30 }, (_, i) => ({ tipo: 'bug', texto: `ITEM${i} ${'x'.repeat(400)}` })), { task: 'T-012' });
  const vistos = new Set();
  let rodadas = 0;
  while (lerFila(p.raiz).length) {
    const r = pedir(p, 'escriba', 'TASK: T-012\norganize').prompt;
    assert.doesNotMatch(r, /# TASK\n|pacote cortado/);
    const itens = r.match(/ITEM\d+ /g);
    assert.equal(Number(r.match(/APRENDIZADOS \((\d+)/)[1]), itens.length);
    itens.forEach((x) => vistos.add(x));
    vincular(p.cfg, `e${rodadas}`, 'escriba', r);
    encerrar(p.cfg, `e${rodadas}`, 'PENDENTES: 0\nVEREDITO: OK');
    assert.ok(++rodadas < 10);
  }
  assert.equal(vistos.size, 30);
  assert.ok(rodadas > 1);
  enfileirar(p.raiz, [{ tipo: 'bug', texto: 'y'.repeat(500) }], {});
  assert.equal(pegarFila(p.raiz, { teto: 10 }).fila.length, 1); // maior que o teto não trava a fila
});

test('escopo: comando encadeado vale por partes, com rtk na frente ou barra repetida', (t) => {
  const p = usar(t, { config: { comandos: { test: 'dotnet run --project tests/A && dotnet run --project tests/B' } } });
  const d = (comando, cfg = p.cfg) => decidir({ cfg, agente: 'testador', acao: 'shell', comando });
  for (const c of [p.cfg.comandos.test, 'dotnet run --project tests/A', 'dotnet run --project tests\\\\B', 'rtk dotnet run --project tests/B', 'rtk proxy dotnet run --project tests//A', `rtk ${p.cfg.comandos.test}`]) assert.equal(d(c), null, c);
  for (const c of ['dotnet run --project tests/C', 'dotnet run --project tests/A; dir', 'dotnet run --project tests/A && del x', 'rtk', 'rtk git checkout a.ts', 'rtk rtk dotnet run --project tests/C']) assert.ok(d(c), c);
  assert.deepEqual(comandosDe(perfilDe('testador'), { cfg: p.cfg }), { test1: 'dotnet run --project tests/A', test2: 'dotnet run --project tests/B' });
  // Parte que prepara a outra, ou "&&" entre aspas, não se separa.
  for (const test of ['cd api && npm test', 'set X=1 && npm test', 'bash -c "npm run a && npm test"']) {
    const cfg = { ...p.cfg, comandos: { test } };
    assert.deepEqual(comandosDe(perfilDe('testador'), { cfg }), { test });
    assert.ok(d('npm test', cfg), test);
  }
});

test('PRONTO: texto não vira comando, aspas simples passam e o que a trava barra é avisado', (t) => {
  const literal = "Select-String -Path c.yaml -SimpleMatch 'X: ${Y:-600}'";
  const expande = `echo "'$(rm x)'"`;
  const atribuicao = "grep -n 'Ambiente = 2' src/a.pas";
  const executa = "bash -c 'npm test; type a > b'";
  const pronto = [literal, atribuicao, executa, 'Ambiente = 2', 'manual: abrir a tela', 'npm test | tail', 'Não enviados', 'go test ./...', expande].map((c) => `\`${c}\``).join(' · ');
  const p = usar(t, { arquivos: { 'docs/planos/cfop.md': TASK.replace('`npm test` verde', () => pronto) } });
  const task = acharTask(p.cfg, 'T-012');
  const d = (comando) => decidir({ cfg: p.cfg, agente: 'programador', task, acao: 'shell', comando });
  for (const c of [literal, atribuicao, 'go test ./...']) assert.equal(d(c), null, c);
  for (const c of ['Ambiente = 2', 'manual: abrir a tela', 'npm test | tail x', 'Não enviados', expande, executa, `${literal} $(rm x)`]) assert.ok(d(c), c);
  const avisos = validar(p.cfg, task);
  assert.deepEqual(impeditivos(avisos), []);
  assert.equal(avisos.length, 3);
  assert.match(avisos[1], /npm test \| tail.*não vai poder rodar/);
});

test('escopo: conta só as linhas que existem até o fim do arquivo', (t) => {
  const p = usar(t, { config: { limites: { linhasPorLeitura: 300 } } });
  const ler = (faixa, linhasLidas = 0, agente = 'programador') => {
    const ctx = { cfg: p.cfg, agente, liberados: [{ caminho: 'src/grande.mjs', faixa: [500, 900] }], linhasLidas, acao: 'ler', caminho: 'src/grande.mjs', faixa };
    return [decidir(ctx), ctx.linhas];
  };
  assert.deepEqual(ler({ ini: 701 }), [null, 200]);
  assert.deepEqual(ler({ ini: 850, qtd: 100 }), [null, 51]);
  assert.deepEqual(ler({ ini: 850, qtd: 100 }, 1449), [null, 51]);
  assert.match(ler({ ini: 500 })[0], /até 300/);
  assert.match(ler({ ini: 100, qtd: 50 }, 0, 'planejador')[0], /leia só 500-799 ou 800-900/);
});

test('escopo: revisor e testador leem e buscam no projeto, mantendo bloqueio fora da raiz e em segredo; construtor lê o próprio log', (t) => {
  const p = usar(t);
  const task = acharTask(p.cfg, 'T-012');
  const d = (agente, acao, caminho) => decidir({ cfg: p.cfg, agente, task, acao, caminho });
  assert.equal(d('revisor', 'buscar', '.'), null);
  assert.equal(d('revisor', 'buscar', 'src/outro.mjs'), null);
  assert.equal(d('revisor', 'ler', 'src/outro.mjs'), null);
  assert.match(d('revisor', 'buscar', '..'), /fora de/);
  assert.match(d('revisor', 'buscar', '.env'), /segredo/);
  assert.equal(d('testador', 'buscar', '.'), null);
  const log = logDoBuild(p.raiz);
  for (const acao of ['ler', 'buscar']) assert.equal(d('construtor', acao, log), null, acao);
  assert.match(d('construtor', 'ler', path.join(path.dirname(log), 'outro.log')), /fora de/);
  assert.match(d('programador', 'ler', log), /fora de/);
});

test('tarefas: caminho fora da raiz é recusado já no validar', (t) => {
  const p = usar(t, { arquivos: { 'docs/planos/cfop.md': TASK.replace('src/cfop.mjs (novo)', '../lib/a.cs (novo)').replace('· src/cte.mjs\n', '· ../lib/b.cs\n') } });
  const r = impeditivos(validar(p.cfg, acharTask(p.cfg, 'T-012')));
  assert.equal(r.length, 2);
  assert.match(r[0], /ARQ \.\.\/lib\/a\.cs: fora de .*raiz do repositório/);
  assert.match(r[1], /LER \.\.\/lib\/b\.cs: fora de/);
});

test('testes: arquivo temporário preso não derruba o resultado nem deixa a trava', (t) => {
  const p = usar(t, { config: { comandos: { test: 'node -e 0' } } });
  const original = fs.rmSync;
  const presos = [];
  t.mock.method(fs, 'rmSync', (f, op) => {
    if (!path.basename(String(f)).startsWith('kit-testes-')) return original(f, op);
    presos.push(f);
    throw Object.assign(new Error('EPERM'), { code: 'EPERM' });
  });
  assert.equal(rodarSuite(p.cfg).status, 'PASSOU');
  assert.equal(presos.length, 1);
  assert.equal(fs.existsSync(path.join(p.raiz, '.kit/testes.lock')), false);
});

test('trava: dono morto sai na hora; dono vivo segura, e a mensagem diz quem é', (t) => {
  const p = usar(t, { config: { comandos: { test: 'node -e 0' } } });
  const trava = path.join(p.raiz, '.kit/testes.lock');
  // Processo encerrado no meio, sem passar pelo finally.
  const estado = pathToFileURL(path.resolve('nucleo/estado.mjs')).href;
  execFileSync(process.execPath, ['--input-type=module', '-e', `import { travar } from ${JSON.stringify(estado)}; travar(${JSON.stringify(trava)}); process.exit(0);`], { windowsHide: true });
  const morto = donoDaTrava(trava);
  assert.ok(morto.pid);
  assert.equal(rodarSuite(p.cfg, { espera: 0 }).status, 'PASSOU');
  assert.equal(fs.existsSync(trava), false);

  const soltar = travar(trava);
  const r = rodarSuite(p.cfg, { espera: 0 });
  assert.equal(r.status, 'OCUPADO');
  assert.match(r.texto, new RegExp(`PID ${process.pid}, desde .*25 minutos`));
  soltar();

  // Sem dono escrito, ou de outro sistema (WSL): só a idade decide.
  for (const conteudo of ['', JSON.stringify({ ...morto, onde: 'outro/lugar' })]) {
    fs.writeFileSync(trava, conteudo);
    assert.equal(rodarSuite(p.cfg, { espera: 0 }).status, 'OCUPADO');
  }
});

test('leitura: faixa da task maior que o limite já vem dividida, e cada pedaço passa', (t) => {
  const p = usar(t, { config: { limites: { linhasPorLeitura: 300 } }, arquivos: { 'docs/planos/cfop.md': TASK.replace('src/grande.mjs:400-480', 'src/grande.mjs:1-52 · :400-800') } });
  const task = acharTask(p.cfg, 'T-012');
  assert.match(montar({ cfg: p.cfg, ia: 'claude', agente: 'programador', task }), /SÓ COM FAIXA[^:]*: src\/grande\.mjs \(900 linhas\): 1-52, 400-699, 700-800\n/);
  const lerPlan = (ini, qtd) => decidir({ cfg: p.cfg, agente: 'planejador', liberados: task.leitura, acao: 'ler', caminho: 'src/grande.mjs', faixa: { ini, qtd } });
  assert.match(lerPlan(100, 50), /leia só 1-52 ou 400-699 ou 700-800/);
  const ler = (ini, qtd) => decidir({ cfg: p.cfg, agente: 'programador', task, acao: 'ler', caminho: 'src/grande.mjs', faixa: { ini, qtd } });
  assert.equal(ler(400, 300), null);
  assert.equal(ler(700, 101), null);
});

test('leitura: faixas da task que se encostam valem como um trecho só, sem liberar linha nova no planejador', (t) => {
  const faixas = (f) => TASK.replace('src/grande.mjs:400-480', f);
  const p = usar(t, { arquivos: { 'docs/planos/cfop.md': faixas('src/grande.mjs:118-252 · :47-117 · :500-560') } });
  const task = acharTask(p.cfg, 'T-012');
  assert.match(montar({ cfg: p.cfg, ia: 'claude', agente: 'programador', task }), /SÓ COM FAIXA[^:]*: src\/grande\.mjs \(900 linhas\): 47-252, 500-560\n/);
  const ler = (ini, qtd) => decidir({ cfg: p.cfg, agente: 'planejador', liberados: task.leitura, acao: 'ler', caminho: 'src/grande.mjs', faixa: { ini, qtd } });
  assert.equal(ler(47, 206), null);
  assert.equal(ler(118, 135), null);
  assert.match(ler(253, 247), /leia só 47-252 ou 500-560/);
  assert.match(ler(47, 300), /leia só 47-252 ou 500-560/);
});

test('leitura: faixas juntas maiores que o limite continuam divididas', (t) => {
  const p = usar(t, { config: { limites: { linhasPorLeitura: 300 } }, arquivos: { 'docs/planos/cfop.md': TASK.replace('src/grande.mjs:400-480', 'src/grande.mjs:1-200 · :201-400') } });
  const task = acharTask(p.cfg, 'T-012');
  const ler = (ini, qtd, agente = 'programador') => decidir({ cfg: p.cfg, agente, task, liberados: agente === 'planejador' ? task.leitura : undefined, acao: 'ler', caminho: 'src/grande.mjs', faixa: { ini, qtd } });
  assert.match(ler(1, 400), /faixa de até 300/);
  assert.match(ler(500, 50, 'planejador'), /leia só 1-300 ou 301-400/);
  assert.equal(ler(1, 300), null);
});

test('pacote: teste vizinho grande avisa o tamanho', (t) => {
  const p = usar(t, { arquivos: { 'tests/outro.test.mjs': '// linha\n'.repeat(850) } });
  assert.match(montar({ cfg: p.cfg, agente: 'testador', task: acharTask(p.cfg, 'T-012') }), /TESTE VIZINHO.*tests\/outro\.test\.mjs \(\d+ linhas: se precisar de mais, só com faixa\)\n/);
});

test('pacote: primeiro plano só para o Claude e só para quem roda comando', (t) => {
  const p = usar(t);
  const s = (ia, agente) => montar({ cfg: p.cfg, ia, agente, task: acharTask(p.cfg, 'T-012'), cli: 'kit' });
  assert.match(s('claude', 'verificador'), /primeiro plano, com timeout 600000/);
  assert.doesNotMatch(s('claude', 'revisor'), /primeiro plano/);
  assert.doesNotMatch(s('antigravity', 'verificador'), /primeiro plano/);
});

test('segurança: vírgula separa arquivos', () => {
  for (const c of ['git add .env.example, README.md', 'git diff -- a.ts,.env.sample']) assert.equal(comandoTocaSegredo(c), false, c);
  for (const c of ['Get-Content a.txt,.env', 'Get-Content .env, a.txt']) assert.equal(comandoTocaSegredo(c), true, c);
});

// ---------- Windows-1252 ----------

const pedirTroca = (f, ...pares) => fs.writeFileSync(`${f}.trocas`, pares.map(([de, para]) => `<<<<<<< ANTES\n${de}=======\n${para}>>>>>>> DEPOIS\n`).join(''));

test('trocar: mantém Windows-1252, CRLF e todos os outros bytes; falhou, nada muda', (t) => {
  const p = usar(t);
  const f = path.join(p.raiz, 'u.pas');
  // Todos os bytes possíveis, menos NUL e quebras de linha.
  const todos = Buffer.from(Array.from({ length: 255 }, (_, i) => i + 1).filter((x) => x !== 10 && x !== 13));
  const montarArq = (meio) => Buffer.concat([Buffer.from('unit u;\r\n'), todos, Buffer.from(`\r\n${meio}\r\nend.`, 'latin1')]);
  fs.writeFileSync(f, montarArq("  s := 'Emiss\xe3o';\r\n  x := 1;"));
  pedirTroca(f, ["  s := 'Emissão';\n", "  s := 'Emissão não';\n  y := 2;\n"], ['  x := 1;\n', '']);
  const r = trocar(f);
  assert.equal(r.codificacao, 'Windows-1252');
  assert.deepEqual(fs.readFileSync(f), montarArq("  s := 'Emiss\xe3o n\xe3o';\r\n  y := 2;"));
  assert.match(fs.readFileSync(r.copia, 'latin1'), /x := 1/);
  fs.rmSync(r.copia);

  const original = fs.readFileSync(f);
  for (const [pares, erro] of [
    [[['  y := 2;\n', '  y := 3;\n'], ['não tem\n', 'x\n']], /não encontrado/],
    [[['  y := 2;\n', '  y := "→";\n']], /não existe em Windows-1252/],
    [[['y := 2;\n', 'x\n']], /não encontrado/], // pedaço de linha não vale
    [[['  y := 2;\n=======\n', 'x\n']], /formato/],
    [[['', 'x\n']], /formato/],
  ]) {
    pedirTroca(f, ...pares);
    assert.throws(() => trocar(f), erro);
    assert.deepEqual(fs.readFileSync(f), original);
    assert.equal(fs.existsSync(`${f}.trocas`), false);
  }
  fs.writeFileSync(f, 'a\r\nb\r\na\r\nend.');
  pedirTroca(f, ['a\n', 'c\n']);
  assert.throws(() => trocar(f), /aparece 2 vezes/);
  // Só ASCII em Delphi: o primeiro acento entra em 1252. Última linha sem quebra continua sem.
  pedirTroca(f, ['b\n', 'ã\n'], ['end.\n', 'end;\nend.\n']);
  fs.rmSync(trocar(f).copia);
  assert.equal(fs.readFileSync(f, 'latin1'), 'a\r\n\xe3\r\na\r\nend;\r\nend.');
  // UTF-8 com BOM e até com um � de verdade continua UTF-8.
  const u = path.join(p.raiz, 'u.ts');
  fs.writeFileSync(u, '\uFEFFolá \uFFFD\nfim\n');
  pedirTroca(u, ['fim\n', 'não → fim\n']);
  fs.rmSync(trocar(u).copia);
  assert.equal(fs.readFileSync(u, 'utf8'), '\uFEFFolá \uFFFD\nnão → fim\n');
});

test('escopo: "kit ler" e "kit trocar" seguem as mesmas travas de ler e editar', (t) => {
  const p = usar(t);
  const task = acharTask(p.cfg, 'T-012');
  const cli = 'node "C:/k/cli.mjs"';
  const ctx = (agente, comando, extra) => ({ cfg: p.cfg, agente, task, acao: 'shell', comando: `${cli} ${comando}`, cli, dir: p.raiz, ...extra });
  const d = (...a) => decidir(ctx(...a));
  const c = ctx('programador', 'ler src/grande.mjs 400-480');
  assert.equal(decidir(c), null);
  assert.equal(c.linhas, 81); // conta no teto da task
  assert.equal(d('revisor', 'ler "src/cte.mjs"'), null);
  assert.equal(d('programador', 'ler ../cte.mjs', { dir: path.join(p.raiz, 'src/x') }), null);
  assert.equal(d('programador', 'ler src/grande.mjs 1-100'), null);
  assert.equal(d('programador', 'ler src/outro.mjs'), null);
  assert.match(d('programador', 'ler src/grande.mjs'), /900 linhas\. Leia por faixa de até 800/);
  assert.match(d('programador', 'ler .env'), /segredo/);
  assert.match(d('programador', 'ler src/cte.mjs', { linhasLidas: 5000 }), /teto/);
  assert.equal(d('programador', 'trocar src/cfop.mjs'), null);
  assert.match(d('programador', 'trocar src/cte.mjs'), /fora de ARQ/);
  assert.match(d('programador', 'trocar tests/cfop.test.mjs'), /não altera teste/);
  assert.match(d('testador', 'trocar src/cfop.mjs'), /só escreve teste/);
  assert.match(d('revisor', 'trocar src/cfop.mjs'), /não altera/);
  for (const x of ['trocar src/cfop.mjs; dir', 'ler src/cte.mjs > src/a.ts', 'ler "$(dir)"', 'ler src/cte.mjs src/outro.mjs', 'concluir T-012', 'instalar']) assert.match(d('programador', x), /só roda/, x);
  // O arquivo de trocas só pode ser criado para o que está em ARQ.
  const criarArq = (agente, caminho) => decidir({ cfg: p.cfg, agente, task, acao: 'criar', caminho });
  assert.equal(criarArq('programador', 'src/cfop.mjs.trocas'), null);
  assert.match(criarArq('programador', 'src/cte.mjs.trocas'), /fora de ARQ/);
  assert.match(criarArq('testador', 'src/cfop.mjs.trocas'), /só escreve teste/);
});

test('pacote: avisa quais arquivos são Windows-1252 e ensina a ler e trocar; o diff do revisor vem com acento', (t) => {
  const p = usar(t, { git: true });
  const pacote = (agente) => montar({ cfg: p.cfg, agente, task: acharTask(p.cfg, 'T-012'), cli: 'kit' });
  assert.doesNotMatch(pacote('programador'), /WINDOWS-1252/);
  fs.writeFileSync(path.join(p.raiz, 'src/cte.mjs'), Buffer.from('// Emiss\xe3o\n', 'latin1'));
  fs.writeFileSync(path.join(p.raiz, 'src/cfop.mjs'), Buffer.from('// Emiss\xe3o nova\n', 'latin1'));
  assert.match(pacote('programador'), /# WINDOWS-1252: src\/cte\.mjs · src\/cfop\.mjs\n.*kit ler[\s\S]*kit trocar/);
  assert.match(pacote('revisor'), /# WINDOWS-1252[\s\S]*Emissão nova/);
  assert.doesNotMatch(pacote('revisor'), /kit trocar/);
});

test('segredo: chave de SSH continua barrada, mas o motivo diz o caminho certo', (t) => {
  const p = usar(t);
  const d = (comando) => antes({ cfg: { ...p.cfg, segredos: { claude: true } }, ia: 'claude', acao: 'shell', comando });
  assert.match(d('ssh -i C:/k/hub.pem root@x "docker ps"'), /\.ssh\/config/);
  assert.match(d('./deploy.ps1 -SshIdentityFile C:/k/hub.key'), /\.ssh\/config/);
  assert.match(d('cat .env'), /variável de ambiente/);
});

test('segredo: texto gravado por heredoc e --exclude não disparam; leitura de verdade dispara', () => {
  const env = '.' + 'env';
  const h = (cab, depois = '', aspa = "'", corpo = `nunca ler ${env}`) => `${cab} <<${aspa}EOF${aspa}\n${corpo}\nEOF${depois}`;
  for (const c of [h('cd /c/x && cat > A.md'), h('cat > A.md', '\nwc -l A.md'), h('cat > A.md', '\ngit add A.md && git status'), h('cat > A.md', '', ''), `grep -rn x . --exclude=${env}`]) {
    assert.equal(comandoTocaSegredo(c), false, c);
  }
  for (const c of [h('cat > a.sh', '\nwc -l a.sh | sh'), h('cat > a.sh', '\nbash a.sh'), h('cat > a.sh', '', '', `$(cat ${env})`), `grep x --exclude=a ${env}`]) {
    assert.equal(comandoTocaSegredo(c), true, c);
  }
});

test('escopo: busca em pasta, .bak é recusado, Select-Object passa e o LER soma ao teto', (t) => {
  const p = usar(t);
  const task = acharTask(p.cfg, 'T-012');
  const d = (acao, extra) => decidir({ cfg: p.cfg, agente: 'programador', task, acao, ...extra });
  assert.equal(d('buscar', { caminho: 'src' }), null);
  assert.match(d('criar', { caminho: 'src/cfop.mjs.20260101.bak' }), /não faça cópia/);
  assert.match(d('shell', { comando: 'cp src/cte.mjs src/cte.mjs.bak' }), /não faça cópia/);
  assert.equal(d('shell', { comando: 'npm test 2>&1 | Select-Object -Last 40' }), null);
  assert.ok(d('shell', { comando: 'npm test | Select-Object -Last 40; rm x' }));
  assert.equal(d('ler', { caminho: 'src/cte.mjs', linhasLidas: 1500 }), null);
});

// ---------- /kit-melhorias de 2026-12-23 ----------

test('caminhos e tarefas: dotfiles longos em ARQ e manifestos Lazarus/Docker no validar', (t) => {
  const l = lerLista('.prettierignore (novo) · .gitattributes (novo) · .editorconfig · .gitignore · ... · Dockerfile');
  assert.deepEqual(l.map((x) => x.caminho), ['.prettierignore', '.gitattributes', '.editorconfig', '.gitignore']);

  const taskDocker = TASK.replace('LIB: nenhuma', 'LIB: ACBr (na imagem); fcl-web')
    .replace('src/cfop.mjs (novo)', '.prettierignore (novo) · .gitattributes (novo)');
  const p = usar(t, { arquivos: {
    'docs/planos/cfop.md': taskDocker,
    'package.json': '{"dependencies":{"zod":"4"}}',
    'infra/docker/emissor.Dockerfile': 'FROM debian\nRUN git clone acbr\n',
    'apps/emissor/emissor.lpi': '<RequiredPackages><Item Name="fcl-web"/></RequiredPackages>',
  } });
  const task = acharTask(p.cfg, 'T-012');
  assert.deepEqual(validar(p.cfg, task), []);
  assert.equal(decidir({ cfg: p.cfg, agente: 'programador', task, acao: 'criar', caminho: '.prettierignore' }), null);
  assert.equal(decidir({ cfg: p.cfg, agente: 'programador', task, acao: 'criar', caminho: '.gitattributes' }), null);
  assert.equal(decidir({ cfg: p.cfg, agente: 'programador', task, acao: 'ler', caminho: 'infra/docker/emissor.Dockerfile' }), null);
  assert.equal(decidir({ cfg: p.cfg, agente: 'programador', task, acao: 'ler', caminho: 'apps/emissor/emissor.lpi' }), null);
});

test('escopo: task infra/config sem testador libera testes de ARQ ao programador, mas mantém revisão', (t) => {
  const infra = TASK.replace('TIPO: api', 'TIPO: infra');
  const p = usar(t, { arquivos: { 'docs/planos/cfop.md': infra } });
  const task = acharTask(p.cfg, 'T-012');
  assert.equal(decidir({ cfg: p.cfg, agente: 'programador', task, acao: 'criar', caminho: 'tests/cfop.test.mjs' }), null);
  assert.match(montar({ cfg: p.cfg, agente: 'programador', task }), /# SEM TESTADOR/);
  atualizar(p.raiz, (e) => {
    e.testes = { status: 'PASSOU', inicio: Date.now() + 1, raiz: p.raiz };
    e.build = { status: 'PASSOU', inicio: Date.now() + 1, raiz: p.raiz };
  });
  assert.throws(() => concluir(p.cfg, 'T-012'), /sem revisão/);
});

test('escopo e pacote: teto soma arquivos inteiros de ARQ+LER e pacote preserva TESTES/FAZER', (t) => {
  const gerado = Array.from({ length: 1900 }, (_, i) => `export const a${i} = ${i};`).join('\n');
  const spec = Array.from({ length: 1100 }, (_, i) => `campo_${i}: string`).join('\n');
  const contratoLongo = Array.from({ length: 400 }, (_, i) => `  campo_${i}: string; // detalhe longo`).join('\n');
  const taskGrande = TASK.replace('src/cfop.mjs (novo)', 'src/gerado.ts')
    .replace('src/grande.mjs:400-480 · src/cte.mjs', 'src/spec.yaml:1-300 · src/cte.mjs')
    .replace('  export function validarCfop(cfop, ufOrig, ufDest) // string', contratoLongo);
  const p = usar(t, { config: { limites: { linhasPorLeitura: 300 } }, arquivos: { 'docs/planos/cfop.md': `# Plano\n\n${taskGrande}\n\n### T-099: Outra\n- [ ] Concluída\n- TIPO: api\n`, 'src/gerado.ts': gerado, 'src/spec.yaml': spec } });
  const task = acharTask(p.cfg, 'T-012');
  const teto = tetoLeitura(p.cfg, perfilDe('revisor'), { task, raiz: p.raiz });
  assert.ok(teto >= 1500 + 1900 + 300, String(teto));
  assert.equal(decidir({ cfg: p.cfg, agente: 'revisor', task, acao: 'ler', caminho: 'src/gerado.ts', faixa: { ini: 1, qtd: 300 }, linhasLidas: 2500 }), null);

  const pac = montar({ cfg: p.cfg, agente: 'testador', task });
  assert.match(pac, /teto: \d+/);
  assert.match(pac, /- FAZER: 1\) primeiro dígito/);
  assert.match(pac, /- TESTES: 5353 SP SP vazio/);
  assert.match(pac, /campo_399: string/); // CONTRATO longo também vai inteiro
  assert.match(pac, /nunca leia\/edite por shell/);
  // Agente pode ler o arquivo do plano dentro do limite de linhas por leitura; planejador fora de docs/ segue com faixa rígida.
  assert.equal(decidir({ cfg: p.cfg, agente: 'testador', task, acao: 'ler', caminho: 'docs/planos/cfop.md', faixa: { ini: task.linha, qtd: 20 } }), null);
  assert.equal(decidir({ cfg: p.cfg, agente: 'testador', task, acao: 'ler', caminho: 'docs/planos/cfop.md', faixa: { ini: task.linhaFim + 25, qtd: 5 } }), null);
});

test('escopo: pasta de testes, junit.xml, leituraLivre, comandosExtras e bloqueio de formatador em massa', (t) => {
  const comFormat = TASK.replace('`npm test` verde', '`npm test` e `npm run format` verdes');
  const p = usar(t, {
    config: {
      comandos: { test: 'npm test', format: 'npm run format' },
      leituraLivre: ['dist/emissor/*.xml'],
      comandosExtras: { 'programador-emissor': ['wsl docker run --rm emissor grep'], '*': ['rm -rf /'] },
    },
    arquivos: {
      'docs/planos/cfop.md': comFormat,
      'apps/emissor/testes/TesteCte.pas': 'unit TesteCte;\n',
      'dist/emissor/junit.xml': '<testsuite/>',
      'dist/emissor/saida.xml': '<cte/>',
    },
  });
  const task = acharTask(p.cfg, 'T-012');
  const d = (agente, acao, caminho, extra) => decidir({ cfg: p.cfg, agente, task, acao, caminho, ...extra });

  assert.equal(d('programador-forte', 'buscar', 'apps/emissor/testes'), null);
  assert.equal(d('testador', 'ler', 'dist/emissor/junit.xml'), null);
  assert.equal(d('programador', 'ler', 'dist/emissor/saida.xml'), null);
  assert.match(d('programador', 'editar', 'dist/emissor/saida.xml'), /fora de ARQ/);
  assert.match(d('programador', 'ler', '.env'), /segredo/);

  assert.equal(d('programador-emissor', 'shell', null, { comando: 'wsl docker run --rm emissor grep -rn InfCTe /opt/acbr' }), null);
  assert.ok(d('programador', 'shell', null, { comando: 'wsl docker run --rm emissor grep -rn InfCTe /opt/acbr' }));
  assert.ok(d('programador-emissor', 'shell', null, { comando: 'wsl docker run --rm emissor grep x; rm -rf .' }));
  assert.ok(d('programador-emissor', 'shell', null, { comando: 'rm -rf /' }));
  // Formatador em massa não entra em COMANDOS PERMITIDOS nem no hook depoisDeEditar.
  assert.ok(d('programador', 'shell', null, { comando: 'npm run format' }));
  assert.ok(d('testador', 'shell', null, { comando: 'npm run format' }));
  assert.equal(depoisDeEditar(path.join(p.raiz, 'src/cte.mjs'), 's1'), null);

  // Formatador por arquivo ausente antes do install é pulado em silêncio.
  const p2 = usar(t, { config: { comandos: { test: 'npm test', format: 'formatador_que_nao_existe_xyz --write {file}' } } });
  assert.equal(depoisDeEditar(path.join(p2.raiz, 'src/cte.mjs'), 's1'), null);
});

test('formatador em massa no PRONTO avisa na validação e no pacote; formatador por arquivo passa', (t) => {
  const cmd = 'npx prettier --check src/cfop.mjs';
  const p = usar(t, {
    config: { comandos: { test: 'npm test', format: 'npm run format' } },
    arquivos: { 'docs/planos/cfop.md': TASK.replace('`npm test` verde', `\`npm test\`, \`npm run format\` e \`${cmd}\` verdes`) },
  });
  const task = acharTask(p.cfg, 'T-012');
  const avisos = validar(p.cfg, task).filter((x) => /formata o projeto inteiro/.test(x));
  assert.equal(avisos.length, 1);
  assert.match(avisos[0], /^aviso: PRONTO `npm run format`/);
  const pacote = (agente) => montar({ cfg: p.cfg, ia: 'claude', agente, task, cli: 'kit' });
  assert.match(pacote('programador'), /"npm run format" em PRONTO formata o projeto inteiro: não rode/);
  assert.doesNotMatch(pacote('revisor'), /em PRONTO formata/);
  assert.equal(decidir({ cfg: p.cfg, agente: 'programador', task, acao: 'shell', comando: cmd }), null);
  assert.ok(decidir({ cfg: p.cfg, agente: 'programador', task, acao: 'shell', comando: 'npm run format' }));
});

test('escopo: dependência instalada continua fechada para leitura e a mensagem diz o caminho certo', (t) => {
  const lib = 'node_modules/x/dist/i.js';
  const p = usar(t, { arquivos: { [lib]: 'export const a = 1;\n' } });
  const task = acharTask(p.cfg, 'T-012');
  const d = (agente, acao) => decidir({ cfg: p.cfg, agente, task, acao, caminho: lib });
  assert.match(d('revisor', 'ler'), /dependência instalada, fora do escopo da task T-012.*ferramenta de busca.*FALTA/);
  assert.match(d('programador', 'ler'), /dependência instalada, fora do escopo da task T-012.*LIB.*FALTA/);
  assert.equal(d('revisor', 'buscar'), null);
  assert.ok(d('programador', 'buscar'));
  assert.match(d('programador', 'editar'), /fora de ARQ/);
});

test('rodar: pré-checagem da IA falha antes do laço sem gravar pendência', (t) => {
  const p = usar(t);
  assert.throws(() => verificarIa('claude', { executar: () => ({ status: 1, stderr: 'not found' }) }), /não encontrada/);
  assert.throws(() => verificarIa('claude', {
    executar: (_bin, a) => (a[0] === '--version' ? { status: 0, stdout: '2.0.0' } : { status: 0, stdout: '{"loggedIn":false}' }),
  }), /sem login ativo/);
  assert.doesNotThrow(() => verificarIa('claude', {
    executar: (_bin, a) => (a[0] === '--version' ? { status: 0, stdout: '2.0.0' } : { status: 0, stdout: '{"loggedIn":true}' }),
  }));

  let chamouSessao = 0;
  assert.throws(() => rodarFila(p.cfg, {
    ia: 'claude',
    verificar: () => { throw new Error('CLI "claude" sem login ativo'); },
    executarSessao: () => { chamouSessao++; return { status: 0, saida: '' }; },
  }), /sem login ativo/);
  assert.equal(chamouSessao, 0);
  assert.deepEqual(lerPendencias(p.raiz), []);
});

test('disjuntor: interrompe delegacao e rodarFila com erros, bloqueios repetidos, atritos ou reprocessos', (t) => {
  const p = usar(t);
  assert.equal(disjuntor(p.cfg), null);

  // 1) Erros internos do kit (>= 3): bloqueia delegação sem se auto-registrar e limpa após resolver.
  registrar(p.cfg, { tipo: 'erro', texto: 'PreToolUse Read: falha A' });
  registrar(p.cfg, { tipo: 'erro', texto: 'PreToolUse Read: falha B' });
  assert.equal(disjuntor(p.cfg), null);
  registrar(p.cfg, { tipo: 'erro', texto: 'PreToolUse Read: falha C' });
  const rErro = preparar({ cfg: p.cfg, agente: 'programador', prompt: 'TASK: T-012', ia: 'claude', cli: 'kit' });
  assert.match(rErro.negar, /DISJUNTOR DO KIT ATIVO.*3 erro\(s\) interno\(s\).*\/kit-melhorias/);
  assert.match(resumo(p.cfg, { curto: true }), /DISJUNTOR DO KIT ATIVO/);
  // Não inflou a caixa com um bloqueio próprio.
  assert.equal(listarMelhorias({ projeto: path.basename(p.raiz) }).filter((g) => g.tipo === 'bloqueio').length, 0);

  // Em rodarFila: para antes da sessão e não cria pendência.
  let rodou = 0;
  const filaAntes = rodarFila(p.cfg, { ia: 'claude', executarSessao: () => { rodou++; return { status: 0, saida: '' }; } });
  assert.equal(rodou, 0);
  assert.match(filaAntes.interrompidoPorDisjuntor, /DISJUNTOR DO KIT ATIVO/);
  assert.deepEqual(lerPendencias(p.raiz), []);

  // Resolver os itens libera o disjuntor.
  resolverMelhorias(listarMelhorias({ projeto: path.basename(p.raiz) }).map((g) => g.chave));
  assert.equal(disjuntor(p.cfg), null);

  // 2) Bloqueio repetido (>= 10x no mesmo motivo) durante sessão no rodarFila para sem registrar pendência falsa.
  const filaMeio = rodarFila(p.cfg, {
    ia: 'claude',
    executarSessao: () => {
      rodou++;
      for (let i = 0; i < 10; i++) registrar(p.cfg, { tipo: 'bloqueio', texto: 'teto de 1500 linhas lidas nesta task' });
      return { status: 0, saida: '' };
    },
  });
  assert.equal(rodou, 1);
  assert.match(filaMeio.interrompidoPorDisjuntor, /bloqueio repetido 10x/);
  assert.deepEqual(lerPendencias(p.raiz), []);
  resolverMelhorias(listarMelhorias({ projeto: path.basename(p.raiz) }).map((g) => g.chave));

  // 3) Reprocesso excessivo na mesma task (>= 12) interrompe delegação; desativar disjuntor libera.
  atualizar(p.raiz, (e) => { e.reprocessos['T-012'] = 12; });
  assert.match(preparar({ cfg: p.cfg, agente: 'testador', prompt: 'TASK: T-012', ia: 'claude', cli: 'kit' }).negar, /T-012 com 12 reprocessos/);
  assert.equal(disjuntor({ ...p.cfg, disjuntor: { ...p.cfg.disjuntor, ativo: false } }, { taskId: 'T-012' }), null);
});

test('escopo: comandosExtras alcança revisor, busca somente-leitura segura passa no revisor/leitor/programador e faixa cita StartLine/EndLine no Antigravity', (t) => {
  const grande = `${Array.from({ length: 850 }, (_, i) => `linha ${i + 1}`).join('\n')}\n`;
  const p = usar(t, {
    git: true,
    config: {
      comandosExtras: {
        revisor: ['wsl docker run --rm --entrypoint grep donds-emissor:testes'],
        'programador-emissor': ['wsl docker run --rm --entrypoint grep donds-emissor:testes'],
      },
    },
    arquivos: {
      'src/grande.mjs': grande,
      'docs/planos/cfop.md': `${TASK.replace('src/cte.mjs:1-120', 'src/grande.mjs:1-55')}`,
    },
  });
  const task = acharTask(p.cfg, 'T-012');
  const d = (agente, acao, caminho, extra) => decidir({ cfg: p.cfg, agente, task, acao, caminho, ...extra });

  // comandosExtras funciona para revisor (mesmo com shell: []) e aceita alternação regex entre aspas seguras.
  assert.equal(d('revisor', 'shell', null, { comando: 'wsl docker run --rm --entrypoint grep donds-emissor:testes -rn "TManifesto|TMDFe" /opt/acbr' }), null);
  assert.equal(d('programador-emissor', 'shell', null, { comando: 'wsl docker run --rm --entrypoint grep donds-emissor:testes -rn "TManifesto|TMDFe" /opt/acbr' }), null);
  assert.ok(d('revisor', 'shell', null, { comando: 'wsl docker run --rm --entrypoint grep donds-emissor:testes -rn "$(whoami)" /opt/acbr' }));

  // Busca, diff e listagem somente-leitura seguras passam nos subagentes de código; encadeamento, expansão, flags perigosas, segredo e fora da raiz são barrados.
  assert.equal(d('revisor', 'shell', null, { comando: 'git grep -n "PrepararCte\\|PrepararMdfe"' }), null);
  assert.equal(d('revisor', 'shell', null, { comando: 'git diff -- src/grande.mjs' }), null);
  assert.equal(d('revisor', 'shell', null, { comando: 'Select-String -Path src/*.mjs -Pattern "foo|bar"' }), null);
  assert.equal(d('leitor', 'shell', null, { comando: 'rg -n "foo|bar" src/' }), null);
  assert.equal(d('leitor', 'shell', null, { comando: 'git ls-files "*.mjs"' }), null);
  assert.equal(d('leitor', 'shell', null, { comando: 'git ls-files' }), null);
  assert.equal(d('leitor', 'shell', null, { comando: 'rg --files src/' }), null);
  assert.equal(d('leitor', 'shell', null, { comando: 'Get-ChildItem -Recurse -Filter "*.mjs"' }), null);
  assert.equal(d('leitor', 'shell', null, { comando: 'Get-ChildItem -Filter "*.mjs" | Select-Object Name' }), null);
  assert.equal(d('programador', 'shell', null, { comando: 'git grep -n "foo"' }), null);
  for (const c of [
    'git status -s; git grep -n "foo"',
    'git grep -n "foo"; rm -rf .',
    'git grep -n "$(whoami)"',
    'git grep --no-index "foo" /etc/passwd',
    'rg --pre sh "foo"',
    'grep "SECRET" .env',
    'Select-String -Path "../fora.txt" -Pattern "foo"',
    'Select-String -Path "C:/Windows/win.ini" -Pattern "foo"',
    'git ls-files; rm -rf .',
    'Get-ChildItem -Force',
    'Get-ChildItem -Path "../fora"',
    'Get-ChildItem -Path "C:/Windows"',
    'Get-ChildItem -Filter "*.mjs" | ForEach-Object { rm $_.FullName }',
  ]) assert.ok(d('revisor', 'shell', null, { comando: c }), c);

  // Planejador continua sem busca livre via shell.
  assert.match(d('planejador', 'shell', null, { comando: 'git grep -n "foo"' }), /comandosExtras/);

  // Mensagem de faixa cita StartLine e EndLine no Antigravity quando passa de linhasPorLeitura (800).
  assert.match(d('programador', 'ler', 'src/grande.mjs', { ia: 'antigravity' }), /StartLine e EndLine/);
  assert.match(d('revisor', 'ler', 'src/grande.mjs', { ia: 'antigravity' }), /StartLine e EndLine/);
  assert.match(d('programador', 'ler', 'src/grande.mjs', { ia: 'claude' }), /Leia por faixa de até 800/);

  // Mensagem de bloqueio do revisor informa busca/listagem simples; pacotes de planejador, revisor e construtor orientam limites.
  assert.match(d('revisor', 'shell', null, { comando: 'Select-String -Path (Get-ChildItem).FullName -Pattern foo' }), /git grep -n.*git ls-files/);
  const pacRev = preparar({ cfg: p.cfg, agente: 'revisor', prompt: 'TASK: T-012', ia: 'antigravity', cli: 'kit' }).prompt;
  assert.match(pacRev, /informe StartLine e EndLine/);
  assert.match(pacRev, /busca: git grep -n.*listar arquivos: git ls-files/);
  const pacPlan = preparar({ cfg: p.cfg, agente: 'planejador', prompt: 'Planeje X', ia: 'antigravity', cli: 'kit' }).prompt;
  assert.match(pacPlan, /Busca: docs\/ inteira \(exceto docs\/arquivo\/, que é arquivo morto\)/);
  assert.match(preparar({ cfg: p.cfg, agente: 'construtor', prompt: 'Compile', ia: 'antigravity', cli: 'kit' }).negar, /kit compilar/);
  const pacConst = montar({ cfg: p.cfg, ia: 'antigravity', agente: 'construtor', cli: 'kit' });
  assert.match(pacConst, /LEITURA: até 800 linhas por vez.*build\.log.*StartLine e EndLine/);
  assert.match(pacConst, /LOG DO BUILD: .*build\.log/);
});

test('rodar: disjuntor chama a autocorreção e, liberado, retoma a fila', (t) => {
  const p = usar(t);
  // rodarFila chama autocorrigir quando o disjuntor dispara e retoma concluindo a task.
  registrar(p.cfg, { tipo: 'erro', texto: 'PreToolUse C: boom 3' });
  registrar(p.cfg, { tipo: 'erro', texto: 'PreToolUse D: boom 4' });
  registrar(p.cfg, { tipo: 'erro', texto: 'PreToolUse E: boom 5' });
  let tentativas = 0;
  const rFila = rodarFila(p.cfg, {
    ia: 'antigravity',
    autocorrigir() {
      tentativas++;
      resolverMelhorias(listarMelhorias({ projeto: path.basename(p.raiz) }).map((g) => g.chave));
      return { ok: true, motivo: 'corrigido' };
    },
    executarSessao() {
      const f = path.join(p.raiz, 'docs/planos/cfop.md');
      fs.writeFileSync(f, marcarFeitas(fs.readFileSync(f, 'utf8'), ['T-012']).md);
      return { status: 0, saida: 'T-012 concluída' };
    },
  });
  assert.equal(tentativas, 1);
  assert.equal(rFila.interrompidoPorDisjuntor, '');
  assert.deepEqual(rFila.concluidas.map((x) => x.id), ['T-012']);
  assert.deepEqual(lerPendencias(p.raiz), []);

  // promptDoLote dá autonomia explícita para corrigir config e escopo do projeto sem virar CRITICO.
  const prompt = promptDoLote([{ id: 'T-012', titulo: 'teste' }], { cli: 'kit' });
  assert.match(prompt, /comandosExtras/);
  assert.match(prompt, /leituraLivre/);
  assert.match(prompt, /ARQ/);
});

test('escopo: manifesto em pasta de testes (sem (teste)), saída/junit fora do teto e busca escopada por shell', (t) => {
  const longo = `${Array.from({ length: 550 }, (_, i) => `linha ${i + 1}`).join('\n')}\n`;
  const taskManif = TASK
    .replace('src/cfop.mjs (novo) · tests/cfop.test.mjs (novo, teste)', 'src/cfop.mjs (novo) · apps/emissor/testes/suite.lpi · apps/emissor/testes/so-testador.lpi (teste) · apps/emissor/testes/TesteCteMontar.pas');
  const p = usar(t, {
    arquivos: {
      'docs/planos/cfop.md': taskManif,
      'apps/emissor/testes/suite.lpi': '<CONFIG/>\n',
      'apps/emissor/testes/so-testador.lpi': '<CONFIG/>\n',
      'apps/emissor/testes/outro.lpi': '<CONFIG/>\n',
      'apps/emissor/testes/TesteCteMontar.pas': 'unit TesteCteMontar;\n// AcentosEECComercial\n',
      'dist/emissor/junit.xml': '<testsuite tests="10"/>\n',
      'dist/emissor/junit-grande.xml': longo,
      'packages/contratos/emissor.yaml': 'openapi: 3.0.0\n',
    },
  });
  const saidaExt = path.join(path.dirname(p.raiz), `saida-step-${Date.now()}.txt`);
  fs.writeFileSync(saidaExt, longo);
  t.after(() => fs.rmSync(saidaExt, { force: true }));

  const task = acharTask(p.cfg, 'T-012');
  const d = (agente, acao, caminho, extra) => decidir({ cfg: p.cfg, agente, task, acao, caminho, ...extra });

  // 1) Manifesto em testes/ listado em ARQ sem (teste): testador E programador podem editar.
  assert.equal(d('programador-emissor', 'editar', 'apps/emissor/testes/suite.lpi'), null);
  assert.equal(d('testador', 'editar', 'apps/emissor/testes/suite.lpi'), null);
  // Marcado explicitamente com (teste): só testador edita.
  assert.match(d('programador-emissor', 'editar', 'apps/emissor/testes/so-testador.lpi'), /programador não altera teste/);
  assert.equal(d('testador', 'editar', 'apps/emissor/testes/so-testador.lpi'), null);
  // Manifesto fora de ARQ e código de teste real continuam bloqueados ao programador.
  assert.match(d('programador-emissor', 'editar', 'apps/emissor/testes/outro.lpi'), /fora de ARQ/);
  assert.match(d('programador-emissor', 'editar', 'apps/emissor/testes/TesteCteMontar.pas'), /programador não altera teste/);

  // 2) Saída truncada de comando e junit.xml não são bloqueados nem por limite de linhas nem pelo teto de leitura de código.
  const ctxSaida = { cfg: p.cfg, agente: 'programador-emissor', task, acao: 'ler', caminho: saidaExt, saida: saidaExt, faixa: { ini: 201, qtd: 200 }, linhasLidas: 99999 };
  assert.equal(decidir(ctxSaida), null);
  assert.equal(ctxSaida.linhas, undefined);
  assert.equal(decidir({ cfg: p.cfg, ia: 'antigravity', agente: 'programador-emissor', task, acao: 'ler', caminho: saidaExt, saida: saidaExt }), null);
  const ctxJunit = { cfg: p.cfg, agente: 'programador-emissor', task, acao: 'ler', caminho: 'dist/emissor/junit.xml', linhasLidas: 99999 };
  assert.equal(decidir(ctxJunit), null);
  assert.equal(ctxJunit.linhas, undefined);
  // Código comum continua respeitando o teto normalmente.
  assert.match(d('programador-emissor', 'ler', 'src/cte.mjs', { linhasLidas: 99999 }), /teto de/);
  // Segredo continua bloqueado mesmo se passado como saída.
  assert.match(d('programador-emissor', 'ler', '.env', { saida: path.join(p.raiz, '.env') }), /segredo/);

  // 3) Busca somente-leitura por shell (Select-String / rg / grep) liberada no projeto; segredo, fora da raiz e injeção continuam bloqueados.
  assert.equal(d('testador', 'shell', null, { comando: 'Select-String -Path "apps\\emissor\\testes\\TesteCteMontar.pas" -Pattern "AcentosEECComercial"' }), null);
  assert.equal(d('programador-emissor', 'shell', null, { comando: 'rg -n "validar|emitir" src/cte.mjs' }), null);
  assert.equal(d('programador-emissor', 'shell', null, { comando: 'grep -ni "cte" src/cte.mjs' }), null);
  assert.equal(d('programador-emissor', 'shell', null, { comando: 'Select-String -Path "packages\\contratos\\emissor.yaml" -Pattern "openapi"' }), null);
  for (const c of [
    'Select-String -Path "apps\\emissor\\testes\\TesteCteMontar.pas,.env" -Pattern "x"',
    'Select-String -Path ".env" -Pattern "KEY"',
    'Select-String -Path "../fora.txt" -Pattern "x"',
    'Select-String -Path "src/cte.mjs" -Pattern "$(whoami)"',
    'grep -f .env "foo" src/cte.mjs',
    'grep -n "foo" src/cte.mjs; rm -rf .',
  ]) assert.ok(d('programador-emissor', 'shell', null, { comando: c }), c);
});

test('escopo e despacho: Set-Location no PowerShell, configs de lint somente leitura, verificador sem TASK e dica comandosExtras por perfil', (t) => {
  const taskExtra = TASK.replace('`npm test` verde', '`npm test` e `node scripts/repetir.mjs` verdes');
  const p = usar(t, {
    arquivos: {
      'docs/planos/cfop.md': `${taskExtra}\n\n${TASK.replace('T-012', 'T-013').replaceAll('cfop.', 'uf.')}`,
      'eslint.config.mjs': 'export default [];\n',
      'apps/web/biome.json': '{}\n',
      '.editorconfig': 'root = true\n',
    },
  });
  const task = acharTask(p.cfg, 'T-012');
  const d = (agente, acao, caminho, extra) => decidir({ cfg: p.cfg, agente, task, acao, caminho, ...extra });

  // 1) Set-Location / chdir / CD apontando para a raiz (ou worktree) funciona; outro diretório, worktree errado ou injeção bloqueiam.
  for (const c of [
    `Set-Location "${p.raiz}"; npm test`,
    `Set-Location -LiteralPath '${p.raiz}'; npm test`,
    `set-location -Path "${p.raiz}" && npm test`,
    `CD /d "${p.raiz}"; npm test`,
    `chdir "${p.raiz}" && npm test`,
  ]) assert.equal(d('testador', 'shell', null, { comando: c }), null, c);

  const outraPasta = path.dirname(p.raiz);
  for (const c of [
    `Set-Location "${outraPasta}"; npm test`,
    `Set-Location "${p.raiz}"; npm test; rm -rf .`,
    `Set-Location "$(whoami)"; npm test`,
  ]) assert.ok(d('testador', 'shell', null, { comando: c }), c);

  // Isolamento de worktree: Set-Location para o checkout principal é bloqueado quando há worktree ativa.
  const wt = path.join(p.raiz, '.worktrees', 'T-012');
  assert.equal(d('testador', 'shell', null, { worktree: wt, comando: `Set-Location "${wt}"; npm test` }), null);
  assert.ok(d('testador', 'shell', null, { worktree: wt, comando: `Set-Location "${p.raiz}"; npm test` }));

  // 2) Configs de lint/formatador são somente leitura; escrita fora de ARQ continua bloqueada.
  for (const f of ['eslint.config.mjs', 'apps/web/biome.json', '.editorconfig']) {
    assert.equal(d('programador', 'ler', f), null, f);
    assert.equal(d('testador', 'ler', f), null, f);
    assert.match(d('programador', 'editar', f), /fora de ARQ/, f);
  }
  assert.match(d('programador', 'ler', '.env'), /segredo/);

  // 3) verificador na nuvem é bloqueado (roda via kit verificar); no local, citando uma única task aberta sem TASK: é recusado.
  assert.match(pedir(p, 'verificador', 'Verifique a T-012 e rode node scripts/repetir.mjs').negar, /kit verificar/);
  assert.match(preparar({ cfg: p.cfg, agente: 'verificador', prompt: 'Verifique a T-012 e rode node scripts/repetir.mjs', ia: 'ollama', cli: 'kit' }).negar, /TASK: T-012/);
  assert.ok(preparar({ cfg: p.cfg, agente: 'verificador', prompt: 'Verifique o lote T-012 e T-013', ia: 'ollama', cli: 'kit' }).prompt);
  assert.ok(preparar({ cfg: p.cfg, agente: 'verificador', prompt: 'Rode suíte e lint', ia: 'ollama', cli: 'kit' }).prompt);
  assert.equal(d('verificador', 'shell', null, { comando: 'node scripts/repetir.mjs', cli: 'kit' }), null);

  // 4) Dica de comandosExtras para revisor/verificador indica a chave do perfil (não lista simples).
  assert.match(d('verificador', 'shell', null, { comando: 'node outro.mjs', cli: 'kit' }), /comandosExtras\.verificador/);
  assert.match(d('revisor', 'shell', null, { comando: 'wsl docker run --rm x', cli: 'kit' }), /comandosExtras\.revisor/);
  assert.match(d('programador', 'shell', null, { comando: 'node outro.mjs', cli: 'kit' }), /comandosExtras \(lista ou por agente\)/);
});

// ---------- /kit-melhorias de 2026-12-25 ----------

test('eventos: leitura do fim de arquivo grande só com o início passa; inteiro ou quase inteiro continua barrado', (t) => {
  const p = usar(t, { arquivos: { 'docs/grande.md': Array.from({ length: 500 }, (_, i) => `${i + 1} ${'x'.repeat(130)}`).join('\n') } });
  const ler = (faixa) => antes({ cfg: p.cfg, ia: 'claude', acao: 'ler', caminho: path.join(p.raiz, 'docs/grande.md'), faixa });
  assert.equal(ler({ ini: 285 }), null);
  assert.equal(ler({ ini: 9999 }), null);
  for (const f of [undefined, { ini: 1 }, { ini: 2 }]) assert.match(ler(f), /Não leia inteiro/);
});

test('pacote: avisa arquivo grande com as faixas, busca por arquivo e wsl fora do Git Bash; bloqueio ensina a encurtar a saída', (t) => {
  const wsl = 'wsl docker run --rm --entrypoint grep img:testes';
  const p = usar(t, { config: { comandosExtras: [wsl] } });
  const task = acharTask(p.cfg, 'T-012');
  const s = montar({ cfg: p.cfg, ia: 'claude', agente: 'programador', task });
  assert.match(s, /SÓ COM FAIXA[^:]*: src\/grande\.mjs \(900 linhas\): 400-480\n/);
  assert.match(s, /Busca: livre nos arquivos do projeto/);
  assert.match(s, /wsl com caminho Linux.*PowerShell/);
  assert.doesNotMatch(montar({ cfg: p.cfg, ia: 'antigravity', agente: 'programador', task }), /Git Bash/);
  const semWsl = montar({ cfg: { ...p.cfg, comandosExtras: [] }, ia: 'claude', agente: 'programador', task });
  assert.doesNotMatch(semWsl, /Git Bash/);
  assert.doesNotMatch(montar({ cfg: p.cfg, ia: 'claude', agente: 'revisor', task }), /Busca: livre/);

  // O sufixo aceito vem no pacote, antes do primeiro bloqueio; quem não roda comando não recebe.
  for (const agente of ['testador', 'programador', 'verificador']) {
    assert.match(montar({ cfg: p.cfg, ia: 'claude', cli: 'kit', agente, task }), /# COMANDOS PERMITIDOS[\s\S]*2>&1 \| tail -60[^\n]*Select-Object -Last 60[^\n]*grep/, agente);
  }
  assert.doesNotMatch(montar({ cfg: p.cfg, ia: 'claude', agente: 'revisor', task }), /tail -60/);

  // O que a mensagem ensina é aceito; filtro com grep e encadeamento continuam barrados, e a mensagem diz a forma certa.
  const d = (comando) => decidir({ cfg: p.cfg, agente: 'programador', task, acao: 'shell', comando });
  for (const c of ['npm test 2>&1 | tail -60', 'npm test | Select-Object -Last 60', `${wsl} -n "a" /opt/acbr`]) assert.equal(d(c), null, c);
  assert.match(d('npm test 2>&1 | grep -n "x" | head -60; echo "fim"'), /tail -60/);
});

test('lista: faixa sozinha repete o arquivo anterior, e só ele', (t) => {
  const f = (s) => lerLista(s).map((x) => `${x.caminho}:${x.faixa?.join('-') || ''}`);
  assert.deepEqual(f('docs/a.sql:1-52 · :118-252 · `:440-482` · src/b.ts'), ['docs/a.sql:1-52', 'docs/a.sql:118-252', 'docs/a.sql:440-482', 'src/b.ts:']);
  assert.deepEqual(f(':10-20 · src/b.ts:1-5 · https://x.com/a · :30-40 · node:fs · :50'), ['src/b.ts:1-5']);

  const p = usar(t);
  const ler = (ini, qtd) => decidir({ cfg: p.cfg, agente: 'planejador', acao: 'ler', caminho: 'src/grande.mjs', faixa: { ini, qtd }, liberados: lerLista('src/grande.mjs:1-52 · :400-480') });
  assert.equal(ler(1, 52), null);
  assert.equal(ler(400, 81), null);
  assert.match(ler(600, 50), /leia só 1-52 ou 400-480/);
});

test('mensagens: faixa grande demais diz por onde começar; suíte não se repete; termo com cara de segredo segue barrado', (t) => {
  const p = usar(t, { config: { limites: { linhasPorLeitura: 300 } } });
  const ler = (faixa) => decidir({ cfg: p.cfg, agente: 'revisor', acao: 'ler', caminho: 'src/grande.mjs', faixa, liberados: lerLista('src/grande.mjs') });
  assert.match(ler({ ini: 290, qtd: 390 }), /até 300 \(pediu 390; comece por 290-589\)/);
  assert.equal(ler({ ini: 290, qtd: 300 }), null);
  assert.doesNotMatch(ler(undefined), /pediu/);

  const task = acharTask(p.cfg, 'T-012');
  assert.match(montar({ cfg: p.cfg, ia: 'claude', agente: 'verificador', task, cli: 'kit' }), /"suíte" já roda npm test: não rode à parte/);
  assert.doesNotMatch(montar({ cfg: p.cfg, ia: 'claude', agente: 'programador', task, cli: 'kit' }), /não rode à parte/);

  const cfg = { ...p.cfg, segredos: { claude: true } };
  const shell = (comando) => antes({ cfg, ia: 'claude', acao: 'shell', comando });
  assert.match(shell("grep -nEi '\\.pfx|senha' src/emitir.mjs"), /arquivo de segredo.*Procure sem o ponto: "pfx"/);
  assert.equal(shell("grep -nEi 'pfx|senha' src/emitir.mjs"), null);
  for (const c of ['cat certificado/loja.pfx', 'cat .env']) {
    assert.match(shell(c), /arquivo de segredo/, c);
    assert.doesNotMatch(shell(c), /Procure sem o ponto/, c);
  }
});

test('tasks: ID com letra e subpasta de tasks são reconhecidos, e o próximo ID não se confunde', (t) => {
  const p = usar(t, { arquivos: { 'docs/tasks/S-2/banco.md': '### T-013b: Encaixada\n- [ ] Concluída\n- DEP: T-012\n' } });
  assert.equal(acharTask(p.cfg, 'T-013b').titulo, 'Encaixada');
  assert.equal(proximoId(p.cfg), 'T-014');
});

test('busca: planejador busca em pasta liberada por curinga em LER; escrita continua dependendo de ARQ', (t) => {
  const p = usar(t);
  const task = acharTask(p.cfg, 'T-012');
  const buscar = (caminho, ler, agente = 'planejador') => decidir({ cfg: p.cfg, agente, task, acao: 'buscar', caminho, liberados: lerLista(ler) });
  for (const ler of ['apps/api/src/**', 'apps/api/src/**/*']) {
    assert.equal(buscar('apps/api/src', ler), null, ler);
    assert.equal(buscar('apps/api/src/banco', ler), null, ler);
    for (const fora of ['apps/api', 'apps', '.', 'apps/api/src2', 'src']) assert.notEqual(buscar(fora, ler), null, `${ler} → ${fora}`);
  }
  // Curinga que não cobre a pasta toda, ou arquivo solto dela, não libera a pasta ao planejador.
  for (const ler of ['apps/api/src/*.ts', 'apps/api/src/**/*.ts', 'apps/api/src/*', 'apps/api/src/app.ts']) assert.notEqual(buscar('apps/api/src', ler), null, ler);
  // Só busca e leitura: escrever continua dependendo de ARQ.
  assert.match(decidir({ cfg: p.cfg, agente: 'programador', task, acao: 'editar', caminho: 'apps/api/src/app.ts', liberados: lerLista('apps/api/src/**') }), /fora de ARQ/);
});

test('busca: pacote e texto do testador e do programador orientam busca livre e escrita restrita a ARQ', (t) => {
  const p = usar(t);
  const task = acharTask(p.cfg, 'T-012');
  for (const agente of ['testador', 'programador']) {
    assert.match(montar({ cfg: p.cfg, ia: 'claude', agente, task }), /escrita continua restrita a ARQ/);
    assert.match(fs.readFileSync(`textos/agentes/${agente}.md`, 'utf8'), /^BUSCA:.*Escrita continua restrita/m);
  }
});

test('rodar: limite de uso da IA e AMBIENTE param a fila sem pendência; resposta que só cita o limite não', (t) => {
  const roda = (saida, status = 1) => {
    const p = usar(t);
    let n = 0;
    const r = rodarFila(p.cfg, { ia: 'claude', executarSessao: () => { n++; return { status, saida }; } });
    return { r, n, pendencias: lerPendencias(p.raiz) };
  };
  for (const s of ["You've hit your 5-hour limit · resets 3:30pm (America/Sao_Paulo)", 'You’ve hit your weekly limit · resets Mon 9am', 'Claude AI usage limit reached|1798312181']) {
    for (const status of [0, 1]) {
      const x = roda(s, status);
      assert.equal(x.n, 1, s);
      assert.match(x.r.interrompidoPorErro, /^Limite de uso da IA atingido: /, s);
      assert.ok(x.r.texto.includes(s), s);
      assert.deepEqual(x.pendencias, [], s);
    }
  }
  const amb = roda('Parei antes de começar.\nAMBIENTE: Ollama não responde', 0);
  assert.equal(amb.r.interrompidoPorErro, 'Ambiente: Ollama não responde');
  assert.deepEqual(amb.pendencias, []);

  const cita = roda('Tratei a mensagem "You\'ve hit your 5-hour limit" no código.\nVEREDITO: REPROVADO - AMBIENTE', 0);
  assert.equal(cita.r.interrompidoPorErro, '');
  assert.equal(cita.pendencias.length, 1);
});

test('rodar: alvo que não casa com nada avisa em vez de encerrar como pronto', (t) => {
  const p = usar(t);
  let n = 0;
  const roda = (alvo, extra) => rodarFila(p.cfg, { ia: 'claude', alvo, executarSessao: () => { n++; return { status: 0, saida: 'ok' }; }, ...extra });
  for (const extra of [{}, { simular: true }]) assert.throws(() => roda('execute tudo e me avise', extra), /não casa com nenhuma task.*nada foi executado.*T-012/);
  assert.equal(n, 0);
  for (const alvo of ['T-012', 'cfop', 'Sprint 1', '']) assert.match(roda(alvo, { simular: true }).texto, /próximo lote = T-012/, alvo);
  // Alvo que existe e já terminou não é erro de digitação.
  const f = path.join(p.raiz, 'docs/planos/cfop.md');
  fs.writeFileSync(f, marcarFeitas(fs.readFileSync(f, 'utf8'), ['T-012']).md);
  assert.match(roda('T-012', { simular: true }).texto, /nenhuma task pronta/);
});

test('rodar: confere o Ollama antes de cada lote e para sem pendência quando ele não liga', (t) => {
  const mk = (id, arq) => `### ${id}: Task ${id}\n- [ ] Concluída\n- TIPO: api · DEP: nenhuma\n- ARQ: ${arq}\n`;
  const p = usar(t, {
    config: { limites: { paralelo: 1 }, local: { ativo: true } },
    arquivos: { 'docs/planos/cfop.md': null, 'docs/planos/fila.md': mk('T-001', 'src/a.mjs') + mk('T-002', 'src/b.mjs') },
  });
  let conferiu = 0;
  let sessoes = 0;
  const r = rodarFila(p.cfg, {
    ia: 'claude',
    prepararLocal: () => (++conferiu === 1 ? '' : 'Ollama não responde'),
    executarSessao: () => {
      sessoes++;
      const f = path.join(p.raiz, 'docs/planos/fila.md');
      fs.writeFileSync(f, marcarFeitas(fs.readFileSync(f, 'utf8'), ['T-001']).md);
      return { status: 0, saida: 'ok' };
    },
  });
  assert.deepEqual([conferiu, sessoes], [2, 1]);
  assert.equal(r.interrompidoPorErro, 'Ollama não responde');
  assert.deepEqual(r.concluidas.map((x) => x.id), ['T-001']);
  assert.deepEqual(lerPendencias(p.raiz), []);

  let args;
  const executar = (status) => (bin, a) => { args = a; return { status, stdout: status ? 'não ligou\n' : 'ok', stderr: '' }; };
  assert.equal(ligarLocal(p.cfg, { executar: executar(0) }), '');
  assert.deepEqual(args.slice(1), ['local', 'ligar']);
  assert.equal(ligarLocal(p.cfg, { executar: executar(1) }), 'não ligou');
  assert.equal(ligarLocal({ ...p.cfg, local: { ativo: false } }, { executar: () => { throw new Error('não deveria chamar'); } }), '');
});

test('leitura: arquivo grande acima de 800 linhas continua exigindo faixa, e teto de linhas segue valendo', (t) => {
  const longo = Array.from({ length: 850 }, (_, i) => `// ${i + 1}`).join('\n');
  const p = usar(t, { arquivos: { 'tests/pronto.test.mjs': longo } });
  const task = acharTask(p.cfg, 'T-012');
  const d = (caminho, faixa, extra) => decidir({ cfg: p.cfg, agente: 'testador', task, acao: 'ler', caminho, faixa, liberados: lerLista(`${caminho}:1-120`), ...extra });
  assert.equal(d('tests/pronto.test.mjs', { ini: 495, qtd: 20 }), null);
  assert.match(d('tests/pronto.test.mjs', undefined), /850 linhas\. Leia por faixa de até 800/);
  assert.match(d('tests/pronto.test.mjs', { ini: 495, qtd: 20 }, { linhasLidas: 99999 }), /teto de/);
  assert.equal(decidir({ cfg: p.cfg, agente: 'testador', task, acao: 'ler', caminho: 'src/grande.mjs', faixa: { ini: 600, qtd: 20 } }), null);
});

test('processos: nenhum abre janela de console no Windows', () => {
  // Kit chamado por aplicativo não tem console: cada git ou npm sem windowsHide abre uma janela na cara do usuário.
  const base = path.join(import.meta.dirname, '..');
  const arquivos = ['cli.mjs', ...['nucleo', 'adaptadores', 'testes'].flatMap((d) => fs.readdirSync(path.join(base, d), { recursive: true }).map((f) => path.join(d, String(f))))].filter((f) => /\.(mjs|ts)$/.test(f));
  const abertas = [];
  let vistas = 0;
  for (const f of arquivos) {
    const texto = fs.readFileSync(path.join(base, f), 'utf8');
    for (const m of texto.matchAll(/(?<![\w.'"])(?:spawn|spawnSync|execFile|execFileSync|execSync|fork)\(/g)) {
      let fim = m.index + m[0].length;
      for (let abertos = 1; abertos && fim < texto.length; fim++) {
        if (texto[fim] === '(') abertos++;
        else if (texto[fim] === ')') abertos--;
        else if (/['"`]/.test(texto[fim])) { const q = texto[fim++]; while (fim < texto.length && texto[fim] !== q) fim += texto[fim] === '\\' ? 2 : 1; }
      }
      vistas++;
      if (!texto.slice(m.index, fim).includes('windowsHide: true')) abertas.push(`${f}:${texto.slice(0, m.index).split('\n').length}`);
    }
  }
  assert.ok(vistas > 20, `só achei ${vistas} chamadas`);
  assert.deepEqual(abertas, []);
});

test('rodar: a sessão da IA abre sem janela', () => {
  for (const ia of ['antigravity', 'claude', 'opencode']) {
    let op;
    executarSessaoCli({ ia, prompt: 'x', cwd: '.', executar: (bin, args, o) => { op = o; return { status: 0, stdout: '' }; } });
    assert.equal(op.windowsHide, true, ia);
  }
});

test('rodar: modelo#esforço, --esforco e papel orquestrar da config passam --model e --effort às CLIs', (t) => {
  const chamadas = [];
  const cap = (bin, args) => { chamadas.push([bin, args]); return { status: 0, stdout: '' }; };

  executarSessaoCli({ ia: 'claude', prompt: 'x', cwd: '.', modelo: 'sonnet#low', executar: cap });
  executarSessaoCli({ ia: 'claude', prompt: 'x', cwd: '.', esforco: 'medium', executar: cap });
  executarSessaoCli({ ia: 'antigravity', prompt: 'x', cwd: '.', modelo: 'gemini-helium-low#low', executar: cap });
  executarSessaoCli({ ia: 'antigravity', prompt: 'x', cwd: '.', esforco: 'low', executar: cap });
  executarSessaoCli({ ia: 'opencode', prompt: 'x', cwd: '.', modelo: 'prov/m', esforco: 'low', executar: cap });

  assert.deepEqual(chamadas[0], ['claude', ['-p', '--permission-mode', 'auto', '--model', 'sonnet', '--effort', 'low']]);
  assert.deepEqual(chamadas[1], ['claude', ['-p', '--permission-mode', 'auto', '--effort', 'medium']]);
  assert.deepEqual(chamadas[2], ['agy', ['-p', 'x', '--mode', 'auto', '--dangerously-skip-permissions', '--model', 'gemini-helium-low', '--effort', 'low']]);
  assert.deepEqual(chamadas[3], ['agy', ['-p', 'x', '--mode', 'auto', '--dangerously-skip-permissions', '--effort', 'low']]);
  assert.equal(chamadas[4][0], 'opencode');
  assert.ok(chamadas[4][1].includes('prov/m#low'));

  // rodarFila usa ias.<ia>.orquestrar quando --modelo não é informado, e promptDoLote bloqueia replanejamento.
  const p = usar(t, { config: { ias: { claude: { orquestrar: 'sonnet#low' } } } });
  let recebido;
  rodarFila(p.cfg, {
    ia: 'claude',
    esforco: 'low',
    limite: 1,
    executarSessao: (o) => { recebido = o; return { status: 0, saida: 'ok' }; },
  });
  assert.equal(recebido.modelo, 'sonnet#low');
  assert.equal(recebido.esforco, 'low');
  assert.match(recebido.prompt, /NÃO replaneje tasks já válidas/);
});

test('paralelo: arquivo de ARQ escondido pelo .gitignore barra a integração em vez de sumir com a worktree', (t) => {
  const p = usar(t, { git: true, arquivos: {
    '.gitignore': '.env\ncertificado/\ndist/\n',
    'docs/planos/cert.md': '### T-020: Certificado\n- [ ] Concluída\n- TIPO: api · DEP: nenhuma\n- ARQ: src/certificado/a1.mjs (novo) · src/api/**\n- PRONTO: `npm test`\n',
  } });
  const g = (dir, ...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  g(p.raiz, 'config', 'user.name', 't'); g(p.raiz, 'config', 'user.email', 't@t');
  g(p.raiz, 'add', '.gitignore', 'docs/planos/cert.md'); g(p.raiz, 'commit', '-qm', 'ig');
  const wt = criar(p.cfg, 'T-020');
  t.after(() => fs.rmSync(wt, { recursive: true, force: true, maxRetries: 3 }));
  for (const f of ['src/certificado/a1.mjs', 'src/api/rota.mjs', 'src/api/dist/rota.js']) {
    fs.mkdirSync(path.dirname(path.join(wt, f)), { recursive: true });
    fs.writeFileSync(path.join(wt, f), 'export const a = 1;\n');
  }
  assert.match(ver(p.cfg, 'T-020'), /^AVISO: ignorado pelo \.gitignore.*: src\/certificado\/a1\.mjs\n/);
  assert.throws(() => integrar(p.cfg, 'T-020', { forcar: 'ok' }), /ignorado pelo \.gitignore: src\/certificado\/a1\.mjs\. .*add -f/);
  assert.ok(fs.existsSync(path.join(wt, 'src/certificado/a1.mjs')));
  g(wt, 'add', '-f', '--', 'src/certificado/a1.mjs');
  assert.match(ver(p.cfg, 'T-020'), /^src\/[\s\S]*certificado\/a1\.mjs/);
  assert.match(integrar(p.cfg, 'T-020', { forcar: 'ok' }), /integrada em/);
  for (const f of ['src/certificado/a1.mjs', 'src/api/rota.mjs']) assert.ok(fs.existsSync(path.join(p.raiz, f)), f);
});
