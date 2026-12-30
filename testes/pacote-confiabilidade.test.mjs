import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { montar } from '../nucleo/pacote.mjs';
import { listarTasks } from '../nucleo/tarefas.mjs';
import { projeto } from './apoio.mjs';

// Gera texto com bytes Windows-1252 inválidos em UTF-8 (ex.: "ação" em CP1252).
function cp1252(linhas, prefixo = '// ação ') {
  const linha = `${prefixo}conteúdo válido em latin1\r\n`;
  const texto = Array.from({ length: linhas }, (_, i) => `${i + 1}: ${linha}`).join('');
  return Buffer.from(texto, 'latin1');
}

function gravarAnsi(raiz, rel, linhas) {
  const abs = path.join(raiz, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, cp1252(linhas));
}

function mapaExtenso(qtd = 120) {
  return Array.from({ length: qtd }, (_, i) => `export function funcaoLongaParaOcuparMapa_${i}(parametroAlfa_${i}, parametroBeta_${i}) { return ${i}; }`).join('\n') + '\n';
}

function taskCom(raiz, { arq = 'src/modulo.pas (novo)', ler = 'src/modulo.pas:1-20', extra = '' } = {}) {
  const plano = path.join(raiz, 'docs/planos/teste.md');
  fs.mkdirSync(path.dirname(plano), { recursive: true });
  fs.writeFileSync(plano, `# Plano Teste

### T-099: Testar pacote Windows-1252
- [ ] Concluída
- TIPO: api · DEP: nenhuma · RISCO: dados
- OBJ: garantir decodificação e aviso coerente
- LIB: nenhuma
- ARQ: ${arq}
- LER: ${ler}
- FAZER: 1) conferir bloco
- TESTES: caso
- NUNCA: nada
- PRONTO: \`npm test\` verde
${extra}
`);
  const task = listarTasks({ raiz, docsDir: 'docs' }).find((t) => t.id === 'T-099');
  return task;
}

test('planejador nuvem com arquivos Windows-1252 grandes e mapa extenso recebe # WINDOWS-1252 íntegro e aviso de decodificação', (t) => {
  const p = projeto({
    config: { limites: { pacote: 8000, pacoteNuvem: 32000 } },
    arquivos: { 'src/mapa.mjs': mapaExtenso(180) },
  });
  t.after(p.fim);
  gravarAnsi(p.raiz, 'src/unidade.pas', 120);
  const task = taskCom(p.raiz, {
    arq: 'src/unidade.pas',
    ler: 'src/unidade.pas:1-120 · src/mapa.mjs',
  });

  const texto = montar({ cfg: p.cfg, ia: 'claude', agente: 'planejador', task });

  assert.match(texto, /# WINDOWS-1252 \(/);
  assert.match(texto, /Os trechos no escopo já foram decodificados acima em UTF-8/);
});

test('teto pequeno (limites.pacote: 2200) que corta o bloco não diz "já foram decodificados acima" e orienta FALTA:', (t) => {
  const p = projeto({
    config: { limites: { pacote: 2200 } },
    arquivos: { 'src/mapa.mjs': mapaExtenso(120) },
  });
  t.after(p.fim);
  gravarAnsi(p.raiz, 'src/unidade.pas', 200);
  const task = taskCom(p.raiz, {
    arq: 'src/unidade.pas',
    ler: 'src/unidade.pas:1-200 · src/mapa.mjs',
  });

  const texto = montar({ cfg: p.cfg, ia: 'claude', agente: 'planejador', task });

  assert.doesNotMatch(texto, /já foram decodificados acima/);
  assert.match(texto, /FALTA:/);
});

test('pre vazio com arquivo CP1252 fora de faixa não promete decodificação e orienta FALTA:', (t) => {
  const p = projeto({
    config: { limites: { pacote: 8000, pacoteNuvem: 32000 } },
  });
  t.after(p.fim);
  gravarAnsi(p.raiz, 'src/unidade.pas', 20);
  const task = taskCom(p.raiz, {
    arq: 'src/unidade.pas:500-520',
    ler: 'src/unidade.pas:500-520',
  });

  const texto = montar({ cfg: p.cfg, ia: 'claude', agente: 'planejador', task });

  assert.doesNotMatch(texto, /já foram decodificados acima/);
  assert.match(texto, /FALTA:/);
});

test('ia ollama com limites.pacote 8000 respeita teto 8000 e não sobe para pacoteNuvem', (t) => {
  const p = projeto({
    config: { limites: { pacote: 8000, pacoteNuvem: 32000 } },
    arquivos: {
      'src/mapa1.mjs': mapaExtenso(100),
      'src/mapa2.mjs': mapaExtenso(100),
      'src/mapa3.mjs': mapaExtenso(100),
    },
  });
  t.after(p.fim);
  gravarAnsi(p.raiz, 'src/unidade.pas', 120);
  const task = taskCom(p.raiz, {
    arq: 'src/unidade.pas',
    ler: 'src/unidade.pas:1-120 · src/mapa1.mjs · src/mapa2.mjs · src/mapa3.mjs',
  });

  const texto = montar({ cfg: p.cfg, ia: 'ollama', agente: 'planejador', task });

  assert.match(texto, /pacote cortado aqui \(8000 caracteres\)/);
  assert.doesNotMatch(texto, /pacote cortado aqui \(32000 caracteres\)/);
});

test('agente programador recebe aviso CÓPIA DE SEGURANÇA mencionando .kit/base', (t) => {
  const p = projeto();
  t.after(p.fim);
  const [task] = listarTasks(p.cfg);

  const texto = montar({ cfg: p.cfg, ia: 'claude', agente: 'programador', task });

  assert.match(texto, /CÓPIA DE SEGURANÇA:.*\.kit\/base/);
});
