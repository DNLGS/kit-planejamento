// Estado local do projeto (.kit/estado.json, fora do git), compartilhado por todas as IAs e sessões.
// Toda mudança é leitura + escrita sob trava, para uma sessão não apagar o que a outra gravou.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const VAZIO = { sujo: {}, editou: {}, semBuild: {}, cobrouBuild: {}, build: null, agentes: {}, rodadas: {}, reprocessos: {}, vereditos: {}, despachos: [], testes: null };
const IGNORAR = 'estado.json\n*.lock\n*.tmp\nfila/\nrelatorio-testes.md\nerros.log\npendencias.json\n';
const pasta = (raiz) => path.join(raiz, '.kit');

export function garantirPasta(raiz) {
  fs.mkdirSync(pasta(raiz), { recursive: true });
  const ig = path.join(pasta(raiz), '.gitignore');
  if (!fs.existsSync(ig)) fs.writeFileSync(ig, IGNORAR);
  return pasta(raiz);
}

export const dormir = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

export function lerEstado(raiz) {
  const f = path.join(pasta(raiz), 'estado.json');
  for (let i = 0; i < 5; i++) {
    try {
      return { ...structuredClone(VAZIO), ...JSON.parse(fs.readFileSync(f, 'utf8')) };
    } catch (e) {
      if (e.code === 'ENOENT' || i === 4) return structuredClone(VAZIO);
      dormir(15);
    }
  }
  return structuredClone(VAZIO);
}

// No Windows, renameSync sobre arquivo recém-lido por outra sessão pode falhar com EPERM/EACCES/EBUSY.
function gravarAtomico(dir, alvo, conteudo) {
  const tmp = path.join(dir, `estado.${process.pid}.${Date.now()}.tmp`);
  fs.writeFileSync(tmp, conteudo);
  try {
    for (let i = 0; i < 20; i++) {
      try {
        fs.renameSync(tmp, alvo);
        return;
      } catch (e) {
        if (!['EPERM', 'EACCES', 'EBUSY'].includes(e.code) || i === 19) throw e;
        dormir(25);
      }
    }
  } catch (e) {
    if (!['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e;
    fs.writeFileSync(alvo, conteudo);
  } finally {
    try { fs.rmSync(tmp, { force: true }); } catch { /* já renomeado */ }
  }
}

// Um PID só diz algo na mesma máquina e no mesmo sistema (WSL e contêiner têm outra numeração).
const AQUI = `${process.platform}/${os.hostname()}`;
export const donoAtual = () => ({ pid: process.pid, onde: AQUI, desde: Date.now() });

// Quem segura a trava: { pid, onde, desde }. null = trava sem dono escrito.
export function donoDaTrava(arquivo) {
  try {
    const d = JSON.parse(fs.readFileSync(arquivo, 'utf8'));
    return Number.isInteger(d?.pid) && d.pid > 0 ? d : null;
  } catch {
    return null;
  }
}

function morreu(dono) {
  if (!dono || dono.onde !== AQUI) return false;
  try {
    process.kill(dono.pid, 0);
    return false;
  } catch (e) {
    return e.code === 'ESRCH';
  }
}

// Agente sem fim e ainda no prazo. O local roda num processo só dele: morto no meio (tempo limite do shell), não trabalha mais.
export const emAndamento = (a) => !a.fim && Date.now() - a.inicio < 2 * 3600e3 && !morreu(a.dono);

// "há mais de 9 min" sozinho não diz quem é nem quando acaba.
export function textoDaTrava(arquivo, velha) {
  const d = donoDaTrava(arquivo);
  const quem = d ? ` (PID ${d.pid}, desde ${new Date(d.desde).toLocaleTimeString('pt-BR')})` : '';
  return `${quem}. A trava sai sozinha quando esse processo termina ou, no máximo, ${Math.round(velha / 60e3)} minutos depois de criada: não apague, rode de novo depois.`;
}

// Trava por arquivo exclusivo, com o dono escrito. Dono morto (comando em segundo plano encerrado no meio) ou trava velha: sai.
export function travar(arquivo, { espera = 5000, velha = 10000 } = {}) {
  const inicio = Date.now();
  for (;;) {
    try {
      fs.writeFileSync(arquivo, JSON.stringify(donoAtual()), { flag: 'wx' });
      return () => fs.rmSync(arquivo, { force: true });
    } catch (e) {
      // EPERM/EACCES: o Windows devolve isso enquanto outro processo apaga a trava.
      if (!['EEXIST', 'EPERM', 'EACCES'].includes(e.code)) throw e;
      try {
        if (Date.now() - fs.statSync(arquivo).mtimeMs > velha || morreu(donoDaTrava(arquivo))) { fs.rmSync(arquivo, { force: true }); continue; }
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
    gravarAtomico(dir, path.join(dir, 'estado.json'), JSON.stringify(e, null, 2));
    return r;
  } finally {
    soltar();
  }
}
