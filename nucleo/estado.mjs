// Estado local do projeto (.kit/estado.json, fora do git), compartilhado por todas as IAs e sessões.
// Toda mudança é leitura + escrita sob trava, para uma sessão não apagar o que a outra gravou.
import fs from 'node:fs';
import path from 'node:path';

const VAZIO = { sujo: {}, agentes: {}, rodadas: {}, vereditos: {}, despachos: [], testes: null };
const IGNORAR = 'estado.json\n*.lock\n*.tmp\nfila/\nrelatorio-testes.md\nerros.log\n';
const pasta = (raiz) => path.join(raiz, '.kit');

export function garantirPasta(raiz) {
  fs.mkdirSync(pasta(raiz), { recursive: true });
  const ig = path.join(pasta(raiz), '.gitignore');
  if (!fs.existsSync(ig)) fs.writeFileSync(ig, IGNORAR);
  return pasta(raiz);
}

export function lerEstado(raiz) {
  try {
    return { ...structuredClone(VAZIO), ...JSON.parse(fs.readFileSync(path.join(pasta(raiz), 'estado.json'), 'utf8')) };
  } catch {
    return structuredClone(VAZIO);
  }
}

const dormir = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// Trava por arquivo exclusivo. Trava velha é de processo morto.
export function travar(arquivo, { espera = 5000, velha = 10000 } = {}) {
  const inicio = Date.now();
  for (;;) {
    try {
      fs.closeSync(fs.openSync(arquivo, 'wx'));
      return () => fs.rmSync(arquivo, { force: true });
    } catch (e) {
      // EPERM/EACCES: o Windows devolve isso enquanto outro processo apaga a trava.
      if (!['EEXIST', 'EPERM', 'EACCES'].includes(e.code)) throw e;
      try {
        if (Date.now() - fs.statSync(arquivo).mtimeMs > velha) { fs.rmSync(arquivo, { force: true }); continue; }
      } catch { continue; }
      if (Date.now() - inicio > espera) return null;
      dormir(25);
    }
  }
}

export function atualizar(raiz, mudar) {
  const dir = garantirPasta(raiz);
  const soltar = travar(path.join(dir, 'estado.lock'));
  if (!soltar) throw new Error('estado ocupado por outra sessão');
  try {
    const e = lerEstado(raiz);
    const r = mudar(e);
    const tmp = path.join(dir, `estado.${process.pid}.tmp`);
    fs.writeFileSync(tmp, JSON.stringify(e, null, 2));
    fs.renameSync(tmp, path.join(dir, 'estado.json'));
    return r;
  } finally {
    soltar();
  }
}
