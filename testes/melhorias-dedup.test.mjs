import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import './apoio.mjs';
import { INSTALADO } from '../nucleo/config.mjs';
import { listarMelhorias, registrar, resolverMelhorias } from '../nucleo/melhorias.mjs';

function limparCaixa() {
  fs.rmSync(INSTALADO(), { recursive: true, force: true });
  fs.mkdirSync(INSTALADO(), { recursive: true });
}

const cfgDe = (nome) => ({ principal: path.join('/tmp', nome), raiz: path.join('/tmp', nome) });

test('bloqueios de shell com listas PRONTO diferentes (incluindo .mjs) geram a mesma chave', () => {
  limparCaixa();
  const cfg = cfgDe('proj-a');

  assert.equal(registrar(cfg, {
    tipo: 'bloqueio',
    texto: 'comando bloqueado: só roda, um por vez e sem juntar com outro: node --test testes/a.test.mjs; npm test. Saída longa não permitida.',
    alvo: 'bash',
  }), true);

  assert.equal(registrar(cfg, {
    tipo: 'bloqueio',
    texto: 'comando bloqueado: só roda, um por vez e sem juntar com outro: node --test testes/b.test.mjs; node cli.mjs validar. Para rodar outro, chame de novo.',
    alvo: 'bash',
  }), true);

  const lista = listarMelhorias();
  assert.equal(lista.length, 1);
  assert.equal(lista[0].vezes, 2);
});

test('bloqueio marcado como normal nao reaparece na segunda task com outra lista PRONTO', () => {
  limparCaixa();
  const cfg = cfgDe('proj-a');

  registrar(cfg, {
    tipo: 'bloqueio',
    texto: 'comando bloqueado: só roda, um por vez e sem juntar com outro: node --test testes/um.test.mjs. Ler arquivo usa Read.',
    alvo: 'bash',
  });
  const [{ chave }] = listarMelhorias();
  assert.equal(resolverMelhorias([chave], { normal: true }), 1);

  const gravou = registrar(cfg, {
    tipo: 'bloqueio',
    texto: 'comando bloqueado: só roda, um por vez e sem juntar com outro: node --test testes/dois.test.mjs; npm test.',
    alvo: 'bash',
  });
  assert.equal(gravou, false);
  assert.equal(listarMelhorias().length, 0);
});

test('duas sugestoes iguais diferindo apenas por acento e pontuacao geram a mesma chave', () => {
  limparCaixa();
  const cfg = cfgDe('proj-a');

  assert.equal(registrar(cfg, {
    tipo: 'sugestao',
    texto: 'Melhorar validação de configuração, antes da execução!',
    alvo: 'cli',
  }), true);

  assert.equal(registrar(cfg, {
    tipo: 'sugestao',
    texto: 'melhorar validacao de configuracao antes da execucao',
    alvo: 'cli',
  }), true);

  const lista = listarMelhorias();
  assert.equal(lista.length, 1);
  assert.equal(lista[0].vezes, 2);
});

test('sugestao reformulada com Jaccard >= 0.65 no mesmo projeto em menos de 2h retorna false sem novo grupo', () => {
  limparCaixa();
  const cfg = cfgDe('proj-a');

  assert.equal(registrar(cfg, {
    tipo: 'sugestao',
    texto: 'melhorar validacao de configuracao antes da execucao',
    alvo: 'cli',
  }), true);

  // Tokens >= 4 letras:
  // A: {melhorar, validacao, configuracao, antes, execucao} (5)
  // B: {melhorar, validacao, configuracao, antes, execucao, rapida} (6) -> 5/6 = 0.833 >= 0.65
  assert.equal(registrar(cfg, {
    tipo: 'sugestao',
    texto: 'melhorar validacao de configuracao antes da execucao rapida',
    alvo: 'cli',
  }), false);

  const lista = listarMelhorias();
  assert.equal(lista.length, 1);
  assert.equal(lista[0].vezes, 1);
});

test('sugestao que so muda o numero nao e duplicata, mesmo com texto longo', () => {
  limparCaixa();
  const cfg = cfgDe('proj-a');
  for (const n of [400, 500]) {
    assert.equal(registrar(cfg, {
      tipo: 'sugestao',
      texto: `subir limite de linhas por leitura do revisor em arquivo grande para ${n}`,
      alvo: 'cli',
    }), true);
  }
  assert.equal(listarMelhorias().length, 2);
});

test('sugestao distinta no mesmo projeto ou igual em projeto diferente e gravada normalmente', () => {
  limparCaixa();
  const cfgA = cfgDe('proj-a');
  const cfgB = cfgDe('proj-b');

  assert.equal(registrar(cfgA, {
    tipo: 'sugestao',
    texto: 'melhorar validacao de configuracao antes da execucao',
    alvo: 'cli',
  }), true);

  assert.equal(registrar(cfgA, {
    tipo: 'sugestao',
    texto: 'adicionar suporte para exportacao em formato json',
    alvo: 'cli',
  }), true);

  assert.equal(registrar(cfgB, {
    tipo: 'sugestao',
    texto: 'melhorar validacao de configuracao antes da execucao rapida',
    alvo: 'cli',
  }), true);

  const lista = listarMelhorias();
  assert.equal(lista.length, 3);
});

test('listarMelhorias marca anteriorInstalacao conforme data em instalado.json', () => {
  limparCaixa();
  const inst = new Date('2026-06-01T12:00:00.000Z').toISOString();
  fs.writeFileSync(path.join(INSTALADO(), 'instalado.json'), JSON.stringify({ quando: inst }));

  const linhaAntes = {
    quando: '2026-06-01T11:00:00.000Z',
    tipo: 'erro',
    projeto: 'proj-a',
    ia: 'claude',
    agente: 'programador',
    kit: '1.0.0',
    texto: 'erro antes da instalacao',
    alvo: 'cli',
  };
  const linhaDepois = {
    quando: '2026-06-01T13:00:00.000Z',
    tipo: 'erro',
    projeto: 'proj-a',
    ia: 'claude',
    agente: 'programador',
    kit: '1.0.0',
    texto: 'erro depois da instalacao',
    alvo: 'cli',
  };
  fs.writeFileSync(
    path.join(INSTALADO(), 'melhorias.jsonl'),
    `${JSON.stringify(linhaAntes)}\n${JSON.stringify(linhaDepois)}\n`,
  );

  const lista = listarMelhorias();
  const antes = lista.find((x) => x.texto === 'erro antes da instalacao');
  const depois = lista.find((x) => x.texto === 'erro depois da instalacao');
  assert.equal(antes?.anteriorInstalacao, true);
  assert.equal(depois?.anteriorInstalacao, false);
});

test('recusa de shell: a chave separa por programa e ignora o cd da frente', () => {
  limparCaixa();
  const cfg = cfgDe('proj-a');
  const texto = 'programador só roda, um por vez e sem juntar com outro: npm test';
  for (const alvo of ['type package.json', 'cd "E:\\a b\\c" && type .prettierrc', 'wsl docker run x']) {
    registrar(cfg, { tipo: 'bloqueio', texto, alvo });
  }
  assert.deepEqual(listarMelhorias().map((g) => g.vezes).sort(), [1, 2]);
});
