// O que faz o modelo local errar menos: contexto sem corte silencioso, conferência ao gravar, edição pronta, fatos no RETORNO e escrita por partes.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { acharTypeScript, arquivosDoTs, mockOllama, projeto, TASK } from './apoio.mjs';
import { separarTrocas } from '../nucleo/ansi.mjs';
import { assinaturas, checar, consertarImports } from '../nucleo/checar.mjs';
import { ambienteDoOllama, executarLocal, ligarOllama, montarPedidoLocal, promptSistema } from '../nucleo/local.mjs';
import { anexarTestes, arquivoCompacto, arquivosPorPartes, casosDeTeste, encaixar, funcoesPedidas, semOutras } from '../nucleo/partes.mjs';
import { acharTask } from '../nucleo/tarefas.mjs';

const dizer = (content, extra = {}) => ({ message: { role: 'assistant', content }, ...extra });
const chamar = (...cs) => ({ message: { role: 'assistant', content: '', tool_calls: cs.map(([name, args]) => ({ function: { name, arguments: args } })) } });
const criar = (caminho, conteudo) => chamar(['escrever_arquivo', { caminho, conteudo }]);
const erroHttp = (status, texto) => async () => ({ ok: false, status, async text() { return texto; } });
const ESTOURO = '{"error":"request (5745 tokens) exceeds the available context size (4096 tokens), try increasing it"}';
const local = { ativo: true, modelo: 'principal:14b', fallback: 'reserva:8b' };
const comTask = (task, resto = {}) => ({ config: { local }, ...resto, arquivos: { 'docs/planos/cfop.md': `# Plano CFOP\n\n## Sprint 1\n\n${task}`, ...resto.arquivos } });
const rodar = (p, respostas, op = {}) => {
  const m = mockOllama(respostas);
  return executarLocal({ cfg: p.cfg, agente: 'programador', pedido: montarPedidoLocal({ task: 'T-012', instrucao: op.instrucao ?? 'Implemente' }), fetchFn: m.fetchFn, ...op }).then((r) => ({ ...r, chamadas: m.chamadas }));
};
const ultima = (chamada) => chamada.body.messages.at(-1).content;
const ts = acharTypeScript();
const semTs = ts ? false : 'nenhum TypeScript nesta máquina';

test('local ligar: no ar sem o modelo configurado não é "ligado"', async () => {
  const cfg = (extra = {}) => ({ local: { ativo: true, url: 'http://127.0.0.1:11434', papeis: ['ler'], ...local, ...extra } });
  const com = (...nomes) => ({ status: async () => ({ online: true, modelos: nomes.map((nome) => ({ nome })) }) });

  assert.deepEqual(await ligarOllama(cfg(), com('principal:14b')), { ok: true, texto: 'Ollama no ar (http://127.0.0.1:11434).' });
  assert.equal((await ligarOllama(cfg({ modelo: 'solto' }), com('solto:latest'))).ok, true);

  const reserva = await ligarOllama(cfg(), com('reserva:8b'));
  assert.equal(reserva.ok, true);
  assert.match(reserva.texto, /AVISO: falta o modelo principal:14b; vai usar o fallback reserva:8b/);

  const outro = await ligarOllama(cfg(), com('outro:7b'));
  assert.equal(outro.ok, false);
  assert.match(outro.texto, /Falta o modelo principal:14b\. Instalados: outro:7b\. Baixe com "ollama pull principal:14b"/);

  let vezes = 0;
  const vazio = await ligarOllama(cfg(), { status: async () => (vezes++ ? { online: true, modelos: [] } : { online: false, modelos: [] }), abrir: () => () => '', esperaMs: 50, intervaloMs: 1 });
  assert.deepEqual([vazio.ok, vazio.ligou], [false, true]);
  assert.match(vazio.texto, /OLLAMA_MODELS/);
  assert.equal((await ligarOllama(cfg({ modelosPorPapel: { ler: 'leve:3b' } }), com('principal:14b'))).ok, false);
});

test('local ligar: o servidor recebe as variáveis OLLAMA_* do registro, e o que já está no ambiente tem prioridade', () => {
  const env = ambienteDoOllama('http://127.0.0.1:9999', { env: { PATH: 'x', OLLAMA_VULKAN: '0' }, registro: () => ({ OLLAMA_MODELS: 'E:\\modelos', OLLAMA_VULKAN: '1', OLLAMA_HOST: '0.0.0.0' }) });
  assert.deepEqual(env, { PATH: 'x', OLLAMA_MODELS: 'E:\\modelos', OLLAMA_VULKAN: '0', OLLAMA_HOST: '127.0.0.1:9999' });
});

test('contexto: pede erro em vez de corte silencioso; estourou, tira o resultado mais antigo e mantém task e regras', async (t) => {
  const p = projeto({ config: { local } });
  t.after(p.fim);
  const ler = (inicio) => chamar(['ler_arquivo', { caminho: 'src/grande.mjs', inicio, fim: inicio + 60 }]);
  const r = await rodar(p, [ler(400), ler(420), erroHttp(400, ESTOURO), dizer('FALTA: nada')]);

  const { body } = r.chamadas[0];
  assert.deepEqual([body.truncate, body.shift, body.options.num_ctx], [false, false, 16384]);
  const antes = r.chamadas[2].body.messages;
  const depois = r.chamadas[3].body.messages;
  assert.equal(depois.length, antes.length);
  assert.deepEqual(depois.slice(0, 2), antes.slice(0, 2));
  assert.match(antes[3].content, /linha 401/);
  assert.match(depois[3].content, /retirado pelo kit/);
  assert.deepEqual(depois.at(-1), antes.at(-1));
  assert.equal(r.usouFallback, false);
});

