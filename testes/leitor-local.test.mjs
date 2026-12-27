// Leitor local: o kit acha os lugares e confere a prova; o modelo só escolhe e responde.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { lerConfig } from '../nucleo/config.mjs';
import { executarLocal, montarPedidoLocal } from '../nucleo/local.mjs';
import { indexar, listarArquivos, lugaresPedidos, nomesCitados, ordenar, separarPerguntas } from '../nucleo/procurar.mjs';
import { acharTypeScript, arquivosDoTs, mockOllama, projeto } from './apoio.mjs';

const ts = acharTypeScript();
const op = { skip: ts ? false : 'nenhum TypeScript nesta máquina' };

const json = (o) => ({ message: { role: 'assistant', content: typeof o === 'string' ? o : JSON.stringify(o) } });
const local = { ativo: true, modelo: 'm', fallback: '' };
const SESSAO = `// Confere a senha no login.
export function conferirSenha(senha, hash) {
  return hash === embaralhar(senha);
}

export function gravarCookie(res, token) {
  res.cookie('sessao', token);
}
`;
const muitos = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`src/tela${i}.mjs`, `export function desenhar${i}(tela) {\n${'  tela.linha("texto qualquer da tela");\n'.repeat(12)}}\n`]));

async function perguntar(t, instrucao, respostas, { arquivos = {}, ler, config = {} } = {}) {
  const p = projeto({ config: { local: { ...local, ...config } }, arquivos: { 'src/sessao.mjs': SESSAO, ...muitos, ...arquivos } });
  t.after(p.fim);
  const { fetchFn, chamadas } = mockOllama(respostas);
  const r = await executarLocal({ cfg: lerConfig(p.raiz), agente: 'leitor', pedido: montarPedidoLocal({ ler, instrucao }), fetchFn });
  return { r, chamadas, p };
}
// Projeto de teste não tem TypeScript: o nome do lugar é a linha da declaração.
const GRAVAR = 'src/sessao.mjs:6 export function gravarCookie(res, token) {';
const lista = (c) => c.body.format.properties.itens.items.enum;
const mostrados = (c) => c.body.format.properties.onde.items.properties.local.enum;

