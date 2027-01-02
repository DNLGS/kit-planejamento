// Atritos do próprio kit que a caixa de melhorias trouxe: a trava fica, e a mensagem ou o pacote evita a rodada perdida.
import { projeto, TASK } from './apoio.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { arquivar } from '../nucleo/arquivo.mjs';
import { compilar } from '../nucleo/build.mjs';
import { lerConfig } from '../nucleo/config.mjs';
import { decidir } from '../nucleo/escopo.mjs';
import { lerEstado } from '../nucleo/estado.mjs';
import { antes } from '../nucleo/eventos.mjs';
import { executarLocal, montarPedidoLocal } from '../nucleo/local.mjs';
import { montar } from '../nucleo/pacote.mjs';
import { comandoTocaSegredo } from '../nucleo/seguranca.mjs';
import { acharTask } from '../nucleo/tarefas.mjs';

const usar = (t, op) => { const p = projeto(op); t.after(p.fim); return p; };
const linhas = (n) => Array.from({ length: n }, (_, i) => `linha ${i + 1}`).join('\n');

test('worktree: caminho do checkout principal continua barrado, e a mensagem diz o mesmo caminho na worktree', (t) => {
  const p = usar(t, { arquivos: {
    'node_modules/x/dist/i.js': '1', '.worktrees/T-012/node_modules/x/dist/i.js': '1', 'node_modules/y/i.js': '1', '.worktrees/T-012/.env': 'A=1',
  } });
  const worktree = path.join(p.raiz, '.worktrees/T-012');
  const d = (caminho, acao = 'buscar') => decidir({ cfg: p.cfg, agente: 'revisor', task: acharTask(p.cfg, 'T-012'), worktree, acao, caminho });
  const motivo = d(path.join(p.raiz, 'node_modules/x/dist'));
  const copia = path.join(worktree, 'node_modules/x/dist');
  assert.ok(motivo.endsWith(`Use o mesmo caminho dentro dela: ${copia}`), motivo);
  assert.equal(d(copia), null);
  assert.match(d(copia.concat('/i.js'), 'ler'), /dependência instalada/);
  // Sem cópia na worktree não há o que sugerir. Segredo não ganha dica.
  assert.match(d(path.join(p.raiz, 'node_modules/y')), /Use caminho absoluto dentro dela\. Não contorne.*FALTA/);
  assert.equal(d(path.join(p.raiz, '.env'), 'ler'), '.env: arquivo de segredo');
});

test('escopo: faixa de docs em LER não impede o planejador de ler o resto do documento', (t) => {
  const p = usar(t, { config: { limites: { linhasPorLeitura: 300 } }, arquivos: { 'docs/tasks/nfe.md': linhas(350), 'docs/arquivo/velho.md': linhas(350) } });
  const liberados = [{ caminho: 'docs/tasks/nfe.md', faixa: [1, 101] }, { caminho: 'src/grande.mjs', faixa: [1, 100] }, { caminho: 'docs/arquivo/velho.md', faixa: [1, 50] }];
  const d = (caminho, ini, qtd, extra) => decidir({ cfg: p.cfg, agente: 'planejador', acao: 'ler', caminho, faixa: { ini, qtd }, liberados, ...extra });
  assert.equal(d('docs/tasks/nfe.md', 200, 100), null);
  // Limite por leitura, teto, código e arquivo morto seguem com a faixa pedida.
  assert.match(d('docs/tasks/nfe.md', 1, 350), /Leia por faixa de até 300/);
  assert.match(d('docs/tasks/nfe.md', 200, 100, { linhasLidas: 99999 }), /teto de/);
  assert.match(d('src/grande.mjs', 400, 50), /leia só 1-100/);
  assert.match(d('docs/arquivo/velho.md', 200, 50), /leia só 1-50/);
});