test('contexto: sem o que tirar, devolve FALTA com a saída, sem passar para o fallback', async (t) => {
  const p = projeto({ config: { local } });
  t.after(p.fim);
  const grande = await rodar(p, [erroHttp(400, ESTOURO)]);
  assert.match(grande.resposta, /^FALTA: o pedido não cabe no contexto do modelo local \(16384 tokens\)\. Divida a task/);
  assert.equal(grande.usouFallback, false);

  const cortada = await rodar(p, [dizer('FEITO: tudo pron', { done_reason: 'length' })]);
  assert.match(cortada.resposta, /^FALTA: a resposta do modelo local foi cortada no limite do contexto/);
});

test('conferência: o modelo recebe o erro da gravação, não consegue dizer FEITO com arquivo quebrado e o kit desmente', async (t) => {
  const p = projeto({ config: { local } });
  t.after(p.fim);
  const ok = await rodar(p, [
    criar('src/cfop.mjs', 'export function validarCfop( {\n  return "";\n}\n'),
    dizer('FEITO: pronto'),
    chamar(['editar_arquivo', { caminho: 'src/cfop.mjs', antigo: 'validarCfop( {', novo: 'validarCfop() {' }]),
    dizer('FEITO: pronto'),
  ]);
  assert.match(ultima(ok.chamadas[1]), /^OK: src\/cfop\.mjs gravado\.\nAinda não compila[\s\S]*linha \d+: SyntaxError/);
  assert.match(ultima(ok.chamadas[2]), /^Ainda não compila\. Corrija com editar_arquivo antes do RETORNO:\nsrc\/cfop\.mjs\nlinha \d+/);
  assert.equal(ultima(ok.chamadas[3]), 'OK: src/cfop.mjs atualizado.');
  assert.match(ok.resposta, /^FEITO: pronto/);

  fs.rmSync(path.join(p.raiz, 'src/cfop.mjs'));
  const teimoso = await rodar(p, [criar('src/cfop.mjs', 'const = 1;\n'), dizer('FEITO: a'), dizer('FEITO: b'), dizer('FEITO: c')]);
  assert.match(teimoso.resposta, /^FALTA: o relato diz FEITO, mas o kit conferiu: src\/cfop\.mjs não compila\nFEITO: c/);
  assert.match(teimoso.resposta, /testes: não rodei, porque não compila/);
});

test('conferência: tipos do TypeScript do projeto; teste pode importar o que ainda não existe', { skip: semTs }, (t) => {
  const p = projeto({ arquivos: {
    ...arquivosDoTs(ts),
    'src/soma.ts': 'export const soma = (a: number, b: number): number => a + b;\n',
    'src/ruim.ts': "import { soma } from './soma.js';\n\nexport const x: string = soma(1, 2);\n",
    'src/sem-sintaxe.ts': 'export const = 1;\n',
    'tests/novo.test.ts': "import { futuro } from '../src/futuro.js';\nimport { soma, media } from '../src/soma.js';\n\nexport const y: string = soma(1, 2);\nfuturo(media);\n",
    'dados.json': '{"a": }',
  } });
  t.after(p.fim);
  const de = (f) => checar(p.raiz, path.join(p.raiz, f));
  assert.deepEqual(de('src/soma.ts'), []);
  assert.deepEqual(de('src/ruim.ts').map((e) => [e.linha, e.codigo]), [[3, 2322]]);
  assert.equal(de('src/sem-sintaxe.ts')[0].sintaxe, true);
  assert.deepEqual(de('tests/novo.test.ts').map((e) => [e.linha, e.codigo]), [[4, 2322]]);
  assert.match(de('dados.json')[0].texto, /JSON inválido/);
  assert.equal(de('docs/CONSTITUTION.md'), null);
  // Mudou no disco, muda a resposta: a memória do compilador não pode guardar a versão antiga.
  fs.writeFileSync(path.join(p.raiz, 'src/soma.ts'), 'export const soma = (a: number, b: number): string => `${a + b}`;\n');
  assert.deepEqual(de('src/ruim.ts'), []);
});

const TROCA = (arq, de, para) => `TROCAR: ${arq}\n<<<<<<<\n${de}\n=======\n${para}\n>>>>>>>`;

test('conferência: diz onde a variável certa existe, em vez de só recusar o tipo', { skip: semTs }, (t) => {
  const corpo = (dentro, fora, extra = '') => `export class Conexao { abrir = true; }
export async function comBanco<T>(fn: (trx: Conexao) => Promise<T>): Promise<T> { return fn(new Conexao()); }
async function ler(c: Conexao, id: string): Promise<string> { return String(c.abrir) + id; }
export async function ver(ctx: { id: string }${extra}): Promise<string> {
  const id = await comBanco(async (trx) => {
    ${dentro}
  });
  return ${fora};
}
`;
  const p = projeto({ arquivos: { ...arquivosDoTs(ts), 'src/a.ts': corpo("return ler(trx, 'a');", 'ler(ctx, id)'), 'src/b.ts': corpo("return ler(trx, 'a');", 'ler(trx, id)'), 'src/c.ts': corpo("return ler(trx, 'a');", 'ler(ctx, id)', ', conexao: Conexao'), 'src/d.ts': corpo("return ler(trx, 'a');", '(await ler(new Conexao(), 5)) + id') } });
  t.after(p.fim);
  const erro = (arq) => { const e = checar(p.raiz, path.join(p.raiz, arq)); assert.equal(e.length, 1, JSON.stringify(e)); return e[0].texto; };
  const dica = 'só existe dentro do bloco que começa em "const id = await comBanco(async (trx) => {": ponha esta linha lá dentro, antes de o bloco fechar.';
  assert.equal(erro('src/a.ts'), `Argument of type '{ id: string; }' is not assignable to parameter of type 'Conexao'. trx tem o tipo certo, mas ${dica}`);
  assert.equal(erro('src/b.ts'), `Cannot find name 'trx'. trx ${dica}`);
  assert.match(erro('src/c.ts'), / Use conexao\.$/);
  fs.writeFileSync(path.join(p.raiz, 'src/e.ts'), "declare const crypto: { randomUUID(): string };\nexport const a = crypto.randomBytes(32);\n");
  assert.match(erro('src/e.ts'), /crypto global\. Ponha import \{ randomBytes \} from 'node:crypto'; antes do código e chame randomBytes\(\.\.\.\) direto\.$/);
  assert.doesNotMatch(erro('src/d.ts'), /Use |bloco/); // texto ou número: várias serviriam, a dica só confundiria
});