test('leitor local: escolhe só entre lugares que existem e devolve linha e trecho conferidos pelo kit', async (t) => {
  const { r, chamadas } = await perguntar(t, 'Onde o cookie da sessão é gravado?', [
    json({ pista: 'cookie', itens: [GRAVAR, 'src/inventado.mjs:1 nada'] }),
    json({ onde: [{ local: 'qualquer', trecho: "res.cookie('sessao',   token);" }], achou: true, resposta: 'gravarCookie grava com res.cookie' }),
  ]);
  assert.equal(chamadas.length, 2);
  assert.ok(lista(chamadas[0]).includes(GRAVAR), lista(chamadas[0]).slice(0, 5).join('\n'));
  assert.equal(mostrados(chamadas[1]).some((x) => x.includes('inventado')), false);
  assert.match(r.resposta, /^ACHADO: gravarCookie grava com res\.cookie\nONDE: src\/sessao\.mjs:6-8 — export function gravarCookie\(res, token\) \{\n {2}7: res\.cookie\('sessao', token\);/);
  assert.match(r.resposta, /CONFERIDO PELO KIT/);
  assert.equal(chamadas[0].body.tools, undefined);
});

test('leitor local: trecho inventado não vira ACHADO; olha outros lugares antes de dizer que não achou', async (t) => {
  const inventada = json({ onde: [{ local: 'x', trecho: 'redis.set(chave, valor)' }], achou: true, resposta: 'usa Redis' });
  const { r, chamadas } = await perguntar(t, 'Onde a sessão vai para o cache?', [json({ pista: 'cache', itens: [] }), inventada, json({ pista: 'cache', itens: ['src/cte.mjs:1 export function emitir(cte) {'] }), inventada]);
  assert.equal(chamadas.length, 4);
  assert.doesNotMatch(r.resposta, /ACHADO: |Redis/);
  assert.match(r.resposta, /^NÃO ACHEI: Onde a sessão vai para o cache\?\nOLHEI: .*src\/sessao\.mjs/);
  const [a, b] = [mostrados(chamadas[1]), mostrados(chamadas[3])];
  assert.equal(a.some((x) => b.includes(x)), false, 'a 2ª volta tem de olhar lugar novo');
});

test('leitor local: nome citado que não existe no projeto sai como fato, sem depender do modelo', async (t) => {
  const nada = json({ onde: [], achou: false, resposta: '' });
  const so = await perguntar(t, 'Em que linha o método renovarToken troca o token?', [json({ pista: '', itens: [] }), nada]);
  assert.equal(so.chamadas.length, 2, 'nome que não existe não paga a 2ª volta');
  const { r } = await perguntar(t, 'Em que linha o método renovarToken troca o token? E gravarCookie?', [json({ pista: '', itens: [] }), nada, json({ pista: '', itens: ['src/cte.mjs:1 export function emitir(cte) {'] }), nada]);
  assert.match(r.resposta, /BUSCA EXATA: renovarToken → não aparece em nenhum dos \d+ arquivos/);
  assert.match(r.resposta, /BUSCA EXATA: gravarCookie → 1 linha\(s\): src\/sessao\.mjs:6/);
});

test('leitor local: LER limita a busca e, com pouco código, o modelo já recebe tudo de uma vez', async (t) => {
  const { r, chamadas } = await perguntar(t, 'O que confere a senha?', [
    json({ onde: [{ local: 'x', trecho: 'return hash === embaralhar(senha);' }], achou: true, resposta: 'conferirSenha' }),
  ], { ler: 'src/sessao.mjs' });
  assert.equal(chamadas.length, 1);
  assert.ok(mostrados(chamadas[0]).some((x) => x.includes('conferirSenha')));
  assert.doesNotMatch(JSON.stringify(chamadas[0].body), /tela\d/);
  assert.match(r.resposta, /^ACHADO: conferirSenha\nONDE: src\/sessao\.mjs:2-4/);
});

test('leitor local: não está onde o pedido mandou → procura no projeto inteiro e avisa', async (t) => {
  const { r, chamadas } = await perguntar(t, 'Onde o cookie é gravado?', [
    json({ onde: [], achou: false, resposta: '' }),
    json({ pista: 'cookie', itens: [] }),
    json({ onde: [{ local: 'x', trecho: "res.cookie('sessao', token);" }], achou: true, resposta: 'gravarCookie' }),
  ], { ler: 'src/outro.mjs' });
  assert.equal(chamadas.length, 3);
  assert.match(r.resposta, /ACHADO: gravarCookie[\s\S]*fora do lugar que o pedido citou/);
});

test('leitor local: resposta fora do formato tenta de novo e depois devolve FALTA', async (t) => {
  const { r, chamadas } = await perguntar(t, 'Onde o cookie é gravado?', [json('{"pista": "coo'), json('nada')]);
  assert.equal(chamadas.length, 2);
  assert.match(r.resposta, /^FALTA: o modelo local não respondeu no formato/);
});

test('leitor local: segredo, binário e pasta gerada ficam fora do índice', (t) => {
  const p = projeto({ arquivos: { '.env.local': 'SENHA=abc', 'certs/a.pfx': 'x', 'dist/a.js': 'x', 'node_modules/x/i.js': 'x', 'logo.png': 'x', 'package-lock.json': '{}' } });
  t.after(p.fim);
  const nomes = listarArquivos(p.raiz);
  assert.ok(nomes.includes('src/cte.mjs'));
  assert.deepEqual(nomes.filter((n) => /env|pfx|dist|node_modules|png|lock/.test(n)), []);
});

test('leitor local: índice acha declaração de Pascal e documento só passa na frente se a pergunta falar dele', (t) => {
  const p = projeto({ arquivos: { 'docs/ideia.md': '# Convite\n\nconvite convite convite por usuário\n' } });
  t.after(p.fim);
  fs.writeFileSync(path.join(p.raiz, 'src/a.pas'), 'unit A;\ninterface\nfunction ConferirConvites(x: string): Boolean;\nimplementation\nend.\n');
  const itens = indexar(p.raiz, ['src/a.pas', 'docs/ideia.md', 'src/grande.mjs']);
  assert.match(ordenar(itens, 'Onde confere o convite do usuário?')[0].item.id, /src\/a\.pas:3/);
  assert.match(ordenar(itens, 'Qual regra do documento fala de convite?')[0].item.id, /ideia\.md:1 Convite/);
  assert.ok(itens.every((i) => i.fim >= i.linha));
});

test('leitor local: separa as perguntas, os nomes de código e os lugares do pedido', () => {
  assert.deepEqual(separarPerguntas('LER: a.ts\nNo módulo X:\n- onde A?\n- onde B\n  com detalhe'), ['onde A? (No módulo X:)', 'onde B com detalhe (No módulo X:)']);
  assert.deepEqual(separarPerguntas('Onde está\na senha?'), ['Onde está a senha?']);
  assert.deepEqual(nomesCitados('Em sessao.service.ts, o renovarToken usa `refresh_token` em src/meuModulo/x.ts?').sort(), ['refresh_token', 'renovarToken']);
  assert.deepEqual(lugaresPedidos('.', 'veja sessao.ts e src/b/', ['src/a/sessao.ts', 'src/b/x.ts', 'src/c.ts']), ['src/a/sessao.ts', 'src/b/x.ts']);
});

test('leitor local: função dita na resposta sem prova dela ganha o lugar em que está declarada', op, async (t) => {
  const p = projeto({ config: { local }, arquivos: { ...arquivosDoTs(ts), 'src/sessao.mjs': SESSAO, 'src/uso.mjs': "import { conferirSenha } from './sessao.mjs';\nexport const entrar = (s, h) => conferirSenha(s, h);\n" } });
  t.after(p.fim);
  const { fetchFn } = mockOllama([json({ onde: [{ local: 'x', trecho: 'export const entrar = (s, h) => conferirSenha(s, h);' }], achou: true, resposta: 'É a função conferirSenha.' })]);
  const r = await executarLocal({ cfg: lerConfig(p.raiz), agente: 'leitor', pedido: montarPedidoLocal({ ler: 'src/sessao.mjs · src/uso.mjs', instrucao: 'Qual função confere a senha?' }), fetchFn });
  assert.match(r.resposta, /^ACHADO: É a função conferirSenha\.\nONDE: src\/uso\.mjs:2-2 — entrar\n {2}2: .*\nDECLARADO EM: src\/sessao\.mjs:2-4 — conferirSenha\n/);
});

test('leitor local: LER de arquivo que não entra no índice continua pela leitura com ferramentas', async (t) => {
  const { r, chamadas } = await perguntar(t, 'O que deu errado?', [
    { message: { role: 'assistant', content: '', tool_calls: [{ function: { name: 'ler_arquivo', arguments: { caminho: 'dist/servidor.log' } } }] } },
    json('ACHADO: falhou\nONDE: dist/servidor.log:1'),
  ], { arquivos: { 'dist/servidor.log': 'erro 42\n' }, ler: 'dist/servidor.log' });
  assert.ok(chamadas[0].body.tools.length);
  assert.match(chamadas[1].body.messages.at(-1).content, /erro 42/);
  assert.match(r.resposta, /^ACHADO: falhou/);
});

test('leitor local: limita enum de candidatos (<=35), força think=false no JSON e sobe hits exatos de nomes citados', async (t) => {
  const { r, chamadas } = await perguntar(t, 'Onde a função `gravarCookie` é definida?', [
    json({ pista: 'gravarCookie', itens: [GRAVAR] }),
    json({ onde: [{ local: GRAVAR, trecho: "res.cookie('sessao', token);" }], achou: true, resposta: 'gravarCookie em src/sessao.mjs' }),
  ], { config: { pensar: true } });
  const enumEscolha = lista(chamadas[0]);
  assert.ok(enumEscolha.length <= 35, `enum grande demais: ${enumEscolha.length}`);
  assert.equal(enumEscolha[0], GRAVAR, 'hit exato de nome citado deve ir para o topo');
  assert.equal(chamadas[0].body.think, false);
  assert.equal(chamadas[1].body.think, false);
  assert.match(r.resposta, /^ACHADO: gravarCookie/);
});