test('pacote: avisa o planejador do documento perto do limite e diz qual pasta vale para os comandos', (t) => {
  const p = usar(t, { arquivos: { 'docs/SPEC.md': linhas(400), 'docs/PLAN.md': linhas(100), 'docs/arquivo/velho.md': linhas(400), '.worktrees/T-023/a.txt': '1' } });
  const pacote = (agente, extra) => montar({ cfg: p.cfg, ia: 'claude', agente, cli: 'kit', ...extra });
  const texto = pacote('planejador');
  assert.match(texto, /PERTO DO LIMITE de 400 linhas: docs\/SPEC\.md \(400\)\. .*divida/);
  assert.match(texto, /só permite mexer no próprio arquivo.*FALTA/);
  assert.doesNotMatch(texto, /PLAN\.md \(|velho\.md/);
  assert.match(pacote('verificador', { task: acharTask(p.cfg, 'T-012') }), /Rode na raiz: cd ".*" && <comando> \(vale esta pasta, mesmo que o ambiente mostre uma worktree/);
  fs.writeFileSync(path.join(p.raiz, 'docs/SPEC.md'), linhas(100));
  assert.doesNotMatch(pacote('planejador'), /PERTO DO LIMITE/);
});

test('arquivar: visão geral ao lado da pasta vai junto, e o aviso lista quem ainda cita o caminho antigo', (t) => {
  const feita = TASK.replace('[ ]', '[x]');
  const p = usar(t, { git: true, arquivos: {
    'docs/planos/cfop.md': null,
    'docs/tasks/S-2/api.md': feita, 'docs/tasks/S-2.md': '# S-2\nordem: api\n',
    'docs/tasks/S-3/api.md': feita.replace('T-012', 'T-013'), 'docs/tasks/S-3.md': TASK.replace('T-012', 'T-014'),
    'docs/PLAN.md': '# Plano\n- S-2: tasks/S-2/api.md\n- S-2b: tasks/S-2b.md\n- S-20: tasks/S-20/\n',
  } });
  const avisos = [];
  const destino = arquivar(p.cfg, 'S-2', (x) => avisos.push(x));
  const tem = (f) => fs.existsSync(path.join(p.raiz, f));
  assert.ok(tem(`${destino}/api.md`) && tem(`${destino}.md`));
  assert.ok(!tem('docs/tasks/S-2') && !tem('docs/tasks/S-2.md'));
  assert.deepEqual(avisos, [`foi junto: docs/tasks/S-2.md → ${destino}.md`, 'ainda citam o caminho antigo, corrija: docs/PLAN.md:2']);
  // O .md ao lado com task própria é outro plano: fica, com a pendência dele.
  arquivar(p.cfg, 'S-3');
  assert.ok(tem('docs/tasks/S-3.md') && !tem('docs/tasks/S-3'));
});

test('segredo: propriedade em código continua barrada, e a mensagem diz como escrever', (t) => {
  const p = usar(t);
  const shell = (comando) => antes({ cfg: { ...p.cfg, segredos: { claude: true } }, ia: 'claude', acao: 'shell', comando, jaRegistrados: new Set() });
  assert.match(shell('node -e "gerar()[0]?.key"'), /arquivo de segredo.*Escreva \["key"\] no lugar de \.key/);
  assert.match(shell('gci env: | Where-Object{$_.Key -eq 1}'), /arquivo de segredo.*Escreva \["Key"\]/);
  assert.equal(comandoTocaSegredo('node -e "gerar()[0]?.["key"]"'), false);
  // Arquivo de verdade não ganha a dica.
  for (const c of ['cat certs/servidor.key', 'cat k.pem', 'cat .env']) {
    assert.match(shell(c), /arquivo de segredo/, c);
    assert.doesNotMatch(shell(c), /propriedade/, c);
  }
});

test('revisor em worktree: aceita git -C <worktree> grep, barra fora dela e pacote do Antigravity usa PowerShell', (t) => {
  const p = usar(t, { arquivos: { '.worktrees/T-012/src/cfop.mjs': 'export const a = 1;\n' } });
  const worktree = path.join(p.raiz, '.worktrees/T-012');
  const task = acharTask(p.cfg, 'T-012');
  const d = (comando) => decidir({ cfg: p.cfg, ia: 'antigravity', agente: 'revisor', task, worktree, acao: 'shell', comando });

  assert.equal(d(`git -C "${worktree}" grep -n "abrirA1"`), null);
  assert.equal(d(`git -C "${path.join(worktree, 'src')}" grep -n "abrirA1"`), null);
  // Fora da worktree (checkout principal ou outra pasta) continua bloqueado.
  assert.ok(d(`git -C "${p.raiz}" grep -n "abrirA1"`));
  assert.ok(d(`git -C "${worktree}/.." grep -n "abrirA1"`));
  assert.ok(d(`git -C "${worktree}" grep -n "abrirA1"; rm -rf .`));

  const pacAgy = montar({ cfg: p.cfg, ia: 'antigravity', agente: 'revisor', task, worktree, cli: 'kit' });
  assert.match(pacAgy, /Set-Location ".*T-012"; <comando>/);
  assert.match(pacAgy, /busca: git -C ".*T-012" grep -n "<termo>"/);
  assert.doesNotMatch(pacAgy, /cd ".*T-012" &&/);
});

test('construtor local: roda compilar direto sem chamar o Ollama e grava build e veredito', async (t) => {
  const p = usar(t, { config: { local: { ativo: true, modelo: 'qwen2.5-coder:14b' }, comandos: { build: 'node -e "console.log(\'  App -> dist/App.dll\')"' } } });
  const cfg = lerConfig(p.raiz);
  let chamouModelo = 0;
  const r = await executarLocal({
    cfg,
    agente: 'construtor',
    pedido: montarPedidoLocal({ task: 'T-012', instrucao: 'Compile o projeto' }),
    fetchFn: async () => { chamouModelo++; throw new Error('não deveria chamar o Ollama'); },
  });
  assert.equal(chamouModelo, 0);
  assert.equal(r.passos, 0);
  assert.match(r.resposta, /BUILD: PASSOU/);
  assert.match(r.resposta, /GERADO: dist\/App\.dll/);
  assert.match(r.resposta, /VEREDITO: APROVADO/);
  const estado = lerEstado(cfg.principal);
  assert.equal(estado.build?.status, 'PASSOU');
  assert.equal(estado.vereditos['T-012']?.construtor?.veredito, 'APROVADO');
});

test('build: extrai caminho do artefato gerado da saída de MSBuild/FPC', (t) => {
  const p = usar(t, { config: { comandos: { build: 'node -e "console.log(\'  Api -> C:/proj/bin/Debug/net8.0/Api.dll\')"' } } });
  const r = compilar(lerConfig(p.raiz));
  assert.equal(r.status, 'PASSOU');
  assert.match(r.texto, /Gerado: C:\/proj\/bin\/Debug\/net8\.0\/Api\.dll/);

  const p2 = usar(t, { config: { comandos: { build: 'node -e "console.log(\'Linking dist/emissor.exe\')"' } } });
  const r2 = compilar(lerConfig(p2.raiz));
  assert.equal(r2.status, 'PASSOU');
  assert.match(r2.texto, /Gerado: .*emissor\.exe/);
});

test('antigravity: recusa de arquivo existente e pacote citam edit_file', (t) => {
  const p = usar(t, { arquivos: { 'src/cfop.mjs': 'export const x = 1;\n' } });
  const task = acharTask(p.cfg, 'T-012');
  assert.match(decidir({ cfg: p.cfg, ia: 'antigravity', agente: 'programador', task, acao: 'criar', caminho: 'src/cfop.mjs' }), /altere com edit_file/);
  assert.match(montar({ cfg: p.cfg, ia: 'antigravity', agente: 'programador', task, cli: 'kit' }), /JÁ EXISTE \(só edit_file, write_file é recusado/);
});

test('worktree: busca sem caminho fora da worktree informa o mesmo caminho dentro dela', (t) => {
  const p = usar(t, { arquivos: { '.worktrees/T-012/src/cte.mjs': '1' } });
  const worktree = path.join(p.raiz, '.worktrees/T-012');
  const d = (agente) => decidir({ cfg: p.cfg, agente, task: acharTask(p.cfg, 'T-012'), worktree, acao: 'buscar' });
  // Subagentes de código podem buscar na pasta inteira dentro da worktree, mas fora dela continuam barrados com o caminho certo.
  assert.match(d('testador'), /Use o mesmo caminho dentro dela/);
  assert.match(d('revisor'), /Use o mesmo caminho dentro dela/);
  // Planejador segue restrito a docs/ e LER dentro da worktree.
  assert.match(d('planejador'), /^\.: fora de .*Dentro dela, \.: pasta fora do escopo de busca\. Busque em um arquivo por vez: .*docs\//);
});
