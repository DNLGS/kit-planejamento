// Código que compila e reprova no teste: o kit devolve ao modelo a falha, o teste e a função, e só fica com a versão que falha menos.
// Escolher pelo resultado do teste rende mais do que pedir ao modelo que ache o próprio erro.
import fs from 'node:fs';
import path from 'node:path';
import { barras, ehTeste, lerTexto, relativo } from './caminhos.mjs';
import { acharTs } from './checar.mjs';
import { encaixar, escritor, esvaziar, funcoesDe, semOutras } from './partes.mjs';
import { indexar } from './procurar.mjs';

const VOLTAS = 3; // sem diminuir as falhas
const MAX_VOLTAS = 6;
const INSISTIR = 3; // vezes na mesma função, enquanto a falha mudar
const MAX_SAIDA = 1800;
const MAX_TESTE = 2200;
// Em tokens, o que o teste e a falha acrescentam ao pedido de uma função.
export const FOLGA = 1300;

// Não é defeito do código: mandar o modelo "corrigir" só estraga o que está certo.
const AMBIENTE = /^\[kit\] |ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND|EADDRINUSE|EACCES|P1001|password authentication failed|ERR_MODULE_NOT_FOUND[^\n]*node_modules|is not recognized|não é reconhecido|command not found|No test files found/m;

