// Trava do estado: só um processo grava por vez, mesmo quando o dono anterior termina no meio da conferência.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { projeto } from './apoio.mjs';
import { donoAtual, donoDaTrava, lerEstado, travar } from '../nucleo/estado.mjs';

const usar = (t) => {
  const p = projeto();
  t.after(p.fim);
  const arquivo = path.join(p.raiz, 'x.lock');
  return { ...p, arquivo, escrever: (dono) => fs.writeFileSync(arquivo, JSON.stringify(dono)) };
};
const morto = () => ({ ...donoAtual(), pid: spawnSync(process.execPath, ['-e', ''], { windowsHide: true }).pid });

test('trava: dono que termina enquanto outro a pega não faz apagar a trava do novo dono', (t) => {
  const p = usar(t);
  const antigo = morto();
  const novo = { ...donoAtual(), desde: 1 };
  p.escrever(antigo);
  const matar = process.kill.bind(process);
  // Entre ler o dono e conferir se morreu, ele soltou, terminou, e o novo dono entrou.
  t.mock.method(process, 'kill', (pid, sinal) => {
    if (pid === antigo.pid) p.escrever(novo);
    return matar(pid, sinal);
  });
  assert.equal(travar(p.arquivo, { espera: 100 }), null);
  assert.deepEqual(donoDaTrava(p.arquivo), novo);
});

test('trava: de dono morto ou velha sai, sem deixar arquivo para trás', (t) => {
  const p = usar(t);
  p.escrever(morto());
  const soltar = travar(p.arquivo, { espera: 100 });
  assert.equal(donoDaTrava(p.arquivo).pid, process.pid);
  soltar();
  p.escrever(donoAtual());
  assert.equal(travar(p.arquivo, { espera: 50 }), null);
  const velha = new Date(Date.now() - 60e3);
  fs.utimesSync(p.arquivo, velha, velha);
  travar(p.arquivo, { espera: 100 })();
  assert.deepEqual(fs.readdirSync(p.raiz).filter((f) => f.startsWith('x.lock')), []);
});

test('trava: quem perdeu a trava por demora não apaga a do dono seguinte ao soltar', (t) => {
  const p = usar(t);
  const soltar = travar(p.arquivo);
  const outro = { ...donoAtual(), desde: 1 };
  p.escrever(outro);
  soltar();
  assert.deepEqual(donoDaTrava(p.arquivo), outro);
});

test('trava: retirada abandonada no meio não prende a trava para sempre', (t) => {
  const p = usar(t);
  p.escrever(morto());
  const guarda = `${p.arquivo}.retirar.lock`;
  fs.writeFileSync(guarda, '');
  assert.equal(travar(p.arquivo, { espera: 50 }), null);
  const velha = new Date(Date.now() - 60e3);
  fs.utimesSync(guarda, velha, velha);
  travar(p.arquivo, { espera: 500 })();
  assert.ok(!fs.existsSync(guarda));
});

test('trava: muitos processos curtos gravando juntos não perdem nada', async (t) => {
  const p = usar(t);
  const url = pathToFileURL(path.resolve('nucleo/estado.mjs')).href;
  const codigo = (n) => `import(${JSON.stringify(url)}).then(({atualizar})=>{for(let i=0;i<4;i++)atualizar(${JSON.stringify(p.raiz)},(e)=>{e.sujo['${n}-'+i]=1})})`;
  await Promise.all(Array.from({ length: 16 }, (_, n) => new Promise((ok, erro) => {
    spawn(process.execPath, ['-e', codigo(n)], { stdio: 'inherit', windowsHide: true }).on('exit', (c) => (c ? erro(new Error(`saída ${c}`)) : ok()));
  })));
  assert.equal(Object.keys(lerEstado(p.raiz).sujo).length, 64);
});