test('edição pronta: o kit aplica sem chamar o modelo, com as mesmas travas, e tudo ou nada', async (t) => {
  const p = projeto({ config: { local }, arquivos: { 'src/cfop.mjs': 'export const a = 1;\r\nexport const b = 2;\r\n' } });
  t.after(p.fim);
  const ler = () => fs.readFileSync(path.join(p.raiz, 'src/cfop.mjs'), 'utf8');

  const feito = await rodar(p, [], { instrucao: TROCA('src/cfop.mjs', 'export const b = 2;', 'export const b = 3;') });
  assert.equal(feito.chamadas.length, 0);
  assert.match(feito.resposta, /^FEITO: edição pronta aplicada pelo kit, sem modelo: src\/cfop\.mjs \(1 trecho\)/);
  assert.match(feito.resposta, /- alterados: src\/cfop\.mjs/);
  assert.equal(ler(), 'export const a = 1;\r\nexport const b = 3;\r\n');

  const nada = await rodar(p, [], { instrucao: `${TROCA('src/cfop.mjs', 'export const a = 1;', 'export const a = 9;')}\n${TROCA('src/cfop.mjs', 'não existe', 'x')}` });
  assert.match(nada.resposta, /^FALTA: edição pronta não aplicada, nada foi alterado — src\/cfop\.mjs: trecho não encontrado/);
  const fora = await rodar(p, [], { instrucao: TROCA('src/outro.mjs', 'export const x = 1;', 'export const x = 2;') });
  assert.match(fora.resposta, /^FALTA: .*fora de ARQ/);
  assert.equal(ler(), 'export const a = 1;\r\nexport const b = 3;\r\n');

  const dois = await rodar(p, [], { instrucao: `${TROCA('src/cfop.mjs', 'export const a = 1;', 'export const a = 5;')}\n${TROCA('src/cfop.mjs', 'export const b = 3;', 'export const b = 6;')}` });
  assert.match(dois.resposta, /src\/cfop\.mjs \(2 trechos\)/);
  assert.equal(ler(), 'export const a = 5;\r\nexport const b = 6;\r\n');

  const misto = await rodar(p, [dizer('FEITO: resto')], { instrucao: `${TROCA('src/cfop.mjs', 'export const a = 5;', 'export const a = 7;')}\n\nDepois crie a função c.` });
  assert.match(misto.chamadas[0].body.messages[1].content, /Depois crie a função c\.[\s\S]*O KIT JÁ APLICOU: src\/cfop\.mjs \(1 trecho\)\. Não refaça\./);
  assert.doesNotMatch(misto.chamadas[0].body.messages[1].content, /<<<<<<</);
});

test('edição pronta: separa blocos do pedido e recusa bloco malformado', () => {
  const r = separarTrocas(`TASK: T-012\n${TROCA('src/a.mjs', 'x', 'y')}\n\n<<<<<<<\nTROCAR: z\n=======\n>>>>>>>\nExplique.`);
  assert.deepEqual(r.arquivos, [{ caminho: 'src/a.mjs', trocas: [{ de: ['x'], para: ['y'] }, { de: ['TROCAR: z'], para: [] }] }]);
  assert.equal(r.resto, 'TASK: T-012\nExplique.');
  assert.deepEqual(separarTrocas('só texto <<<<<<< no meio'), { arquivos: [], resto: 'só texto <<<<<<< no meio' });
  assert.throws(() => separarTrocas('TROCAR: a.mjs\n<<<<<<<\nx\n>>>>>>>'));
});