export const semCor = (s) => String(s).replace(/\x1b\[[\d;]*[A-Za-z]/g, '');
export const ehFalhaDeAmbiente = (saida) => AMBIENTE.test(semCor(saida));

// Quantos testes falharam, no formato de vitest, jest, node --test, pytest, mocha, dotnet e go. null = a saída não diz (nem chegou a rodar).
export function quantasFalhas(saida) {
  const s = semCor(saida);
  const m = s.match(/^\s*Tests:?\s[^\n]*?(\d+) failed/m)
    || s.match(/^\s*[#ℹ] fail (\d+)/m)
    || s.match(/^=.*?(\d+) failed/m)
    || s.match(/^\s*(\d+)\s+failing\b/m)
    || s.match(/\bFailed:\s*(\d+)/m);
  if (m) return Number(m[1]);
  const goFails = s.match(/^--- FAIL:\s/gm);
  return goFails ? goFails.length : null;
}

// Node 22 chamado por outro programa escreve em TAP. Tira o que passou e o grupo que só repete a falha de dentro.
function semPassouNoTap(linhas) {
  if (!linhas.some((l) => /^\s*(not )?ok \d+ - /.test(l))) return linhas;
  const r = [];
  for (let i = 0; i < linhas.length; i++) {
    const [, recuo, nao] = linhas[i].match(/^(\s*)(not )?ok \d+\b/) || [];
    if (recuo === undefined) { if (!/^\s*(# Subtest:|TAP version|\d+\.\.\d+)/.test(linhas[i])) r.push(linhas[i]); continue; }
    // Detalhes do teste: do "---" ao "...", com dois espaços a mais.
    let fim = i;
    if (linhas[i + 1] === `${recuo}  ---`) { fim = linhas.indexOf(`${recuo}  ...`, i); if (fim < 0) fim = linhas.length - 1; }
    const bloco = linhas.slice(i, fim + 1);
    if (nao && !bloco.some((l) => /failureType: 'subtestsFailed'/.test(l))) r.push(...bloco.filter((l) => !/^\s*(---|\.\.\.|duration_ms:.*|type: '.*')$/.test(l)));
    i = fim;
  }
  return r;
}

// Da saída, cada falha em separado, sem a lista do que passou nem a pilha das bibliotecas. Várias juntas misturam defeitos diferentes.
export function falhasDaSaida(saida, max = MAX_SAIDA) {
  const linhas = semPassouNoTap(semCor(saida).split(/\r?\n/)).filter((l) => l.trim() && !/node_modules|node:internal|\(node:|^exit=/.test(l) && !/^\s*[✓✔]|^\s*[⎯─]+(\s*\[\d+\/\d+\])?\s*[⎯─]*$/.test(l));
  const inicio = linhas.findIndex((l) => /\bFAIL\b|AssertionError|\w*Error\b.*:|failing tests|^\s*not ok/.test(l));
  const blocos = [];
  for (const l of linhas.slice(Math.max(0, inicio))) {
    // Vários títulos seguidos são testes com o mesmo erro: um bloco só.
    if (!blocos.length || (/^\s*FAIL\b|^test at |^\s*● |^\s*not ok \d/.test(l) && blocos.at(-1).some((x) => /\w*Error\b/.test(x)))) blocos.push([]);
    blocos.at(-1).push(l);
  }
  return blocos.length ? blocos.map((b) => b.join('\n').slice(0, max)) : [''];
}
export const trechoDaFalha = (saida) => falhasDaSaida(saida)[0];

// Mesma falha, tirando o que muda a cada rodada (hora, id, duração).
const igual = (a, b) => [a, b].map((s) => s.replace(/[\da-f]{8}-[\da-f-]{27}|\d+/gi, '#')).every((s, _, [x]) => s === x);

// Lugares do projeto citados na falha: "arquivo:linha".
function citados(dir, saida) {
  const lugares = [];
  for (const m of semCor(saida).replace(/\bfile:\/\//gi, '').matchAll(/((?:[A-Za-z]:)?[\w@.\\/-]+\.[mc]?[jt]sx?):(\d+)/g)) {
    const bruto = m[1].replace(/^\/+(?=[A-Za-z]:)/, '').replace(/^\/+/, '/');
    const abs = path.resolve(dir, bruto);
    const rel = relativo(dir, abs);
    if (rel && fs.existsSync(abs) && !/(^|\/)node_modules\//.test(barras(rel))) lugares.push({ rel: barras(rel), linha: Number(m[2]) });
  }
  return lugares;
}

function codigoDoTeste(dir, lugares) {
  // A saída cita primeiro o começo do caso; a linha de dentro é a da conferência que falhou.
  const casos = lugares.filter((l) => ehTeste(l.rel)).flatMap((t) => indexar(dir, [t.rel]).filter((i) => i.linha <= t.linha && t.linha <= i.fim).map((caso) => ({ t, caso })));
  const { t, caso } = casos.find((x) => x.caso.id === casos[0].caso.id && x.t.linha > x.caso.linha) || casos[0] || {};
  if (!caso) return '';
  const linhas = caso.corpo.split('\n');
  if (t.linha > caso.linha && linhas[t.linha - caso.linha] !== undefined) linhas[t.linha - caso.linha] += ' // ← FALHOU AQUI';
  // Teste comprido: a parte que falhou é a que interessa.
  while (linhas.join('\n').length > MAX_TESTE && linhas.length > 1) linhas.splice(linhas.at(-1).includes('← FALHOU') ? 0 : linhas.length - 1, 1);
  return `TESTE que falhou, ${t.rel}:\n\`\`\`\n${linhas.join('\n')}\n\`\`\`\n`;
}

// Funções que este agente escreveu ou mudou: só nelas o kit deixa mexer.
function mexidas(dir, arquivos, original) {
  return arquivos.filter((rel) => !ehTeste(rel) && /\.[mc]?[jt]sx?$/i.test(rel)).flatMap((rel) => {
    const abs = path.resolve(dir, rel);
    const ts = acharTs(path.dirname(abs));
    if (!ts || !fs.existsSync(abs)) return [];
    const antes = original(rel);
    return funcoesDe(ts, rel, lerTexto(abs).replace(/\r\n/g, '\n')).filter((f) => !antes.includes(f.texto)).map((f) => ({ ...f, rel, id: `${rel} ${f.dono ? `${f.dono}.` : ''}${f.nome}` }));
  });
}

const NENHUMA = 'nenhuma destas';

// null = o modelo diz que o defeito não está nestas funções. Só pode dizer isso quando há outra falha para olhar.
async function escolher({ candidatas, lugares, falha, teste, perguntar, podeRecusar }) {
  if (candidatas.length === 1 && !podeRecusar) return { funcao: candidatas[0], porque: '' };
  const naPilha = lugares.map((l) => candidatas.find((f) => f.rel === l.rel && f.linha <= l.linha && l.linha <= f.fim)).find(Boolean);
  if (naPilha) return { funcao: naPilha, porque: '' };
  const cada = Math.max(200, Math.min(1200, Math.floor(10000 / candidatas.length)));
  const r = await perguntar([
    { role: 'system', content: 'Você acha o defeito. Responda em JSON.' },
    { role: 'user', content: `${candidatas.map((f) => `### ${f.id}\n${f.texto.slice(0, cada)}`).join('\n\n')}\n\n${teste}SAÍDA DO TESTE:\n${falha}\n\n"porque": o que o teste esperava e o que veio. "funcao": a função que tem de mudar${podeRecusar ? `, ou "${NENHUMA}" se o que falhou não passa por elas` : ''}.` },
  ], { formato: { type: 'object', required: ['porque', 'funcao'], properties: { porque: { type: 'string', maxLength: 300 }, funcao: { type: 'string', enum: [...candidatas.map((f) => f.id), ...(podeRecusar ? [NENHUMA] : [])] } } } });
  let id;
  let porque = '';
  try {
    const parsed = JSON.parse(r.texto);
    id = parsed.funcao;
    porque = String(parsed.porque || '').trim();
  } catch { /* cortada: fica a primeira */ }
  if (id === NENHUMA) return null;
  return { funcao: candidatas.find((f) => f.id === id) || candidatas[0], porque };
}

// O código sem comentário nem espaço: mudar só isso não é tentar de novo.
function soCodigo(ts, rel, texto) {
  try { return ts.createPrinter({ removeComments: true }).printFile(ts.createSourceFile(path.basename(rel), texto, ts.ScriptTarget.Latest)).replace(/\s+/g, ' '); } catch { return texto; }
}

// Sinaliza simplificação suspeita (típica de "calar o teste"): removeu todos os throw ou encolheu função com desvios para um único return literal.
export function simplificacaoSuspeita(antesTexto, depoisTexto) {
  const tinhaThrow = /\bthrow\b/.test(antesTexto);
  const temThrow = /\bthrow\b/.test(depoisTexto);
  if (tinhaThrow && !temThrow) return true;
  const tinhaDesvio = /\b(if|switch|for|while)\b/.test(antesTexto);
  const linhasAntes = antesTexto.split('\n').filter((l) => l.trim()).length;
  const linhasDepois = depoisTexto.split('\n').filter((l) => l.trim()).length;
  return tinhaDesvio && linhasAntes >= 5 && linhasDepois <= 3 && /\breturn\b/.test(depoisTexto) && !/\b(if|switch|for|while)\b/.test(depoisTexto);
}

const parou = (e) => ` (interrompida: ${e.message.slice(0, 200)})`;

// testar() devolve { passou, saida }. original(rel) devolve o texto de antes do agente. Nunca termina pior do que começou.
export async function corrigirPeloTeste({ dir, arquivos, original, baseDe, pedido, perguntar, gravar, testar, log = () => {}, voltas = VOLTAS, pensar = false, guia = '' }) {
  let atual = testar();
  if (atual.passou) return null;
  if (ehFalhaDeAmbiente(atual.saida)) return { passou: false, ambiente: true, resultado: atual, texto: 'CORREÇÃO PELO TESTE: não tentei, a falha é do ambiente ou da trava, não do código' };
  const falhasDe = (r) => (r.passou ? 0 : quantasFalhas(r.saida) ?? Infinity);
  const inicio = falhasDe(atual);
  const mudadas = [];
  const suspeitas = new Set();
  const tentadas = new Set();
  const semSaida = new Set(); // falhas que não são destas funções, ou em que todas já foram tentadas
  const reprovados = new Set();
  let interrompida = '';
  let volta = 0;
  let semAvanco = 0;
  while (!interrompida && semAvanco < voltas && volta < MAX_VOLTAS && !atual.passou) {
    const todas = mexidas(dir, arquivos, original);
    // A falha pode ser de arquivo que a task não tocou: volta sem melhora passa para a próxima da lista.
    const falhas = falhasDaSaida(atual.saida);
    const abertas = falhas.map((_, i) => i).filter((i) => !semSaida.has(i));
    if (!todas.length || !abertas.length) break;
    const qual = abertas[semAvanco % abertas.length];
    let falha = falhas[qual];
    const chave = (f) => `${f.id}|${qual}`;
    const candidatas = todas.filter((f) => !tentadas.has(chave(f)));
    if (!candidatas.length) { semSaida.add(qual); continue; }
    volta++;
    const lugares = citados(dir, falha);
    let teste = codigoDoTeste(dir, lugares);
    let escolha;
    try { escolha = await escolher({ candidatas, lugares, falha, teste, perguntar, podeRecusar: abertas.length > 1 }); } catch (e) { interrompida = parou(e); break; }
    if (!escolha) {
      log(`[local] falha ${qual + 1} de ${falhas.length}: o modelo diz que não é destas funções`);
      semSaida.add(qual);
      continue;
    }
    const { funcao: f, porque } = escolha;
    const diagnostico = porque ? `DIAGNÓSTICO: ${porque}\n` : '';
    const abs = path.resolve(dir, f.rel);
    const bruto = lerTexto(abs);
    const comFim = (x) => (bruto.includes('\r\n') ? x.replace(/\r?\n/g, '\r\n') : x); // quebra de linha do Windows fica como estava
    const { ts, linguagem, tentar } = escritor({ dir, rel: f.rel, perguntar, gravar: (rel, x) => gravar(rel, comFim(x)), semPrefill: Boolean(pensar), guia, log });
    const nomes = todas.filter((x) => x.rel === f.rel).map((x) => x.nome);
    tentadas.add(chave(f));
    let novo = null;
    for (let n = 0; n < INSISTIR; n++) {
      const antes = lerTexto(abs);
      const texto = antes.replace(/\r\n/g, '\n');
      log(`[local] teste falhou (${Number.isFinite(falhasDe(atual)) ? falhasDe(atual) : '?'}): corrigindo ${f.id}${n ? ', a falha mudou' : ''}`);
      reprovados.add(soCodigo(ts(), f.rel, texto));
      let r;
      try {
        const pedir = (conteudo, tarefa) => tentar(
          f,
          `${baseDe(f.rel)}\n\nARQUIVO ATUAL, ${f.rel}:\n\`\`\`${linguagem}\n${conteudo.trimEnd()}\n\`\`\`\n\nPEDIDO\n${semOutras(pedido, f.nome, nomes)}\n\n${tarefa}\n${n === 0 ? diagnostico : ''}${teste}SAÍDA DO TESTE:\n${falha}\n\nESCREVA AGORA só ${f.nome}, inteira, com esta assinatura:\n${f.assinatura}\n\nSiga também o PEDIDO: não basta calar o teste. Não repita o resto do arquivo nem comente a mudança.`,
          (codigo) => {
            const e = encaixar(ts(), f.rel, texto, f, codigo);
            return e.texto && reprovados.has(soCodigo(ts(), f.rel, e.texto)) ? { erro: 'Esse código já reprovou no teste. Releia o que o teste esperava e o que veio, e mude a condição ou o valor.' } : e;
          },
          antes,
          { tentativas: 2 },
        );
        r = await pedir(texto, 'O CÓDIGO COMPILA, MAS REPROVOU NO TESTE. O teste está certo.');
        // Vendo o código errado, modelo pequeno o repete. Sem ele à vista, escreve pelo pedido.
        if (!r.texto && !r.bloqueado) r = await pedir(esvaziar(ts(), f.rel, texto, f), `O código anterior de ${f.nome} reprovou neste teste e foi apagado. Escreva de novo, pelo PEDIDO. O teste está certo.`);
      } catch (e) {
        // Ollama caiu ou o pedido não coube: o arquivo volta ao que era, e vale o que já melhorou.
        interrompida = parou(e);
        novo = null;
        break;
      }
      if (!r.texto) break;
      novo = testar();
      if (!novo.passou) reprovados.add(soCodigo(ts(), f.rel, lerTexto(abs).replace(/\r\n/g, '\n')));
      const outra = falhasDaSaida(novo.saida)[qual] || '';
      // Mudou a falha sem piorar: o modelo está no lugar certo e falta um pedaço.
      if (falhasDe(novo) !== falhasDe(atual) || !Number.isFinite(falhasDe(novo)) || igual(outra, falha)) break;
      falha = outra;
      teste = codigoDoTeste(dir, citados(dir, falha));
    }
    if (novo && falhasDe(novo) < falhasDe(atual)) {
      atual = novo;
      mudadas.push(f.id);
      const atualFunc = funcoesDe(ts(), f.rel, lerTexto(abs).replace(/\r\n/g, '\n')).find((x) => x.nome === f.nome && x.dono === f.dono);
      if (atualFunc && simplificacaoSuspeita(f.texto, atualFunc.texto)) suspeitas.add(f.id);
      semAvanco = 0;
      semSaida.clear();
      tentadas.clear(); // o código mudou: a falha de agora pode ser em outra função, ou na mesma por outro motivo
    } else {
      log(`[local] ${f.id}: a correção não diminuiu as falhas, voltei ao código anterior`);
      semAvanco++;
      if (lerTexto(abs) !== bruto && gravar(f.rel, bruto)) break;
    }
  }
  const de = Number.isFinite(inicio) ? `${inicio} falha(s)` : 'teste falhando';
  const para = atual.passou ? 'passou' : Number.isFinite(falhasDe(atual)) ? `${falhasDe(atual)} falha(s)` : 'continua falhando';
  const alertaSuspeita = suspeitas.size ? ` ⚠️ ATENÇÃO: ${[...suspeitas].join(', ')} perdeu validações/throws — confira com o CONTRATO` : '';
  return { passou: atual.passou, resultado: atual, texto: `CORREÇÃO PELO TESTE: ${de} → ${para}, em ${volta} volta(s)${interrompida}${mudadas.length ? `; mudou ${[...new Set(mudadas)].join(', ')}. Confira essas funções com o CONTRATO: o teste pode não cobrir toda a regra` : ''}${alertaSuspeita}` };
}