test('fatos: FEITO sem arquivo alterado ou com teste falhando vira FALTA; no testador, falhar é o esperado', async (t) => {
  const task = TASK.replace('`npm test` verde', '`node --test tests/cfop.test.mjs` · `npm test` verdes');
  const teste = (valor) => `import assert from 'node:assert/strict';\nimport test from 'node:test';\nimport { validarCfop } from '../src/cfop.mjs';\n\ntest('cfop', () => assert.equal(validarCfop(), '${valor}'));\n`;
  const p = projeto(comTask(task, { arquivos: { 'tests/cfop.test.mjs': teste('ok') } }));
  t.after(p.fim);
  const codigo = (v) => criar('src/cfop.mjs', `export const validarCfop = () => '${v}';\n`);

  const mentiu = await rodar(p, [dizer('FEITO: implementei tudo\nTESTES: passou')]);
  assert.match(mentiu.resposta, /^FALTA: o relato diz FEITO, mas o kit conferiu: nenhum arquivo foi alterado\nFEITO: implementei/);
  assert.match(mentiu.resposta, /CONFERIDO PELO KIT \(vale mais que o relato\)\n- alterados: nenhum arquivo$/);

  // Sem TypeScript no projeto a falha volta na conversa, até 2 vezes.
  const feito = dizer('FEITO: ok\nTESTES: passou');
  const falhou = await rodar(p, [codigo('ruim'), feito, feito, feito]);
  assert.match(ultima(falhou.chamadas[2]), /^O teste falhou, e ele está certo[\s\S]*AssertionError[\s\S]*ruim/);
  assert.match(falhou.resposta, /^FALTA: .*`node --test tests\/cfop\.test\.mjs` falhou\n/);
  assert.match(falhou.resposta, /`node --test tests\/cfop\.test\.mjs`: falhou\n[\s\S]*ruim/);

  const passou = await rodar(p, [chamar(['editar_arquivo', { caminho: 'src/cfop.mjs', antigo: 'ruim', novo: 'ok' }]), dizer('FEITO: ok')]);
  assert.match(passou.resposta, /^FEITO: ok\n\nCONFERIDO PELO KIT[\s\S]*- alterados: src\/cfop\.mjs\n- `node --test tests\/cfop\.test\.mjs`: passou$/);

  const testador = await rodar(p, [chamar(['editar_arquivo', { caminho: 'tests/cfop.test.mjs', antigo: "'ok'", novo: "'outro'" }]), dizer('FEITO: teste')], { agente: 'testador' });
  assert.match(testador.resposta, /^FEITO: teste\n[\s\S]*falhou \(antes do código, é o esperado/);
});

const TASK_TS = TASK
  .replace('- ARQ: src/cfop.mjs (novo) · tests/cfop.test.mjs (novo, teste)', '- ARQ: src/cfop.controller.ts (novo) · src/cfop.service.ts (novo) · tests/cfop.test.ts (novo, teste)')
  .replace('- LER: src/grande.mjs:400-480 · src/cte.mjs', '- LER: src/banco.ts')
  .replace('- PADRÃO: copiar estilo de src/cte.mjs', '- PADRÃO: nenhum');
const BANCO = 'export class Banco {\n  async ler(id: string): Promise<string> {\n    return id;\n  }\n}\nexport const Injetavel = () => (alvo: unknown): void => void alvo;\n';
const projetoTs = (extra = {}) => projeto(comTask(TASK_TS, { arquivos: { ...arquivosDoTs(ts), 'src/banco.ts': BANCO, ...extra } }));
const ESQUELETO = `Claro:
\`\`\`ts
import { Banco, Injetavel } from './banco.js';

@Injetavel()
export class CfopService {
  constructor(private readonly banco: Banco) {}

  async ver(id: string): Promise<string> {
    return this.banco.inventado(id);
  }

  private limpar(texto: string): string {
    return texto;
  }
}
\`\`\``;
const PEDIDO_TS = 'Escreva cfop.service.ts.\n- ver(id: string): lê do banco e limpa\n  usa this.banco.ler\n- limpar(texto: string): tira espaços\nNunca registre em log.';

test('por partes: o kit esvazia o esqueleto, pede uma função por vez, devolve o erro do compilador e junta tudo', { skip: semTs }, async (t) => {
  const p = projetoTs();
  t.after(p.fim);
  const r = await rodar(p, [
    dizer(ESQUELETO),
    dizer('  return texto.trim();\n}'), // continuou da assinatura
    dizer('```ts\nasync ver(id: string): Promise<string> {\n  return this.limpar(await this.banco.buscar(id));\n}\n```'), // começou de novo
    dizer("```ts\nimport { randomUUID } from 'node:crypto';\nimport { Banco } from './banco.js';\nasync ver(id: string): Promise<string> {\n  return this.limpar(await this.banco.ler(id));\n}\n```"),
    dizer('```ts\nasync ver(id: string): Promise<string> {\n  return this.limpar(await this.banco.ler(id));\n}\n```'),
  ], { instrucao: PEDIDO_TS });

  const conversa = r.chamadas.map((c) => c.body.messages);
  assert.equal(r.chamadas.every((c) => !c.body.tools), true);
  assert.match(conversa[0][1].content, /DECLARAÇÕES[\s\S]*src\/banco\.ts[\s\S]*ler\(id: string\): Promise<string>[\s\S]*ESCREVA AGORA só o ESQUELETO de src\/cfop\.service\.ts/);
  // A interna vem antes: ver chama limpar. E cada pedido só fala da sua função.
  assert.match(conversa[1][1].content, /KIT: falta escrever[\s\S]*ESCREVA AGORA só o método limpar da classe CfopService/);
  assert.doesNotMatch(conversa[1][1].content, /inventado|lê do banco e limpa|usa this\.banco\.ler/);
  assert.match(conversa[1][1].content, /tira espaços\nNunca registre em log/);
  // A resposta já começa na assinatura, e a correção traz a linha errada marcada, com o que o tipo tem de verdade.
  assert.deepEqual(conversa[2].map((m) => m.role), ['system', 'user', 'assistant']);
  assert.equal(conversa[2][2].content, '```ts\n  async ver(id: string): Promise<string> {\n');
  assert.match(conversa[3][1].content, /RECUSOU ESTE CÓDIGO[\s\S]*return this\.limpar\(await this\.banco\.buscar\(id\)\); \/\/ ← ERRO: .*'buscar'.* Esse tipo tem: ler\n/);
  assert.ok(r.chamadas[3].body.options.temperature > r.chamadas[2].body.options.temperature);

  assert.match(r.resposta, /^FEITO: escrito por partes: src\/cfop\.service\.ts \(2 função\(ões\)\)/);
  assert.equal(fs.readFileSync(path.join(p.raiz, 'src/cfop.service.ts'), 'utf8').includes('KIT: falta escrever'), false);
  assert.match(fs.readFileSync(path.join(p.raiz, 'src/cfop.service.ts'), 'utf8'), /@Injetavel\(\)\nexport class CfopService \{[\s\S]*private limpar\(texto: string\): string \{\n\s+return texto\.trim\(\);/);
});

test('por partes: função que não sai fica marcada, vira FALTA, e a próxima delegação continua daí', { skip: semTs }, async (t) => {
  const p = projetoTs();
  t.after(p.fim);
  const limpar = dizer('```ts\nprivate limpar(texto: string): string {\n  return texto.trim();\n}\n```');
  const ruim = dizer('```ts\nasync ver(id: string): Promise<string> {\n  return 1;\n}\n```');
  const calou = dizer('  return 1 as any;\n}');
  const r = await rodar(p, [dizer(ESQUELETO), limpar, calou, ruim, ruim, ruim], { instrucao: PEDIDO_TS });
  assert.match(r.chamadas[3].body.messages[1].content, /RECUSADA: Não cale o compilador/);
  assert.match(r.chamadas.at(-1).body.messages[1].content, /MESMO CÓDIGO[\s\S]*de outro jeito/);
  assert.match(r.resposta, /^FALTA: src\/cfop\.service\.ts — ficou sem código em ver [\s\S]*ver: linha \d+: TS2322[\s\S]*Escritos: limpar/);

  const de = await rodar(p, [dizer('```ts\nasync ver(id: string): Promise<string> {\n  return this.limpar(await this.banco.ler(id));\n}\n```')], { instrucao: PEDIDO_TS });
  assert.equal(de.chamadas.length, 1);
  assert.match(de.resposta, /^FEITO: escrito por partes/);
});

test('por partes: a função que não saiu volta uma vez no fim, com as vizinhas já prontas', { skip: semTs }, async (t) => {
  const p = projetoTs();
  t.after(p.fim);
  const ruim = dizer('  return 1;\n}');
  const r = await rodar(p, [dizer(ESQUELETO), ruim, ruim, ruim, ruim, dizer('  return this.limpar(await this.banco.ler(id));\n}'), dizer('  return texto.trim();\n}')], { instrucao: PEDIDO_TS });
  assert.equal(r.chamadas.length, 7);
  assert.match(r.chamadas[6].body.messages[1].content, /await this\.banco\.ler\(id\)[\s\S]*só o método limpar/);
  assert.match(r.resposta, /^FEITO: escrito por partes/);
});

test('por partes: na volta do fim, o mesmo erro de antes encerra a função em vez de gastar as 4 tentativas', { skip: semTs }, async (t) => {
  const p = projetoTs();
  t.after(p.fim);
  const ruim = dizer('  return 1;\n}');
  const r = await rodar(p, [dizer(ESQUELETO), ruim, ruim, ruim, ruim, dizer('  return this.limpar(await this.banco.ler(id));\n}'), ...Array(8).fill(ruim)], { instrucao: PEDIDO_TS });
  assert.equal(r.chamadas.length, 8); // esqueleto, 4 de limpar, ver e só 2 na volta
  assert.match(r.resposta, /FALTA: [^\n]*limpar/);
});

test('imports: o kit põe o que falta e tira o que sobra, sem gastar tentativa do modelo', { skip: semTs }, async (t) => {
  const p = projetoTs({ 'src/tipos.ts': 'export type Uf = string;\n' });
  t.after(p.fim);
  const ler = () => fs.readFileSync(path.join(p.raiz, 'src/cfop.service.ts'), 'utf8');
  const r = await rodar(p, [
    dizer("```ts\nimport { Injetavel, Uf } from './banco.js';\nimport { Banco } from './nao-existe.js';\n\nexport class CfopService {\n  constructor(private readonly banco: Banco) {}\n\n  async ver(uf: Uf): Promise<string> {}\n}\n```"),
    dizer('```ts\nasync ver(uf: Uf): Promise<string> {\n  return this.banco.ler(uf);\n}\n```'),
  ], { instrucao: 'Escreva cfop.service.ts.' });
  assert.match(r.resposta, /^FEITO: escrito por partes/);
  assert.match(ler(), /import \{ Banco \} from '\.\/banco\.js';/);
  assert.match(ler(), /import \{ Uf \} from '\.\/tipos\.js';/);
  assert.doesNotMatch(ler(), /Injetavel/);

  const conversa = await rodar(p, [
    chamar(['editar_arquivo', { caminho: 'src/cfop.service.ts', antigo: 'return this.banco.ler(uf);', novo: 'Injetavel();\n  return this.banco.ler(uf);' }]),
    dizer('FEITO: ok'),
  ], { instrucao: 'Corrija cfop.service.ts.' });
  assert.equal(ultima(conversa.chamadas.at(-1)), 'OK: src/cfop.service.ts atualizado. O kit acertou os imports.');
  assert.match(ler(), /import \{[^}]*Injetavel[^}]*\} from '\.\/banco\.js';/);
});

test('por partes: serviço antes do controller, só com TypeScript no projeto e dá para desligar', { skip: semTs }, async (t) => {
  const p = projetoTs();
  const semNada = projeto(comTask(TASK_TS));
  t.after(() => { p.fim(); semNada.fim(); });
  const de = (q, pedido) => arquivosPorPartes({ task: acharTask(q.cfg, 'T-012'), dir: q.raiz, pedido });
  assert.deepEqual(de(p, 'Implemente'), ['src/cfop.service.ts', 'src/cfop.controller.ts']);
  assert.deepEqual(de(p, 'Só o cfop.controller.ts'), ['src/cfop.controller.ts']);
  assert.deepEqual(de(semNada, 'Implemente'), []);
  fs.writeFileSync(path.join(p.raiz, 'src/cfop.service.ts'), 'export const a = 1;\n');
  assert.deepEqual(de(p, 'Corrija cfop.service.ts'), []);
  assert.deepEqual(de(p, 'Implemente'), ['src/cfop.controller.ts']);
  fs.rmSync(path.join(p.raiz, 'src/cfop.service.ts'));

  p.cfg.local.porPartes = false;
  const r = await rodar(p, [dizer('FALTA: nada')]);
  assert.ok(r.chamadas[0].body.tools.length);
});

test('por partes: parêntese que ficou aberto volta com a linha onde abriu, não só "esperava )"', { skip: semTs }, async (t) => {
  const p = projetoTs();
  t.after(p.fim);
  const aberto = dizer("    return Promise.resolve(id).then(async (x) => {\n      const nome = await this.banco.ler(x);\n    return this.limpar(nome);\n  }");
  const r = await rodar(p, [dizer(ESQUELETO), dizer('    return texto.trim();\n  }'), aberto, dizer('    return this.limpar(await this.banco.ler(id));\n  }')], { instrucao: PEDIDO_TS });
  const recado = r.chamadas[3].body.messages[1].content;
  assert.match(recado, /RECUSADA: Resposta recusada: o parêntese aberto em "return Promise\.resolve\(id\)\.then\(async \(x\) => \{" não foi fechado/);
  assert.match(recado, /async ver\(id: string\): Promise<string> \{\n {4}return Promise\.resolve\(id\)\.then\(async \(x\) => \{ \/\/ ← ERRO: /);
  assert.match(r.resposta, /^FEITO: escrito por partes/);
});

test('por partes: o método entra com o recuo da classe, sem mexer no texto entre crases', { skip: semTs }, () => {
  const lib = createRequire(import.meta.url)(ts);
  const base = 'export class A {\n  um(id: string): string {\n    throw new Error(\'x\');\n  }\n\n  dois(): number {\n    return 2;\n  }\n}\n';
  const certo = base.replace("throw new Error('x');", 'const sql = `\nselect 1\n  where id = ${\n      id\n    }\n`;\n\n    return sql;');
  const como = (corpo) => encaixar(lib, 'a.ts', base, { nome: 'um', dono: 'A' }, corpo).texto;
  assert.equal(como('um(id: string): string {\n  const sql = `\nselect 1\n  where id = ${\n    id\n  }\n`;\n\n  return sql;\n}'), certo);
  assert.equal(como('um(id: string): string {\n    const sql = `\nselect 1\n  where id = ${\n      id\n    }\n`;\n\n    return sql;\n  }'), certo);
  assert.equal(como('um(id: string): string {\n        const sql = `\nselect 1\n  where id = ${\n          id\n        }\n`;\n\n        return sql;\n      }'), certo);
});

test('por partes: pedido sem os itens das outras funções', () => {
  const pedido = 'Regras gerais.\n- criar(a): grava\n  1. insert\n\n  2. devolve\n- `ver`(b): lê\n  select\n- criarVarios(c): repete\nNunca logue.';
  assert.equal(semOutras(pedido, 'ver', ['criar', 'ver']), 'Regras gerais.\n- `ver`(b): lê\n  select\n- criarVarios(c): repete\nNunca logue.');
  assert.equal(semOutras(pedido, 'ver', ['ver']), pedido);
});

test('instruções curtas: o modelo local recebe só o que serve a ele, sem ferramenta que não tem', (t) => {
  const p = projeto({ config: { local } });
  t.after(p.fim);
  for (const agente of ['programador', 'testador']) {
    const texto = promptSistema(p.cfg, agente, 'kit');
    assert.doesNotMatch(texto, /\b(Read|Grep|Edit|Write)\b|\{\{KIT\}\}/);
    assert.match(texto, /FEITO:[\s\S]*FALTA:[\s\S]*editar_arquivo/);
    assert.ok(texto.length < 2500, `${agente}: ${texto.length}`);
  }
  // Quem dá veredito continua com as regras completas.
  assert.match(promptSistema(p.cfg, 'verificador', 'kit'), /VEREDITO: APROVADO \| REPROVADO[\s\S]*REPROVADO - AMBIENTE/);
});

test('por partes: não manda stop em "\\n```", força think=false no prefill, confere esqueleto e libera import na retentativa', { skip: semTs }, async (t) => {
  const p = projetoTs();
  t.after(p.fim);
  p.cfg.local.pensar = true;
  const incompleto = `\`\`\`ts\nimport { Banco } from './banco.js';\nexport class CfopService {\n  constructor(private readonly banco: Banco) {}\n  async ver(id: string): Promise<string> {}\n}\n\`\`\``;
  const r = await rodar(p, [
    dizer(incompleto), // faltou limpar
    dizer(ESQUELETO),
    dizer('  return texto.trim();\n}'),
    dizer('  return this.limpar(await this.banco.ler(id)) + String(desconhecido);\n}'), // TS2304 -> próxima retentativa libera prefill para import
    dizer("import { Banco } from './banco.js';\nasync ver(id: string): Promise<string> {\n  return this.limpar(await this.banco.ler(id));\n}"),
  ], { instrucao: PEDIDO_TS });

  assert.equal(r.chamadas.every((c) => !c.body.options.stop), true);
  assert.equal(r.chamadas.every((c) => c.body.think === false), true);
  assert.match(r.chamadas[1].body.messages[1].content, /Faltam no esqueleto: limpar/);
  assert.equal(r.chamadas[3].body.messages[2].content, '```ts\n  async ver(id: string): Promise<string> {\n');
  assert.equal(r.chamadas[4].body.messages[2].content, '```ts\n');
  assert.match(r.resposta, /^FEITO: escrito por partes/);
});

test('por partes: compacta corpos já escritos quando o arquivo fica grande e lista funções pedidas', { skip: semTs }, () => {
  assert.deepEqual(funcoesPedidas('- ver(id): lê\n- `limpar`(s): tira espaço\n- if (x): não é função'), ['ver', 'limpar']);
  const lib = createRequire(import.meta.url)(ts);
  const grande = `export class A {\n  um(): string {\n${'    const x = "texto grande";\n'.repeat(20)}    return "ok";\n  }\n  dois(): string {\n    throw new Error('KIT: falta escrever');\n  }\n}\n`;
  const visao = arquivoCompacto(lib, 'a.ts', grande, { nome: 'dois', dono: 'A' }, 'dois', 220);
  assert.match(visao, /um\(\): string \{ \/\* já escrito \*\/ \}/);
  assert.match(visao, /KIT: falta escrever/);
});

test('por partes: item em prosa com parêntese não é função pedida', () => {
  const pedido = '9. Participantes (`emit`/`enderEmit`):\n   - Formatos (fora do formato → `null`): CEP\n12. Itens (`det` array): validar\n- lerNfe(xml: Buffer): NotaLida\n- `limpar`(s): tira espaço\n- export async function gravar(id: string): grava';
  assert.deepEqual(funcoesPedidas(pedido), ['lerNfe', 'limpar', 'gravar']);
});

test('por partes: função pedida para outro arquivo não é cobrada neste', () => {
  const ids = 'src/comum/ids.ts';
  const nivel = 'src/acesso/nivel.ts';
  const arquivos = [ids, nivel, 'src/acesso/index.ts'];
  const pedido = `Crie ${ids} e ${nivel}, e atualize o index.\n\nArquivo novo ${ids}:\n- exigirId(id: string): void\n  Se inválido:\n  - exigirTexto(id)\n\nArquivo novo ${nivel}:\n- exigirNivel(nivel: string): void\n\nRegras gerais:\n- registrar(x): nos dois`;
  const de = (rel, texto = pedido, novos = [ids, nivel]) => funcoesPedidas(texto, { rel, arquivos, novos });
  assert.deepEqual(de(ids), ['exigirId', 'exigirTexto']);
  assert.deepEqual(de(nivel), ['exigirNivel']);
  // Um arquivo novo só: o que está fora de título é dele; o que está sob outro arquivo, não.
  assert.deepEqual(de(ids, pedido, [ids]), ['exigirId', 'exigirTexto', 'registrar']);
  assert.deepEqual(de(ids, '- `ids.ts`:\n  - exigirId(a)\n- **nivel.ts**:\n  - exigirNivel(b)'), ['exigirId']);
  // Dois arquivos novos sem dizer de quem é cada função: não há o que cobrar.
  assert.deepEqual(de(ids, '- exigirId(a)\n- exigirNivel(b)'), []);
});

test('por partes: dois arquivos novos no mesmo pedido, cada esqueleto só com as suas funções', { skip: semTs }, async (t) => {
  const p = projeto(comTask(TASK_TS.replace('src/cfop.controller.ts (novo) · src/cfop.service.ts (novo)', 'src/ids.ts (novo) · src/nivel.ts (novo)'), { arquivos: { ...arquivosDoTs(ts), 'src/banco.ts': BANCO } }));
  t.after(p.fim);
  const f = (nome) => `export function ${nome}(v: string): string {}`;
  const corpo = dizer('  return v;\n}');
  const bloco = (...nomes) => dizer(`\`\`\`ts\n${nomes.map(f).join('\n\n')}\n\`\`\``);
  const r = await rodar(p, [bloco('um', 'dois'), corpo, corpo, bloco('tres', 'quatro'), corpo, corpo], {
    instrucao: 'Arquivo novo src/ids.ts:\n- um(v: string): devolve v\n- dois(v: string): devolve v\n\nArquivo novo src/nivel.ts:\n- tres(v: string): devolve v\n- quatro(v: string): devolve v',
  });
  assert.equal(r.chamadas.length, 6);
  assert.match(r.resposta, /^FEITO: escrito por partes: src\/ids\.ts \(2 função\(ões\)\) · src\/nivel\.ts \(2 função\(ões\)\)/);
});

test('imports mecânicos: acerta extensão .js faltando (TS2835), import type (TS1484), arquivo novo no cache e recorte de assinaturas', { skip: semTs }, (t) => {
  const baseTs = arquivosDoTs(ts);
  const tsconfig = JSON.parse(baseTs['tsconfig.json']);
  tsconfig.compilerOptions.verbatimModuleSyntax = true;
  const p = projeto({
    arquivos: {
      ...baseTs,
      'tsconfig.json': JSON.stringify(tsconfig),
      'src/tipos.ts': 'export interface Nota { id: string; valor: number; }\nexport const BASE = 10;\n',
      'src/a.ts': "import { Nota } from './tipos';\nexport const n: Nota = { id: '1', valor: 2 };\n",
    },
  });
  t.after(p.fim);
  const absA = path.join(p.raiz, 'src/a.ts');
  const r = consertarImports(p.raiz, absA, { gravar: (x) => fs.writeFileSync(absA, x), conferir: () => checar(p.raiz, absA) });
  assert.equal(r.mudou, true);
  assert.deepEqual(r.erros, []);
  const textoA = fs.readFileSync(absA, 'utf8');
  assert.match(textoA, /import type \{ Nota \} from '\.\/tipos\.js';/);

  // Novo arquivo criado limpo (sem chamar ajustarImports) precisa aparecer no LanguageService para o próximo arquivo importar dele.
  const absNovo = path.join(p.raiz, 'src/novo.ts');
  fs.writeFileSync(absNovo, 'export function calcularFrete(v: number): number { return v * 2; }\n');
  assert.deepEqual(checar(p.raiz, absNovo), []);
  const absUsa = path.join(p.raiz, 'src/usa.ts');
  fs.writeFileSync(absUsa, 'export const total = calcularFrete(5);\n');
  const r2 = consertarImports(p.raiz, absUsa, { gravar: (x) => fs.writeFileSync(absUsa, x), conferir: () => checar(p.raiz, absUsa) });
  assert.equal(r2.mudou, true);
  assert.deepEqual(r2.erros, []);
  assert.match(fs.readFileSync(absUsa, 'utf8'), /calcularFrete/);

  // assinaturas() recorta o arquivo que excede a sobra (>=300 chars) em vez de pular inteiro.
  const absGrande = path.join(p.raiz, 'src/muitas.ts');
  fs.writeFileSync(absGrande, Array.from({ length: 30 }, (_, i) => `export function funcaoLongaNumero${i}(valor: string): string { return valor; }`).join('\n'));
  const dts = assinaturas(p.raiz, [absNovo, absGrande], { max: 500, porArquivo: 1800 });
  assert.match(dts, /src\/novo\.ts/);
  assert.match(dts, /src\/muitas\.ts[\s\S]*\/\/ … cortado/);
});

test('por partes: erro fora do recorte da função (ex.: import inválido) não some no recado do compilador', { skip: semTs }, async (t) => {
  const p = projetoTs();
  t.after(p.fim);
  const r = await rodar(p, [
    dizer(ESQUELETO),
    dizer('  return texto.trim();\n}'),
    dizer("import { x } from 'pacote-que-nao-existe';\nasync ver(id: string): Promise<string> {\n  void x;\n  return this.limpar(await this.banco.ler(id));\n}"),
    dizer('async ver(id: string): Promise<string> {\n  return this.limpar(await this.banco.ler(id));\n}'),
  ], { instrucao: PEDIDO_TS });
  assert.match(r.chamadas[3].body.messages[1].content, /fora de ver.*pacote-que-nao-existe|← ERRO:/);
  assert.match(r.resposta, /^FEITO: escrito por partes/);
});

test('editar_funcao: troca função/método inteiro pelo nome sem copiar antigo e lista nomes reais quando erra', { skip: semTs }, async (t) => {
  const p = projetoTs({
    'src/cfop.service.ts': "import { Banco } from './banco.js';\r\n\r\nexport class CfopService {\r\n  constructor(private readonly banco: Banco) {}\r\n\r\n  async ver(id: string): Promise<string> {\r\n    return id;\r\n  }\r\n}\r\n",
  });
  t.after(p.fim);
  const r = await rodar(p, [
    chamar(['editar_funcao', { caminho: 'src/cfop.service.ts', funcao: 'inexistente', codigo: 'inexistente() {}' }]),
    chamar(['editar_funcao', { caminho: 'src/cfop.service.ts', funcao: 'ver', classe: 'CfopService', codigo: 'async ver(id: string): Promise<string> {\n  return this.banco.ler(id);\n}' }]),
    dizer('FEITO: ajustado ver'),
  ], { instrucao: 'Ajuste ver em cfop.service.ts' });
  assert.match(ultima(r.chamadas[1]), /Funções existentes: .*CfopService\.ver/);
  assert.match(ultima(r.chamadas[2]), /^OK: src\/cfop\.service\.ts \(CfopService\.ver\) atualizado\./);
  const final = fs.readFileSync(path.join(p.raiz, 'src/cfop.service.ts'), 'utf8');
  assert.ok(final.includes('\r\n'), 'preserva CRLF');
  assert.match(final, /return this\.banco\.ler\(id\);/);
  assert.match(r.resposta, /^FEITO: ajustado ver/);
});

test('testador por partes: escreve arquivo de teste novo em lotes curtos, anexa dentro do describe e aceita módulo futuro', { skip: semTs }, async (t) => {
  const p = projetoTs();
  t.after(p.fim);
  assert.deepEqual(casosDeTeste(acharTask(p.cfg, 'T-012')), ['5353 SP SP vazio', '5353 SP RJ erro', 'vazio erro']);
  const r = await rodar(p, [
    dizer("```ts\nimport { CfopService } from '../src/cfop.service.js';\n\ndeclare function describe(n: string, fn: () => void): void;\ndeclare function it(n: string, fn: () => void): void;\n\ndescribe('cfop', () => {\n  it('5353 SP SP vazio', () => { void CfopService; });\n  it('5353 SP RJ erro', () => { void CfopService; });\n});\n```"),
    dizer("```ts\nit('vazio erro', () => { void CfopService; });\n```"),
  ], { agente: 'testador', instrucao: 'Escreva os testes da task' });

  assert.equal(r.chamadas.length, 2);
  assert.match(r.chamadas[0].body.messages[1].content, /5353 SP SP vazio[\s\S]*5353 SP RJ erro/);
  assert.doesNotMatch(r.chamadas[0].body.messages[1].content.split('ESCREVA AGORA')[1], /vazio erro/);
  assert.match(r.chamadas[1].body.messages[1].content, /próximos 1 caso[\s\S]*vazio erro/);
  const arq = fs.readFileSync(path.join(p.raiz, 'tests/cfop.test.ts'), 'utf8');
  assert.match(arq, /describe\('cfop', \(\) => \{[\s\S]*it\('5353 SP SP vazio'[\s\S]*it\('vazio erro'[\s\S]*\}\);/);
  assert.match(r.resposta, /^FEITO: teste escrito por partes: tests\/cfop\.test\.ts \(3 caso\(s\)\)/);

  const lib = createRequire(import.meta.url)(ts);
  const fora = anexarTestes(lib, 'x.test.ts', "it('a', () => {});\n", "it('b', () => {});");
  assert.match(fora.texto, /it\('a'[\s\S]*it\('b'/);
});

test('por partes: fechamento da cerca que o kit abriu não entra no código', { skip: semTs }, async (t) => {
  const codigo = ESQUELETO.replace(/^[\s\S]*?```ts\n|\n```$/g, '');
  const metodo = (nome, corpo) => `\`\`\`ts\n${nome} {\n  ${corpo}\n}\n\`\`\``;
  // O modelo continua a cerca do kit e só a fecha: em linha própria, recuada, colada ou com explicação depois.
  for (const fim of ['\n```', '\n  ```', '```', '\n```\n\nPronto: `ver` usa o banco.']) {
    const p = projetoTs();
    t.after(p.fim);
    const r = await rodar(p, [
      dizer(codigo + fim),
      dizer(metodo('private limpar(texto: string): string', 'return texto.trim();')),
      dizer(metodo('async ver(id: string): Promise<string>', 'return this.limpar(await this.banco.ler(id));')),
    ], { instrucao: PEDIDO_TS });
    assert.match(r.resposta, /^FEITO: escrito por partes/, JSON.stringify(fim));
    assert.equal(r.chamadas.length, 3, JSON.stringify(fim));
    assert.doesNotMatch(fs.readFileSync(path.join(p.raiz, 'src/cfop.service.ts'), 'utf8'), /```|Pronto/);
  }
});

test('por partes: esqueleto com erro de sintaxe volta com a linha marcada', { skip: semTs }, async (t) => {
  const p = projetoTs();
  t.after(p.fim);
  const r = await rodar(p, [
    dizer(ESQUELETO.replace('return texto;', 'return `texto;')), dizer(ESQUELETO),
    dizer('  return texto.trim();\n}'), dizer('    return this.limpar(await this.banco.ler(id));\n  }'),
  ], { instrucao: PEDIDO_TS });
  assert.match(r.chamadas[1].body.messages[1].content, /RECUSADA: Unterminated template literal[\s\S]*← ERRO: Unterminated template literal/);
  assert.match(r.resposta, /^FEITO: escrito por partes/);
});
