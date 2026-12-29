// Executor local de subagentes via Ollama (/api/chat com tool calling), aplicando todas as travas do kit.
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { especialidades, lerMd, PAPEL_AGENTE } from '../adaptadores/gerar.mjs';
import { ehAnsi, gravarTrocas, lerFaixa, prepararTrocas, separarTrocas } from './ansi.mjs';
import { lerFila } from './aprendizados.mjs';
import { painelAtivo, registrarAtividade } from './atividade.mjs';
import { compilar } from './build.mjs';
import { barras, contarLinhas, ehTeste, lerTexto, relativo, textoDe } from './caminhos.mjs';
import { acharTs, checar, consertarImports, textoDosErros } from './checar.mjs';
import { INSTALADO, lerConfig, lerJson, lerPadrao, PADRAO } from './config.mjs';
import { corrigirPeloTeste, ehFalhaDeAmbiente, FOLGA, quantasFalhas, semCor, trechoDaFalha } from './corrigir.mjs';
import { encerrar, preparar, vincular } from './despacho.mjs';
import { comandosDe, perfilDe, semCorteDeSaida } from './escopo.mjs';
import { donoAtual } from './estado.mjs';
import { antes, depoisDeEditar } from './eventos.mjs';
import { montarGuiaLinguagem } from './guia-linguagem.mjs';
import { arquivosPorPartes, casosDeTeste, encaixar, escreverPorPartes, escreverTestesPorPartes, exportadosNoContrato, funcoesDe, montarBase, restantes } from './partes.mjs';
import { registrar } from './melhorias.mjs';
import { criarPesquisador } from './pesquisa.mjs';
import { procurar } from './procurar.mjs';
import { chamarOpenAI, ehProvedorOpenAI, resolverDestinoLocal, statusOpenAI } from './provedor-local.mjs';
import { ehSegredo } from './seguranca.mjs';
import { acharTask, comandosDoPronto, ehFormatador, ehFormatadorEmMassa, soConfereFormato } from './tarefas.mjs';
import { rodarSuite } from './testes.mjs';

const TEXTOS = path.join(import.meta.dirname, '..', 'textos');
const IGNORAR = new Set(['.git', 'node_modules', '.worktrees', 'dist', 'build', '.next', 'coverage']);
const MAX_SAIDA_TOOL = 12000;
const MAX_SAIDA_SHELL = 6000;
const MAX_RECUSAS = 3;
// Vezes que o modelo pode rodar o mesmo comando sem gravar nada entre elas: o resultado não muda sozinho.
const MAX_MESMO_COMANDO = 2;
// Vezes em que o kit devolve "FEITO" de arquivo que não compila antes de aceitar a resposta.
const MAX_COBRANCAS = 2;
const DESISTIU = /^\W*(FALTA|ESCALAR)\b/;
const RETORNO_VALIDO = /^\W*(FEITO|FALTA|ESCALAR|ACHADO|NÃO ACHEI|VEREDITO|PENDENTES|OK)\b/i;
const MAX_RESPOSTA_PARTE = 2048;
// Correção de função única com <think>: teto mais curto evita loops longos de overthinking no qwen3.5.
const MAX_RESPOSTA_CORRIGIR_PENSANDO = 3072;
const MAX_RESPOSTA_CONVERSA = 4096;
// O pensamento conta no limite da resposta: sem folga, a edição sai cortada no meio.
const MAX_RESPOSTA_PENSANDO = 7168;
// Quem escreve e tem contexto de sobra pode responder mais: arquivo de teste inteiro não cabe em 4096 tokens.
const PARTE_DA_RESPOSTA = 1 / 4;
const MAX_CHAMADAS_CORTADAS = 2;
// Em tokens, o que a pesquisa acrescenta ao pedido.
const FOLGA_PESQUISA = 1000;
const LIMIAR_COMPACTAR = 0.78;
// Quem escreve e chega a esta parte dos passos sem gravar nada para de receber ferramenta de leitura até gravar.
const PARTE_PARA_LER = 2 / 3;
const SO_OLHAM = new Set(['ler_arquivo', 'buscar_texto', 'listar_arquivos', 'pesquisar_internet']);
const BYTE_ANSI = new Map(Array.from({ length: 256 }, (_, i) => [new TextDecoder('windows-1252').decode(Uint8Array.of(i)), i]));

// "compilar" e "testar" do kit têm o próprio limite (9 min): cortar antes daria como falha um build que só é demorado.
export const prazoDoComando = (comando) => (/cli\.mjs["']?\s+(compilar|testar)\b/.test(comando) ? 10 * 60e3 : 120e3);

export function resolverAgenteLocal(nome) {
  const limpo = String(nome || '').trim().toLowerCase();
  if (!limpo) return '';
  if (PAPEL_AGENTE[limpo]) return PAPEL_AGENTE[limpo];
  return limpo;
}

export function papelDoAgenteLocal(agente) {
  const base = perfilDe(agente).base;
  return Object.keys(PAPEL_AGENTE).find((p) => PAPEL_AGENTE[p] === agente)
    || Object.keys(PAPEL_AGENTE).find((p) => PAPEL_AGENTE[p] === base)
    || base;
}

// Texto de cada agente em versão curta (_local), quando há: no contexto pequeno, instrução longa toma o lugar do código.
// O resto usa o texto comum, sem a linha de sugestões sobre o kit, que modelo pequeno só repete.
function textoLocal(nome) {
  const curto = path.join(TEXTOS, 'agentes', '_local', `${nome}.md`);
  if (fs.existsSync(curto)) return fs.readFileSync(curto, 'utf8').trim();
  return lerMd(path.join(TEXTOS, 'agentes', `${nome}.md`)).corpo.replace(/^- O próprio kit atrapalhou.*\n?/gm, '');
}

export function promptSistema(cfg, agente, cli, { raiz = '', task = null } = {}) {
  const perfil = perfilDe(agente);
  const corpo = textoLocal(perfil.base);
  const esp = cfg.ativo ? especialidades(cfg).find((e) => e.nome === agente) : null;
  const guia = ['codigo', 'teste'].includes(perfil.escreve)
    ? montarGuiaLinguagem(cfg, { raiz: raiz || cfg?.raiz, arquivos: task?.escrita || [] })
    : '';
  return [
    corpo,
    esp?.corpo ? `## ESPECIALIDADE\n${esp.corpo}` : '',
    guia ? `## GUIA DA LINGUAGEM\n${guia}` : '',
    /RETORNO/.test(corpo) ? '' : textoLocal('_retorno'),
    perfil.base === 'escriba' ? 'Você não tem ferramentas: FILA e JÁ NO OBSIDIAN são seções do pedido, não arquivos. Responda direto com o RETORNO.' : `## FERRAMENTAS
- Só as da lista. Nunca invente conteúdo de arquivo nem saída de comando.
- escrever_arquivo só cria. Já existe, até o que você acabou de criar → editar_arquivo (ou editar_funcao para trocar uma função/método JS/TS inteiro sem copiar o trecho antigo).
- Resposta com [kit] é recusa: siga o motivo, não repita. Na ${MAX_RECUSAS}ª igual, encerra.
- "Ainda não compila" → corrija antes de seguir.
- No fim o kit confere os arquivos e roda o teste: relate só o que fez.
- Acabou → RETORNO, sem chamar ferramenta.`,
  ].filter(Boolean).join('\n\n').replaceAll('{{KIT}}', cli || 'kit').trim();
}

export function ferramentasDoPerfil(perfil, { internet = false } = {}) {
  // A fila vem inteira no pedido: com ferramenta de leitura, modelo pequeno tenta abrir "FILA DE APRENDIZADOS" como arquivo.
  if (perfil.base === 'escriba') return [];
  // Escopo fechado não busca em pasta: oferecer "." como padrão é convidar para a recusa.
  const umArquivo = perfil.le === 'task' && !perfil.busca;
  const lista = [
    {
      type: 'function',
      function: {
        name: 'ler_arquivo',
        description: 'Lê arquivo com número de linha. Arquivo grande: informe inicio e fim.',
        parameters: {
          type: 'object',
          properties: {
            caminho: { type: 'string', description: 'Caminho relativo à pasta de trabalho.' },
            inicio: { type: 'integer', description: 'Primeira linha.' },
            fim: { type: 'integer', description: 'Última linha.' },
          },
          required: ['caminho'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'buscar_texto',
        description: `Busca texto ou regex${umArquivo ? ' em um arquivo' : ''} e devolve arquivo:linha: trecho.`,
        parameters: {
          type: 'object',
          properties: {
            padrao: { type: 'string', description: 'Texto ou regex.' },
            caminho: { type: 'string', description: umArquivo ? 'Um arquivo de ARQ, LER ou PADRÃO. Pasta é recusada.' : 'Arquivo ou pasta (padrão ".").' },
          },
          required: umArquivo ? ['padrao', 'caminho'] : ['padrao'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'listar_arquivos',
        description: 'Lista arquivos e subpastas.',
        parameters: {
          type: 'object',
          properties: {
            caminho: { type: 'string', description: 'Pasta (padrão ".").' },
          },
        },
      },
    },
  ];

  if (perfil.escreve) {
    lista.push(
      {
        type: 'function',
        function: {
          name: 'editar_arquivo',
          description: 'Troca "antigo" por "novo" em arquivo que já existe.',
          parameters: {
            type: 'object',
            properties: {
              caminho: { type: 'string', description: 'Caminho do arquivo.' },
              antigo: { type: 'string', description: 'Trecho atual, exato e único no arquivo.' },
              novo: { type: 'string', description: 'Trecho novo.' },
            },
            required: ['caminho', 'antigo', 'novo'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'editar_funcao',
          description: 'Substitui uma função ou método inteiro pelo nome em arquivo JS/TS que já existe, sem precisar copiar o código antigo.',
          parameters: {
            type: 'object',
            properties: {
              caminho: { type: 'string', description: 'Caminho do arquivo JS/TS.' },
              funcao: { type: 'string', description: 'Nome exato da função ou método.' },
              classe: { type: 'string', description: 'Nome da classe (opcional, só se houver dois métodos com o mesmo nome).' },
              codigo: { type: 'string', description: 'Código completo da função/método (com assinatura e corpo). Imports novos podem ir antes.' },
            },
            required: ['caminho', 'funcao', 'codigo'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'escrever_arquivo',
          description: 'Cria arquivo novo com o conteúdo completo. Já tem conteúdo: use editar_arquivo.',
          parameters: {
            type: 'object',
            properties: {
              caminho: { type: 'string', description: 'Caminho do arquivo.' },
              conteudo: { type: 'string', description: 'Conteúdo completo.' },
            },
            required: ['caminho', 'conteudo'],
          },
        },
      },
    );
  }

  if (perfil.build || perfil.suite || perfil.shell.length > 0) {
    lista.push({
      type: 'function',
      function: {
        name: 'executar_comando',
        description: 'Roda um comando permitido e devolve código de saída e saída.',
        parameters: {
          type: 'object',
          properties: {
            comando: { type: 'string', description: 'Comando exato.' },
          },
          required: ['comando'],
        },
      },
    });
  }

  if (internet) {
    lista.push({
      type: 'function',
      function: {
        name: 'pesquisar_internet',
        description: 'Consulta a documentação do JavaScript, do Node ou de um pacote do projeto. Use quando não souber como algo funciona, em vez de inventar.',
        parameters: {
          type: 'object',
          properties: {
            pergunta: { type: 'string', description: 'Em inglês, 2 a 8 palavras. Sem nome nem dado do projeto.' },
            modulo: { type: 'string', description: 'Módulo do Node, ex.: fs.' },
            pacote: { type: 'string', description: 'Pacote que já está no package.json.' },
          },
          required: ['pergunta'],
        },
      },
    });
  }

  return lista;
}

// Chamada sem campo obrigatório: a resposta repete o formato inteiro, porque "informe caminho" sozinho o modelo pequeno não resolve.
function camposQueFaltam(tools, nome, args) {
  const p = tools.find((x) => x.function.name === nome)?.function.parameters;
  const faltam = (p?.required || []).filter((c) => args[c] === undefined || args[c] === null);
  if (!faltam.length) return '';
  const modelo = Object.fromEntries(p.required.map((c) => [c, `<${p.properties[c].description}>`]));
  return `ERRO: ${nome} veio sem ${faltam.map((c) => `"${c}"`).join(' e ')}. Nada foi feito. Chame de novo com todos os campos: ${JSON.stringify(modelo)}`;
}

function cortar(texto, max = MAX_SAIDA_TOOL) {
  const s = String(texto ?? '');
  if (s.length <= max) return s;
  return `${s.slice(0, max)}\n… (cortado em ${max} caracteres; leia faixa específica)`;
}

// Faixa numerada que termina em linha inteira e diz de onde continuar, em vez de recusar o pedido maior que o limite.
function mostrarFaixa(abs, ini, fim, total) {
  let texto = lerFaixa(abs, ini, fim);
  if (texto.length > MAX_SAIDA_TOOL) texto = texto.slice(0, Math.max(texto.lastIndexOf('\n', MAX_SAIDA_TOOL), 0) || MAX_SAIDA_TOOL);
  const ultima = ini + texto.split('\n').length - 1;
  return { texto, ultima, resto: ultima < total ? `\n… mostrei ${ini}-${ultima} de ${total} linhas. Precisa do resto → inicio=${ultima + 1}` : '' };
}

function limparPensamento(texto) {
  return String(texto || '').replace(/<think>[\s\S]*?<\/think>\s*/gi, '').trim();
}

// Extrai objetos JSON balanceados soltos em texto com narração antes/depois (ex.: "Vou ler:\n{\"name\":\"ler_arquivo\",...}").
function objetosJsonNoTexto(texto) {
  const blocos = [];
  for (let i = 0; i < texto.length; i++) {
    if (texto[i] !== '{') continue;
    let prof = 0;
    let emStr = false;
    let esc = false;
    for (let j = i; j < texto.length; j++) {
      const c = texto[j];
      if (emStr) {
        if (esc) esc = false;
        else if (c === '\\') esc = true;
        else if (c === '"') emStr = false;
        continue;
      }
      if (c === '"') emStr = true;
      else if (c === '{') prof++;
      else if (c === '}') {
        prof--;
        if (prof === 0) {
          blocos.push(texto.slice(i, j + 1));
          i = j;
          break;
        }
      }
    }
  }
  return blocos;
}

// Alguns modelos (ex.: qwen2.5-coder no Ollama) devolvem a chamada de ferramenta como JSON no content em vez de tool_calls.
export function extrairToolCallsDoTexto(texto, nomesPermitidos) {
  const s = limparPensamento(texto);
  if (!s) return [];
  const blocos = [];
  for (const m of s.matchAll(/<tool_call>\s*([\s\S]*?)\s*<\/tool_call>/gi)) blocos.push(m[1].trim());
  if (!blocos.length) {
    const fenced = [...s.matchAll(/```(?:json)?\s*([\s\S]*?)\s*```/gi)].map((m) => m[1].trim());
    if (fenced.length) blocos.push(...fenced);
    else if (/^\s*[\[{]/.test(s) && /[\]}]\s*$/.test(s)) blocos.push(s);
    else if (/"name"\s*:/.test(s)) blocos.push(...objetosJsonNoTexto(s));
  }
  const saida = [];
  for (const b of blocos) {
    let parsed;
    try { parsed = JSON.parse(b); } catch { continue; }
    const lista = Array.isArray(parsed) ? parsed : [parsed];
    for (const item of lista) {
      if (!item || typeof item !== 'object') continue;
      const fn = item.function && typeof item.function === 'object' ? item.function : item;
      const nome = String(fn.name || '').trim();
      if (!nome || (nomesPermitidos && !nomesPermitidos.has(nome))) continue;
      const args = fn.arguments ?? fn.parameters ?? {};
      saida.push({ function: { name: nome, arguments: args } });
    }
  }
  return saida;
}

function listarRecursivo(base, maxProf = 3, maxItens = 120) {
  const itens = [];
  const andar = (dir, prof) => {
    if (prof > maxProf || itens.length >= maxItens) return;
    let entradas;
    try { entradas = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entradas) {
      if (itens.length >= maxItens) return;
      if (IGNORAR.has(e.name)) continue;
      const abs = path.join(dir, e.name);
      if (ehSegredo(abs)) continue;
      const rel = barras(path.relative(base, abs));
      itens.push(e.isDirectory() ? `${rel}/` : rel);
      if (e.isDirectory()) andar(abs, prof + 1);
    }
  };
  andar(base, 1);
  return itens;
}

function buscarEmCaminho(raiz, alvoAbs, padrao, max = 50) {
  let re;
  try { re = new RegExp(padrao, 'i'); } catch {
    const esc = String(padrao).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    re = new RegExp(esc, 'i');
  }
  const achados = [];
  const escanearArquivo = (abs) => {
    if (achados.length >= max || ehSegredo(abs)) return;
    let buf;
    try { buf = fs.readFileSync(abs); } catch { return; }
    if (buf.length > 512 * 1024 || buf.includes(0)) return;
    const rel = barras(relativo(raiz, abs) ?? abs);
    const linhas = lerTexto(abs).split(/\r?\n/);
    for (let i = 0; i < linhas.length; i++) {
      if (re.test(linhas[i])) {
        achados.push(`${rel}:${i + 1}: ${linhas[i].slice(0, 200)}`);
        if (achados.length >= max) return;
      }
    }
  };
  const andar = (dir) => {
    if (achados.length >= max) return;
    let entradas;
    try { entradas = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entradas) {
      if (achados.length >= max) return;
      if (IGNORAR.has(e.name)) continue;
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) andar(abs);
      else if (e.isFile()) escanearArquivo(abs);
    }
  };
  const st = fs.statSync(alvoAbs);
  if (st.isFile()) escanearArquivo(alvoAbs);
  else if (st.isDirectory()) andar(alvoAbs);
  return achados;
}

// Match tolerante a deslocamento uniforme de recuo e espaços no fim da linha (só quando único e não ambíguo).
function trocarComRecuo(atualNorm, antigoNorm, novoNorm) {
  const linhas = atualNorm.split('\n');
  const alvo = antigoNorm.split('\n');
  if (!alvo.some((l) => l.trim().length >= 6)) return null;
  const recuoDe = (l) => l.match(/^[ \t]*/)[0];
  const deltaDe = (real, pedido) => {
    const r = recuoDe(real);
    const p = recuoDe(pedido);
    if (r === p) return { tipo: 'igual', texto: '' };
    if (r.startsWith(p)) return { tipo: 'poe', texto: r.slice(p.length) };
    if (p.startsWith(r)) return { tipo: 'tira', texto: p.slice(r.length) };
    return null;
  };
  const achados = [];
  for (let i = 0; i <= linhas.length - alvo.length; i++) {
    let delta = null;
    let ok = true;
    for (let j = 0; j < alvo.length; j++) {
      if (linhas[i + j].trim() !== alvo[j].trim()) { ok = false; break; }
      if (!alvo[j].trim()) continue;
      const d = deltaDe(linhas[i + j], alvo[j]);
      if (!d) { ok = false; break; }
      if (!delta) delta = d;
      else if (delta.tipo !== d.tipo || delta.texto !== d.texto) { ok = false; break; }
    }
    if (ok && delta) achados.push({ i, delta });
  }
  if (achados.length !== 1) return null;
  const { i, delta } = achados[0];
  const ajustado = novoNorm.split('\n').map((l) => {
    if (!l.trim() || delta.tipo === 'igual') return l;
    if (delta.tipo === 'poe') return delta.texto + l;
    return l.startsWith(delta.texto) ? l.slice(delta.texto.length) : l;
  });
  return [...linhas.slice(0, i), ...ajustado, ...linhas.slice(i + alvo.length)].join('\n');
}

// Mostra o ponto do arquivo mais parecido com o trecho pedido: o modelo local costuma errar só recuo ou uma linha.
function maisParecido(atual, antigo) {
  const linhas = atual.split('\n');
  const alvo = antigo.split('\n').map((l) => l.trim());
  let melhor = { pontos: 0, i: 0 };
  for (let i = 0; i < linhas.length; i++) {
    const pontos = alvo.reduce((s, l, j) => s + (l.length > 3 && linhas[i + j]?.trim() === l ? 1 : 0), 0);
    if (pontos > melhor.pontos) melhor = { pontos, i };
  }
  if (!melhor.pontos) return '';
  const fim = Math.min(linhas.length, melhor.i + Math.min(alvo.length, 40));
  return `\nTrecho mais parecido, linhas ${melhor.i + 1}-${fim} (copie daqui, com o recuo):\n${linhas.slice(melhor.i, fim).join('\n')}`;
}

function salvarMantendoCodificacao(abs, textoNovo) {
  if (fs.existsSync(abs) && ehAnsi(abs)) {
    const bytes = Buffer.from(Array.from(textoNovo, (c) => {
      if (!BYTE_ANSI.has(c)) throw new Error(`caractere "${c}" não existe em Windows-1252`);
      return BYTE_ANSI.get(c);
    }));
    fs.writeFileSync(abs, bytes);
    return;
  }
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, textoNovo, 'utf8');
}

const lerSeHouver = (abs) => (fs.existsSync(abs) ? fs.readFileSync(abs) : null);

// Guarda o arquivo de antes da primeira gravação: é daí que sai a lista do que mudou, não do relato do modelo.
function gravar(ctx, abs, escrever) {
  if (!ctx.originais.has(abs)) ctx.originais.set(abs, lerSeHouver(abs));
  escrever();
  return depoisDeEditar(abs, ctx.agenteId);
}

const alterados = (ctx) => [...ctx.originais].filter(([abs, antigo]) => {
  const atual = lerSeHouver(abs);
  return antigo === null ? atual !== null : !atual?.equals(antigo);
}).map(([abs]) => abs);

function depoisDeGravar(ctx, abs, aviso) {
  const { erros, mudou } = consertarImports(ctx.dir, abs, {
    gravar: (texto) => gravar(ctx, abs, () => salvarMantendoCodificacao(abs, texto)),
    conferir: () => checar(ctx.dir, abs) || [],
  });
  return `${aviso ? ` [kit] ${aviso}` : ''}${mudou ? ' O kit acertou os imports.' : ''}${erros.length ? `\nAinda não compila. Corrija só estas linhas com editar_arquivo:\n${textoDosErros(erros)}` : ''}`;
}

const naoCompila = (ctx) => alterados(ctx).map((abs) => ({ rel: relativo(ctx.dir, abs) ?? abs, erros: checar(ctx.dir, abs) || [] })).filter((x) => x.erros.length);

// Mesma ferramenta, mesmo alvo e mesmo motivo = mesma recusa, ainda que o conteúdo a gravar mude.
function chaveDaChamada(nome, rawArgs, motivo) {
  let a = rawArgs;
  if (typeof a === 'string') { try { a = JSON.parse(a); } catch { a = {}; } }
  return JSON.stringify([nome, a?.caminho ?? a?.comando ?? '', motivo]);
}

const travar = ({ cfg, agente, agenteId, dir, cli, jaRegistrados }, extra) => antes({ cfg, ia: 'ollama', agenteId, agente, sub: Boolean(cfg.ativo), dir, cli, jaRegistrados, ...extra });

// Edição que o orquestrador já escreveu não passa pelo modelo: ele erra ao copiar. Todos os arquivos ou nenhum.
function aplicarProntas(ctx, prontas) {
  const pedidos = prontas.map(({ caminho, trocas }) => {
    const abs = path.resolve(ctx.dir, caminho);
    const bloqueio = travar(ctx, { acao: 'editar', caminho: abs });
    if (bloqueio) throw new Error(bloqueio);
    if (!fs.existsSync(abs)) throw new Error(`${caminho} não existe`);
    try { return prepararTrocas(abs, trocas); } catch (e) { throw new Error(`${caminho}: ${e.message}`); }
  });
  for (const p of pedidos) gravar(ctx, p.arquivo, () => gravarTrocas(p));
  return prontas.map(({ caminho, trocas }) => `${caminho} (${trocas.length} trecho${trocas.length > 1 ? 's' : ''})`).join(' · ');
}

// O que o kit viu, para o orquestrador não depender do relato do modelo. "motivo" preenchido desmente um FEITO.
// Teste só desta task, tirado do PRONTO: a suíte inteira é do verificador.
function comandosDeTeste({ cfg }, task) {
  const suite = [cfg.comandos.test, cfg.comandos.testReport].map((c) => c?.trim());
  return comandosDoPronto(task).livres.filter((c) => !suite.includes(c) && !ehFormatador(c) && !ehFormatadorEmMassa(c, cfg) && /test|jest|spec/i.test(c)).slice(0, 2);
}

function rodarTestes(ctx, task) {
  const feitos = comandosDeTeste(ctx, task).map((comando) => {
    const saida = executarFerramenta(ctx, 'executar_comando', { comando });
    return { comando, saida, passou: saida.startsWith('exit=0\n') };
  });
  return { feitos, passou: feitos.every((f) => f.passou), saida: feitos.filter((f) => !f.passou).map((f) => f.saida).join('\n') };
}

// Formatação reprovada é do orquestrador (FORMATAR), não defeito do código: não entra na correção pelo teste.
function conferirFormato(ctx, task, arquivos) {
  const linhas = [];
  const formatar = new Set();
  for (const comando of comandosDoPronto(task).livres.filter((c) => soConfereFormato(c) && !ehFormatadorEmMassa(c, ctx.cfg))) {
    const saida = barras(executarFerramenta(ctx, 'executar_comando', { comando }));
    const ruins = arquivos.filter((a) => saida.split(/[\s'"]+/).includes(a));
    if (saida.startsWith('exit=0\n')) linhas.push(`- \`${comando}\`: passou`);
    else if (saida.startsWith('exit=1\n') && ruins.length) {
      linhas.push(`- \`${comando}\`: só a formatação reprovou`);
      for (const a of ruins) formatar.add(a);
    } else linhas.push(`- \`${comando}\`: não conferiu a formatação\n${saida.slice(-600)}`);
  }
  if (formatar.size) linhas.push(`FORMATAR: ${[...formatar].join(' · ')}`);
  return linhas;
}

// Import de arquivo de ARQ que outra delegação ainda vai criar: na edição pronta, é ordem de trabalho, não defeito dela.
function faltaNascer(ctx, task, { rel, erros }) {
  const nomes = erros.map((e) => (e.codigo === 2307 ? e.texto.match(/['"]([^'"]+)['"]/)?.[1] : null));
  if (!nomes.length || nomes.some((n) => !n?.startsWith('.'))) return null;
  const semExt = (p) => barras(p).replace(/\.[mc]?[jt]sx?$/i, '');
  const achados = nomes.map((n) => (task?.escrita || []).find((a) => semExt(a.caminho) === semExt(path.join(path.dirname(rel), n)) && !fs.existsSync(path.resolve(ctx.dir, a.caminho))));
  return achados.every(Boolean) ? [...new Set(achados.map((a) => a.caminho))] : null;
}

function conferirTrabalho(ctx, task, base, testePronto = null, { pronta = false } = {}) {
  const arquivos = alterados(ctx);
  const rel = (abs) => relativo(ctx.dir, abs) ?? abs;
  let testou = false;
  const linhas = [`- alterados: ${arquivos.map(rel).join(' · ') || 'nenhum arquivo'}`];
  let motivo = arquivos.length ? '' : 'nenhum arquivo foi alterado';
  const todos = naoCompila(ctx);
  const nascer = pronta ? new Map(todos.map((q) => [q, faltaNascer(ctx, task, q)]).filter(([, f]) => f)) : new Map();
  const quebrados = todos.filter((q) => !nascer.has(q));
  for (const q of quebrados) linhas.push(`- não compila: ${q.rel}\n${textoDosErros(q.erros)}`);
  for (const [q, faltam] of nascer) linhas.push(`- aviso: ${q.rel} importa ${faltam.join(', ')}, de ARQ, que ainda não existe`);
  const semConferencia = arquivos.filter((abs) => checar(ctx.dir, abs) === null).map(rel);
  if (semConferencia.length) linhas.push(`- o kit não sabe conferir a sintaxe de: ${semConferencia.join(' · ')}`);
  let teste = null;
  if (quebrados.length) {
    motivo = `${quebrados.map((q) => q.rel).join(', ')} não compila`;
    linhas.push('- testes: não rodei, porque não compila');
  } else if (nascer.size) {
    linhas.push('- testes: não rodei; crie antes o arquivo que falta');
  } else if (arquivos.length) {
    teste = testePronto || rodarTestes(ctx, task);
    const { feitos } = teste;
    testou = feitos.length > 0;
    for (const { comando, saida, passou } of feitos) {
      linhas.push(`- \`${comando}\`: ${passou ? 'passou' : `falhou${base === 'testador' ? ' (antes do código, é o esperado: confira se é pelo motivo certo)' : ''}\n${saida.slice(-1500)}`}`);
      if (!passou && base !== 'testador') motivo = `\`${comando}\` falhou`;
    }
    if (!feitos.length) linhas.push('- testes: PRONTO não tem comando de teste só desta task; rode a suíte');
    linhas.push(...conferirFormato(ctx, task, [...new Set([...arquivos.map(rel), ...(task?.escrita || []).map((a) => a.caminho)].map(barras))]));
  }
  return { motivo, testou, teste, compila: arquivos.length > 0 && !quebrados.length, texto: `CONFERIDO PELO KIT (vale mais que o relato)\n${linhas.join('\n')}` };
}

function executarFerramenta(ctx, nome, rawArgs) {
  let args = rawArgs;
  if (typeof args === 'string') {
    try { args = JSON.parse(args); } catch { return `ERRO: argumentos JSON inválidos para ${nome}`; }
  }
  args = args && typeof args === 'object' ? args : {};
  const { dir } = ctx;
  const travas = (extra) => travar(ctx, extra);

  if (nome === 'ler_arquivo') {
    const caminho = String(args.caminho || '').trim();
    if (!caminho) return 'ERRO: informe "caminho"';
    const ini = Number.isInteger(Number(args.inicio)) && Number(args.inicio) > 0 ? Number(args.inicio) : undefined;
    let fim = Number.isInteger(Number(args.fim)) && Number(args.fim) > 0 ? Number(args.fim) : undefined;
    const abs = path.resolve(dir, caminho);
    const total = contarLinhas(abs) ?? 0;
    // Pediu 321 com limite de 300: o modelo pequeno repete a recusa até ser encerrado. Aqui a faixa encolhe; as outras travas valem iguais.
    const max = ctx.cfg.ativo ? ctx.cfg.limites.linhasPorLeitura : Infinity;
    const primeira = ini || 1;
    const encolheu = Math.min(fim || total, total) - primeira + 1 > max;
    if (encolheu) fim = primeira + max - 1;
    const faixa = ini || fim ? { ini: primeira, qtd: fim ? Math.max(1, fim - primeira + 1) : undefined } : undefined;
    const bloqueio = travas({ acao: 'ler', caminho: abs, faixa });
    if (bloqueio) return `[kit] ${bloqueio}`;
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return `ERRO: arquivo não encontrado: ${caminho}`;
    if (total && primeira > total) return `ERRO: ${caminho} tem só ${total} linhas`;
    const pedida = Math.min(fim || total, total);
    const r = mostrarFaixa(abs, primeira, fim || Infinity, total);
    return `${r.texto}${encolheu || r.ultima < pedida ? r.resto : ''}`;
  }

  if (nome === 'buscar_texto') {
    const padrao = String(args.padrao || '').trim();
    const caminho = String(args.caminho || '.').trim();
    if (!padrao) return 'ERRO: informe "padrao"';
    const abs = path.resolve(dir, caminho);
    const bloqueio = travas({ acao: 'buscar', caminho: abs });
    if (bloqueio) return `[kit] ${bloqueio}`;
    if (!fs.existsSync(abs)) return `ERRO: caminho não encontrado: ${caminho}`;
    const r = buscarEmCaminho(dir, abs, padrao);
    return r.length ? cortar(r.join('\n')) : 'Nenhuma ocorrência encontrada.';
  }

  if (nome === 'listar_arquivos') {
    const caminho = String(args.caminho || '.').trim();
    const abs = path.resolve(dir, caminho);
    const bloqueio = travas({ acao: 'listar', caminho: abs });
    if (bloqueio) return `[kit] ${bloqueio}`;
    if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) return `ERRO: pasta não encontrada: ${caminho}`;
    const r = listarRecursivo(abs);
    return r.length ? r.join('\n') : '(pasta vazia)';
  }

  if (nome === 'editar_arquivo') {
    const caminho = String(args.caminho || '').trim();
    const antigo = String(args.antigo ?? '');
    const novo = String(args.novo ?? '');
    if (!caminho || !antigo) return 'ERRO: informe "caminho" e "antigo"';
    const abs = path.resolve(dir, caminho);
    const bloqueio = travas({ acao: 'editar', caminho: abs });
    if (bloqueio) return `[kit] ${bloqueio}`;
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return `ERRO: arquivo não encontrado: ${caminho}`;
    const atual = lerTexto(abs);
    const norm = (s) => s.replace(/\r\n/g, '\n');
    const cr = atual.includes('\r\n');
    const atualNorm = norm(atual);
    const antigoNorm = norm(antigo);
    const primeiro = atualNorm.indexOf(antigoNorm);
    let atualizado;
    let ajustouRecuo = false;
    if (primeiro >= 0) {
      if (atualNorm.indexOf(antigoNorm, primeiro + 1) >= 0) return `ERRO: trecho "antigo" aparece mais de uma vez em ${caminho}. Inclua mais linhas de contexto.`;
      atualizado = atualNorm.slice(0, primeiro) + norm(novo) + atualNorm.slice(primeiro + antigoNorm.length);
    } else {
      atualizado = trocarComRecuo(atualNorm, antigoNorm, norm(novo));
      if (atualizado === null) return cortar(`ERRO: trecho "antigo" não encontrado em ${caminho}. ${maisParecido(atualNorm, antigoNorm) || 'Busque um termo dele com buscar_texto, leia só a faixa achada (inicio e fim) e copie o trecho exato.'}`);
      ajustouRecuo = true;
    }
    const final = cr ? atualizado.replace(/\n/g, '\r\n') : atualizado;
    const aviso = gravar(ctx, abs, () => salvarMantendoCodificacao(abs, final));
    return `OK: ${caminho} atualizado${ajustouRecuo ? ' (recuo ajustado)' : ''}.${depoisDeGravar(ctx, abs, aviso)}`;
  }

  if (nome === 'editar_funcao') {
    const caminho = String(args.caminho || '').trim();
    const funcao = String(args.funcao || '').trim();
    const classe = String(args.classe || '').trim();
    const codigo = String(args.codigo ?? '').trim();
    if (!caminho || !funcao || !codigo) return 'ERRO: informe "caminho", "funcao" e "codigo"';
    const abs = path.resolve(dir, caminho);
    const bloqueio = travas({ acao: 'editar', caminho: abs });
    if (bloqueio) return `[kit] ${bloqueio}`;
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return `ERRO: arquivo não encontrado: ${caminho}`;
    const ts = acharTs(path.dirname(abs));
    if (!ts || !/\.[mc]?[jt]sx?$/i.test(caminho)) return `ERRO: editar_funcao só vale para JS/TS em projeto com TypeScript. Use editar_arquivo.`;
    const atual = lerTexto(abs);
    const cr = atual.includes('\r\n');
    const atualNorm = atual.replace(/\r\n/g, '\n');
    const lista = funcoesDe(ts, caminho, atualNorm);
    const achadas = lista.filter((f) => f.nome === funcao && (!classe || f.dono === classe));
    if (!achadas.length) {
      const disponiveis = lista.map((f) => (f.dono ? `${f.dono}.${f.nome}` : f.nome)).slice(0, 25).join(', ');
      return `ERRO: função "${classe ? `${classe}.` : ''}${funcao}" não encontrada em ${caminho}.${disponiveis ? ` Funções existentes: ${disponiveis}` : ''}`;
    }
    if (achadas.length > 1) return `ERRO: mais de uma função chamada "${funcao}" em ${caminho}: ${achadas.map((f) => `${f.dono || '(raiz)'}.${f.nome}`).join(', ')}. Informe "classe".`;
    const r = encaixar(ts, caminho, atualNorm, achadas[0], codigo);
    if (!r.texto) return `ERRO: ${r.erro}`;
    const final = cr ? r.texto.replace(/\n/g, '\r\n') : r.texto;
    const aviso = gravar(ctx, abs, () => salvarMantendoCodificacao(abs, final));
    return `OK: ${caminho} (${achadas[0].dono ? `${achadas[0].dono}.` : ''}${funcao}) atualizado.${depoisDeGravar(ctx, abs, aviso)}`;
  }

  if (nome === 'escrever_arquivo') {
    const caminho = String(args.caminho || '').trim();
    const conteudo = String(args.conteudo ?? '');
    if (!caminho) return 'ERRO: informe "caminho"';
    const abs = path.resolve(dir, caminho);
    const bloqueio = travas({ acao: 'criar', caminho: abs });
    if (bloqueio) return `[kit] ${bloqueio}`;
    const aviso = gravar(ctx, abs, () => salvarMantendoCodificacao(abs, conteudo));
    return `OK: ${caminho} gravado.${depoisDeGravar(ctx, abs, aviso)}`;
  }

  if (nome === 'executar_comando') {
    const pedido = String(args.comando || '').trim();
    if (!pedido) return 'ERRO: informe "comando"';
    const bloqueio = travas({ acao: 'shell', comando: pedido });
    if (bloqueio) return `[kit] ${bloqueio}`;
    // Com "| tail" no fim, a saída é 0 mesmo com o teste falhando: roda sem ele, que o corte já é feito abaixo.
    const comando = semCorteDeSaida(pedido);
    // Com a variável herdada, um "node --test" dentro de outro sai com 0 mesmo falhando.
    const { NODE_TEST_CONTEXT: _, ...env } = process.env;
    const r = spawnSync(comando, { cwd: dir, env, shell: true, encoding: 'utf8', timeout: ctx.prazo || prazoDoComando(comando), maxBuffer: 10e6, windowsHide: true });
    const saida = `${r.stdout || ''}${r.stderr ? `\n${r.stderr}` : ''}${r.error ? `\n${r.error.message}` : ''}`.trim();
    const trecho = saida.length > MAX_SAIDA_SHELL ? `… (primeiras linhas omitidas)\n${saida.slice(-MAX_SAIDA_SHELL)}` : saida;
    return `exit=${r.status ?? 1}\n${trecho || '(sem saída)'}`;
  }

  return `ERRO: ferramenta desconhecida: ${nome}`;
}

export async function listarModelosOllama(url = 'http://127.0.0.1:11434', { fetchFn = fetch, timeoutMs = 5000 } = {}) {
  const base = String(url || 'http://127.0.0.1:11434').replace(/\/+$/, '');
  const res = await fetchFn(`${base}/api/tags`, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`Ollama respondeu HTTP ${res.status}`);
  const dados = await res.json();
  return (dados.models || []).map((m) => ({
    nome: m.name,
    tamanhoGb: m.size ? +(m.size / 1e9).toFixed(2) : null,
    parametros: m.details?.parameter_size || '',
    quantizacao: m.details?.quantization_level || '',
  }));
}

export async function statusOllama(url = 'http://127.0.0.1:11434', { fetchFn = fetch, timeoutMs = 5000 } = {}) {
  const base = String(url || 'http://127.0.0.1:11434').replace(/\/+$/, '');
  try {
    const modelos = await listarModelosOllama(base, { fetchFn, timeoutMs });
    let carregados = [];
    try {
      const ps = await fetchFn(`${base}/api/ps`, { signal: AbortSignal.timeout(timeoutMs) });
      if (ps.ok) {
        const d = await ps.json();
        carregados = (d.models || []).map((m) => ({
          nome: m.name,
          vramGb: m.size_vram ? +(m.size_vram / 1e9).toFixed(2) : 0,
          totalGb: m.size ? +(m.size / 1e9).toFixed(2) : 0,
        }));
      }
    } catch { /* opcional */ }
    return { online: true, url: base, modelos, carregados };
  } catch (e) {
    return { online: false, url: base, erro: e.message, modelos: [], carregados: [] };
  }
}

export const modeloDoPapel = (local, papel, agente = PAPEL_AGENTE[papel]) => local.modelosPorPapel?.[papel] || local.modelosPorPapel?.[agente] || local.modelo || PADRAO.local.modelo;

export const usaLocal = (cfg) => Boolean(cfg?.local?.ativo && cfg.local.papeis?.length);

const nestaMaquina = (url) => { try { return ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname); } catch { return false; } };

function variaveisDoRegistro() {
  const ps = "[Console]::OutputEncoding=[Text.Encoding]::UTF8; $v=@{}; foreach($e in 'Machine','User'){[Environment]::GetEnvironmentVariables($e).GetEnumerator()|Where-Object{$_.Key -like 'OLLAMA_*'}|ForEach-Object{$v[$_.Key]=$_.Value}}; $v|ConvertTo-Json -Compress";
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { encoding: 'utf8', timeout: 15000, windowsHide: true });
  try { return JSON.parse(r.stdout) || {}; } catch { return {}; }
}

// O programa herda as variáveis de quando foi aberto: OLLAMA_MODELS criada depois só está no registro do Windows,
// e sem ela o servidor sobe sem nenhum modelo. O que já está no ambiente tem prioridade.
export function ambienteDoOllama(url, { env = process.env, registro = process.platform === 'win32' ? variaveisDoRegistro : () => ({}) } = {}) {
  return { ...registro(), ...env, OLLAMA_HOST: new URL(url).host };
}

// Fica no ar depois que o kit termina, como o aplicativo do Ollama faria. Devolve função que diz o erro ao abrir, se houve.
function abrirOllama(url) {
  let erro = '';
  const p = spawn('ollama', ['serve'], { detached: true, stdio: 'ignore', windowsHide: true, env: ambienteDoOllama(url) });
  p.on('error', (e) => { erro = e.code === 'ENOENT' ? 'comando "ollama" não encontrado no PATH' : e.message; });
  p.unref();
  return () => erro;
}

const comTag = (m) => (String(m).includes(':') ? String(m) : `${m}:latest`);
const temModelo = (st, modelo) => st.modelos.some((m) => comTag(m.nome) === comTag(modelo));

// Modelos da config que rodam no Ollama e que o servidor não tem. Modelos roteados a provedor OpenAI ficam fora desta checagem.
export function modelosAusentes(cfg, st) {
  if (!Array.isArray(st.modelos)) return [];
  const local = cfg?.local || {};
  const papeisAtivos = Array.isArray(local.papeis) ? local.papeis : null;
  const candidatos = [];
  if (papeisAtivos) {
    for (const p of papeisAtivos) candidatos.push(modeloDoPapel(local, p));
  } else {
    if (local.modelo) candidatos.push(local.modelo);
    for (const v of Object.values(local.modelosPorPapel || {})) if (v) candidatos.push(v);
  }
  const doOllama = [...new Set(candidatos)]
    .map((m) => resolverDestinoLocal(local, m))
    .filter((d) => d.provedor === 'ollama' && d.modelo)
    .map((d) => d.modelo);
  return [...new Set(doOllama)].filter((m) => !temModelo(st, m));
}

// No ar não basta: sem o modelo configurado, todo agente local falha ou cai no fallback sem ninguém notar.
function noAr(cfg, st, texto) {
  const faltam = modelosAusentes(cfg, st);
  if (!faltam.length) return { ok: true, texto };
  const nome = faltam.join(', ');
  const resto = st.modelos.length
    ? `Instalados: ${st.modelos.map((m) => m.nome).join(', ')}. Baixe com "ollama pull ${faltam[0]}" ou troque com "local modelo <m>"`
    : 'A lista veio vazia: ele deve ter subido sem a variável OLLAMA_MODELS. Feche o Ollama e rode de novo, ou baixe o modelo';
  const { fallback } = cfg.local;
  if (fallback && temModelo(st, fallback)) return { ok: true, texto: `${texto}\nAVISO: falta o modelo ${nome}; vai usar o fallback ${fallback}. ${resto}.` };
  return { ok: false, texto: `${texto}\nFalta o modelo ${nome}. ${resto}.` };
}

// Agrupa os destinos realmente usados pelos papéis ativos em local.papeis.
export function destinosAtivos(cfg) {
  const local = cfg?.local || {};
  const mapa = new Map();
  for (const p of local.papeis || []) {
    const d = resolverDestinoLocal(local, modeloDoPapel(local, p));
    const k = `${d.nomeProvedor}|${d.provedor}|${d.url}`;
    if (!mapa.has(k)) mapa.set(k, { ...d, papeis: [], modelos: [] });
    const g = mapa.get(k);
    g.papeis.push(p);
    if (d.modelo && !g.modelos.includes(d.modelo)) g.modelos.push(d.modelo);
  }
  return [...mapa.values()];
}

export async function statusLocal(cfg, op = {}) {
  const url = cfg?.local?.url || 'http://127.0.0.1:11434';
  return ehProvedorOpenAI(cfg?.local) ? statusOpenAI(url, { ...op, localCfg: cfg.local }) : statusOllama(url, op);
}

// Ollama parado com local.ativo mandaria tudo para a nuvem sem aviso: liga e espera responder. Não ligou → quem chamou não deve seguir.
export async function ligarOllama(cfg, { status = null, abrir = abrirOllama, esperaMs = 45000, intervaloMs = 1000 } = {}) {
  if (!usaLocal(cfg)) return { ok: true, texto: 'Agente local desativado: nada a ligar.' };
  const destinos = destinosAtivos(cfg);
  const avisos = [];
  let precisaOllama = false;

  for (const d of destinos) {
    if (d.provedor === 'ollama') { precisaOllama = true; continue; }
    if (d.apiKeyEnv && !process.env[d.apiKeyEnv]) {
      return { ok: false, texto: `Provedor "${d.nomeProvedor || 'openai'}" (${d.url}) exige a variável de ambiente ${d.apiKeyEnv}, que não está definida.` };
    }
    const st = await (status ? status(d.url, { timeoutMs: 4000 }) : statusOpenAI(d.url, { timeoutMs: 4000, localCfg: d }));
    if (!st.online) {
      return { ok: false, texto: `Provedor "${d.nomeProvedor || 'openai'}" (${d.url}) não respondeu: ${st.erro}. Verifique a conexão/servidor e rode de novo.` };
    }
    avisos.push(`${d.nomeProvedor ? `Provedor ${d.nomeProvedor}` : 'Servidor OpenAI-compatible'} no ar (${d.url}; ${d.papeis.join(', ')}).`);
  }

  if (!precisaOllama) return { ok: true, texto: avisos.join('\n') || 'Provedor local pronto.' };

  const url = String(cfg.local.url || 'http://127.0.0.1:11434');
  const consultar = status || statusOllama;
  const no = await consultar(url, { timeoutMs: 3000 });
  if (no.online) {
    const r = noAr(cfg, no, `Ollama no ar (${url}).`);
    return { ...r, texto: [...avisos, r.texto].join('\n') };
  }
  const falhou = (motivo) => ({ ok: false, texto: `Ollama não responde em ${url} e local.ativo está ligado: ${motivo}. Inicie o Ollama e rode de novo, ou desligue local.ativo para usar só a nuvem.` });
  if (!nestaMaquina(url)) return falhou('o endereço é de outra máquina, o kit não liga');
  let erroAoAbrir;
  try { erroAoAbrir = abrir(url); } catch (e) { return falhou(e.message); }
  const fim = Date.now() + esperaMs;
  do {
    await new Promise((r) => { setTimeout(r, intervaloMs); });
    const agora = await consultar(url, { timeoutMs: 3000 });
    if (agora.online) {
      const r = noAr(cfg, agora, `Ollama estava parado: ligado pelo kit (${url}).`);
      return { ligou: true, ...r, texto: [...avisos, r.texto].join('\n') };
    }
    const erro = erroAoAbrir?.();
    if (erro) return falhou(erro);
  } while (Date.now() < fim);
  return falhou(`"ollama serve" não respondeu em ${Math.round(esperaMs / 1000)} s`);
}

// O fetch do Node desiste após 300 s sem cabeçalho ou sem dados, e modelo em offload demora mais que isso: aqui só vale o signal (timeoutMs).
// Quando onLinha é informado (painel ao vivo), lê o NDJSON linha a linha e monta exatamente o mesmo objeto final que stream:false.
export function postarSemTeto(url, { method = 'POST', headers = {}, body = '', signal, onLinha = null } = {}) {
  return new Promise((ok, falha) => {
    const req = (url.startsWith('https:') ? https : http).request(url, { method, headers: { ...headers, 'content-length': Buffer.byteLength(body) }, signal }, async (res) => {
      try {
        const sucesso = res.statusCode >= 200 && res.statusCode < 300;
        if (onLinha && sucesso) {
          let sobra = '';
          let ultimo = {};
          let role = 'assistant';
          let content = '';
          let thinking = '';
          const toolCalls = [];
          const processarLinha = (l) => {
            const limpa = l.trim();
            if (!limpa) return;
            let pedaco;
            try { pedaco = JSON.parse(limpa); } catch { return; }
            ultimo = pedaco;
            const m = pedaco.message || {};
            if (m.role) role = m.role;
            if (typeof m.content === 'string' && m.content) content += m.content;
            if (typeof m.thinking === 'string' && m.thinking) thinking += m.thinking;
            if (Array.isArray(m.tool_calls) && m.tool_calls.length) toolCalls.push(...m.tool_calls);
            try { onLinha(pedaco); } catch { /* observar não pode derrubar a leitura */ }
          };
          for await (const buf of res) {
            sobra += buf.toString('utf8');
            const linhas = sobra.split('\n');
            sobra = linhas.pop();
            for (const l of linhas) processarLinha(l);
          }
          if (sobra.trim()) processarLinha(sobra);
          const final = {
            ...ultimo,
            message: {
              role,
              content,
              ...(thinking ? { thinking } : {}),
              ...(toolCalls.length ? { tool_calls: toolCalls } : {}),
            },
          };
          return ok({ ok: true, status: res.statusCode, text: async () => JSON.stringify(final), json: async () => final });
        }
        const partes = [];
        for await (const p of res) partes.push(p);
        const texto = Buffer.concat(partes).toString('utf8');
        ok({ ok: sucesso, status: res.statusCode, text: async () => texto, json: async () => JSON.parse(texto) });
      } catch (e) { falha(e); }
    });
    req.on('error', falha);
    req.end(body);
  });
}

// repeat_penalty padrão do Ollama (1.1) corrompe sintaxe e JSON; min_p limpa tokens ruins quando a temperatura sobe.
// presence_penalty de fábrica (1.5 no qwen3.5) pune repetir o nome da variável, que em código é obrigatório.
export const OPCOES_CODIGO = { temperature: 0.1, top_p: 0.9, min_p: 0.05, repeat_penalty: 1.02, presence_penalty: 0 };
// No modo pensando (Qwen3/3.5), temperatura baixa/greedy (0.0-0.1) degrada o raciocínio e causa loops no <think>.
export const OPCOES_PENSANDO = { temperature: 0.6, top_p: 0.95, top_k: 20, min_p: 0, repeat_penalty: 1.0, presence_penalty: 0 };

async function chamarOllama({ url, modelo, messages, tools, contexto, pensar, timeoutMs, fetchFn, opcoes = {}, formato, manter, onStream = null }) {
  const base = String(url || 'http://127.0.0.1:11434').replace(/\/+$/, '');
  const comPrefill = messages.at(-1)?.role === 'assistant';
  const usarStream = Boolean(onStream) && (fetchFn === postarSemTeto || Boolean(fetchFn?.suportaStream));
  // Prefill e JSON schema (GBNF) conflitam com <think> no Qwen3/Ollama: força think=false nesses casos.
  const pensarEfetivo = formato || comPrefill ? false : pensar;
  const baseOpcoes = pensarEfetivo === true ? OPCOES_PENSANDO : OPCOES_CODIGO;
  const corpo = {
    model: modelo,
    messages,
    stream: usarStream,
    // Sem isto o Ollama corta o começo da conversa em silêncio (a task e as regras) e o modelo responde sem saber o que foi pedido.
    truncate: false,
    shift: false,
    options: { num_ctx: contexto, ...baseOpcoes, ...opcoes },
  };
  if (tools?.length) corpo.tools = tools;
  if (formato) corpo.format = formato;
  if (manter) corpo.keep_alive = manter;
  if (typeof pensarEfetivo === 'boolean') corpo.think = pensarEfetivo;

  const res = await fetchFn(`${base}/api/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(corpo),
    signal: AbortSignal.timeout(timeoutMs),
    ...(usarStream && {
      onLinha: (pedaco) => {
        const m = pedaco?.message;
        if (m?.thinking) onStream({ canal: 'pensamento', trecho: m.thinking });
        if (m?.content) onStream({ canal: 'texto', trecho: m.content });
      },
    }),
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    const err = new Error(`Ollama HTTP ${res.status}: ${txt.slice(0, 300)}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

const DICA_CONTEXTO = 'Divida a task, reduza LER, use faixa (arquivo:10-60) ou aumente local.contexto.';
const estourouContexto = (e) => e?.status === 400 && /context (size|length)/i.test(String(e.message || ''));

const avisoRetirado = (m) => `(Resultado antigo${m.tool_name ? ` de ${m.tool_name}` : ''} retirado pelo kit para caber no contexto. Precisa dele? Leia de novo, só a faixa necessária.)`;

// Abre espaço tirando o resultado de ferramenta mais antigo. Instruções, pedido e a última mensagem ficam.
function aliviar(messages) {
  const i = messages.findIndex((m, j) => j > 1 && j < messages.length - 1 && ['tool', 'user'].includes(m.role) && m.content.length > 600);
  if (i < 0) return false;
  messages[i] = { ...messages[i], content: avisoRetirado(messages[i]) };
  return true;
}

// Compactação proativa em lote: tira resultados antigos de uma vez para invalidar o KV cache só uma vez, não a cada turno.
function aliviarLote(messages, manterUltimas = 4) {
  const limite = Math.max(2, messages.length - manterUltimas);
  let tirados = 0;
  for (let i = 2; i < limite; i++) {
    const m = messages[i];
    if (['tool', 'user'].includes(m.role) && m.content.length > 600) {
      messages[i] = { ...m, content: avisoRetirado(m) };
      tirados++;
    }
  }
  return tirados;
}

// O modelo escreveu a chamada pela metade: o Ollama responde 500, mas o servidor e o modelo estão bons.
const chamadaCortada = (e) => e?.status === 500 && /invalid tool call arguments/i.test(String(e.message || ''));

function podeTrocarParaFallback(erro) {
  if (!erro || chamadaCortada(erro)) return false;
  if (erro.name === 'TimeoutError' || erro.name === 'AbortError') return true;
  if (erro.status === 404 || erro.status === 500 || erro.status === 503) return true;
  return /not found|out of memory|cuda|vulkan|vram|timeout|aborted/i.test(String(erro.message || ''));
}

export function montarPedidoLocal({ task = '', pasta = '', ler = '', instrucao = '' }) {
  const cab = [];
  if (task) cab.push(`TASK: ${task}`);
  if (pasta) cab.push(`PASTA: ${pasta}`);
  if (ler) cab.push(`LER: ${ler}`);
  return [...cab, String(instrucao || '').trim()].filter(Boolean).join('\n');
}

// Agrupa tokens do Ollama a cada ~160 ms antes de gravar no stream do painel: zero impacto na velocidade do modelo.
function emissorStream(ex) {
  let canalAtual = '';
  let buf = '';
  let ultimoEnvio = 0;
  const soltar = () => {
    if (!buf) return;
    registrarAtividade(ex.cfg, {
      tipo: 'stream', ia: 'ollama', agente: ex.nomeAgente, agenteId: ex.ctx.agenteId, task: ex.task?.id || '',
      extra: { modelo: ex.modeloAtivo, canal: canalAtual || 'texto', trecho: buf, passo: ex.passos + ex.passosDasPartes, modo: ex.modo },
    });
    buf = '';
    ultimoEnvio = Date.now();
  };
  return {
    onStream: ({ canal, trecho }) => {
      if (!trecho) return;
      if (canalAtual && canalAtual !== canal) soltar();
      canalAtual = canal;
      buf += trecho;
      if (buf.length >= 320 || Date.now() - ultimoEnvio >= 160) soltar();
    },
    fim: soltar,
  };
}

async function enviar(ex, messages, { comTools = false, opcoes, formato } = {}) {
  const { fallback, log } = ex;
  const oferecidas = comTools ? ex.tools.filter((x) => !ex.soEscrever || !SO_OLHAM.has(x.function.name)) : [];
  const tools = oferecidas.length ? oferecidas : undefined;
  const ativar = (dest) => {
    ex.destinoAtivo = dest;
    ex.modeloAtivo = dest.especOriginal || dest.modelo;
    ex.contexto = dest.contexto;
    ex.timeoutMs = dest.timeoutMs;
  };
  const ativo = painelAtivo();
  const stream = ativo ? emissorStream(ex) : null;
  const chamar = () => {
    const dest = ex.destinoAtivo;
    const opcoesConfig = dest.opcoes && typeof dest.opcoes === 'object' ? dest.opcoes : {};
    const extraTentativa = ex.opcoesTentativa && typeof ex.opcoesTentativa === 'object' ? ex.opcoesTentativa : {};
    // O teto da resposta depende do modelo que vai responder, e ele muda quando entra o fallback.
    const mescladas = { ...extraTentativa, ...opcoesConfig, ...(typeof opcoes === 'function' ? opcoes(dest) : opcoes) };
    return ehProvedorOpenAI(dest)
      ? chamarOpenAI({ url: dest.url, modelo: dest.modelo, messages, tools, contexto: dest.contexto, timeoutMs: dest.timeoutMs, fetchFn: ex.fetchFn, opcoes: mescladas, formato, localCfg: dest, onStream: stream?.onStream })
      : chamarOllama({ url: dest.url, modelo: dest.modelo, messages, tools, contexto: dest.contexto, pensar: ex.pensar, timeoutMs: dest.timeoutMs, fetchFn: ex.fetchFn, opcoes: mescladas, formato, manter: dest.manterCarregado, onStream: stream?.onStream });
  };
  let res;
  try {
    res = await chamar();
  } catch (e) {
    stream?.fim();
    if (ex.usouFallback || !fallback || !ex.destinoFallback || !podeTrocarParaFallback(e)) throw e;
    log(`[local] ${ex.modeloAtivo} falhou (${e.message}); trocando para fallback ${fallback}...`);
    ativar(ex.destinoFallback);
    ex.usouFallback = true;
    res = await chamar();
  } finally {
    stream?.fim();
  }
  const contexto = ex.contexto;
  ex.promptTokens += Number(res.prompt_eval_count || 0);
  ex.evalTokens += Number(res.eval_count || 0);
  if (Number(res.custoUsd || 0) > 0) ex.custoUsdReal += Number(res.custoUsd);
  ex.evalNs += Number(res.eval_duration || 0);
  ex.ultimoPromptTokens = Number(res.prompt_eval_count || 0);
  if (ex.ultimoPromptTokens > ex.picoContexto) ex.picoContexto = ex.ultimoPromptTokens;
  const passoAtual = ex.passos + ex.passosDasPartes;
  const evalDur = Number(res.eval_duration || 0);
  const evalTok = Number(res.eval_count || 0);
  registrarAtividade(ex.cfg, {
    tipo: 'passo', ia: 'ollama', agente: ex.nomeAgente, agenteId: ex.ctx.agenteId, task: ex.task?.id || '',
    detalhe: `${ex.modeloAtivo} · passo ${passoAtual}${ex.ultimoPromptTokens ? ` · ${ex.ultimoPromptTokens}/${contexto} tok` : ''}`,
    extra: {
      modelo: ex.modeloAtivo, passo: passoAtual, limitePassos: ex.limitePassos,
      promptTokens: ex.ultimoPromptTokens, contexto, modo: ex.modo, evalTokens: evalTok,
      tokPorSeg: evalDur > 0 ? +(evalTok / (evalDur / 1e9)).toFixed(1) : null,
    },
  });
  return res;
}

function tetoDaResposta(ex, { contexto = 0 }) {
  if (!ex.perfil.escreve) return MAX_RESPOSTA_CONVERSA;
  return Math.max(ex.pensar ? MAX_RESPOSTA_PENSANDO : MAX_RESPOSTA_CONVERSA, Math.floor(contexto * PARTE_DA_RESPOSTA));
}

// Envia a conversa abrindo espaço quando o contexto enche.
async function enviarCabendo(ex, messages, comTools) {
  const { contexto, log } = ex;
  if (ex.ultimoPromptTokens >= contexto * LIMIAR_COMPACTAR) {
    const tirados = aliviarLote(messages);
    if (tirados) {
      ex.ultimoPromptTokens = 0;
      log(`[local] contexto em ${ex.picoContexto}/${contexto} tokens: compactei ${tirados} resultado(s) antigo(s)`);
    }
  }
  for (;;) {
    try {
      return await enviar(ex, messages, { comTools, opcoes: (dest) => ({ num_predict: tetoDaResposta(ex, dest) }) });
    } catch (e) {
      if (!estourouContexto(e) || !aliviar(messages)) throw e;
      ex.ultimoPromptTokens = 0;
      log(`[local] contexto de ${contexto} tokens estourou: retirei o resultado mais antigo da conversa`);
    }
  }
}

// Resposta sem ferramenta: devolve o texto final, ou null se pediu mais trabalho ao modelo.
function avaliarResposta(ex, conversa, res, textoLimpo) {
  const { ctx, task, contexto } = ex;
  const { messages } = conversa;
  const msg = res.message || {};
  // Resposta cortada no meio não é resposta: libera espaço e pede de novo.
  if (res.done_reason === 'length') {
    const tirou = aliviar(messages);
    // Sobrava contexto: quem cortou foi o teto da resposta, e liberar espaço não resolve. O pedido precisa ser menor.
    const usados = Number(res.prompt_eval_count || 0) + Number(res.eval_count || 0);
    if (usados && usados < contexto * LIMIAR_COMPACTAR && ex.cortadas < MAX_CHAMADAS_CORTADAS) {
      ex.cortadas++;
      ex.cortes++;
      messages.push({ role: 'user', content: EM_PARTES });
      return null;
    }
    if (tirou) return null;
    return `FALTA: a resposta do modelo local foi cortada no limite do contexto (${contexto} tokens). ${DICA_CONTEXTO}`;
  }
  // Modelo local às vezes anuncia "Vou ler..." e encerra sem chamar ferramenta nem devolver o RETORNO.
  if (!conversa.cutucado && !RETORNO_VALIDO.test(textoLimpo) && !alterados(ctx).length && ex.passos < ex.limitePassos) {
    conversa.cutucado = true;
    messages.push({ role: 'assistant', content: msg.content || '' }, {
      role: 'user',
      content: 'Você não chamou nenhuma ferramenta nem entregou o RETORNO. Chame a ferramenta agora ou devolva o RETORNO objetivo (FEITO/FALTA/ACHADO/VEREDITO).',
    });
    return null;
  }
  const quebrados = DESISTIU.test(textoLimpo) ? [] : naoCompila(ctx);
  if (quebrados.length && conversa.cobrancas < MAX_COBRANCAS) {
    conversa.cobrancas++;
    messages.push({ role: 'assistant', content: msg.content || '' }, {
      role: 'user',
      content: `Ainda não compila. Corrija com editar_arquivo antes do RETORNO:\n${quebrados.map((q) => `${q.rel}\n${textoDosErros(q.erros)}`).join('\n')}`,
    });
    return null;
  }
  // Com TypeScript no projeto, a correção é por função, no fim. Sem ele, só resta mostrar a falha aqui.
  if (conversa.cobrancas < MAX_COBRANCAS && ex.corrige && !quebrados.length && !DESISTIU.test(textoLimpo) && alterados(ctx).length && !acharTs(ex.dirTrabalho)) {
    const t = rodarTestes(ctx, task);
    if (!t.passou) {
      conversa.cobrancas++;
      messages.push({ role: 'assistant', content: msg.content || '' }, { role: 'user', content: `O teste falhou, e ele está certo. Corrija o código com editar_arquivo antes do RETORNO:\n${trechoDaFalha(t.saida)}` });
      return null;
    }
    ex.ultimoTeste = t;
  }
  if (textoLimpo) return textoLimpo;
  // Modelo que pensa às vezes termina o trabalho e não escreve nada: quem decide é o teste, conferido a seguir.
  return ex.perfil.base === 'programador' && alterados(ctx).length && comandosDeTeste(ctx, task).length ? 'FEITO: o modelo terminou sem relato; vale o que o kit conferiu.' : 'FALTA: resposta vazia do modelo local';
}

// O que é do projeto, para não confundir nome dele com nome de biblioteca.
const codigoDaTask = ({ ctx, task }) => [task?.texto || '', ...alterados(ctx).filter((abs) => fs.existsSync(abs)).map((abs) => lerTexto(abs))].join('\n');

function pacotesDe(dir) {
  const p = lerJson(path.join(dir, 'package.json')).valor || {};
  return Object.keys({ ...p.dependencies, ...p.devDependencies, ...p.peerDependencies });
}

const DUVIDA = {
  type: 'object',
  required: ['precisa', 'pergunta'],
  properties: { precisa: { type: 'boolean' }, pergunta: { type: 'string', maxLength: 120 }, modulo: { type: 'string', maxLength: 30 }, pacote: { type: 'string', maxLength: 60 } },
};

// Continua errando depois da correção: o erro diz o assunto, ou o próprio modelo diz o que não sabe.
async function informar(ex, saida) {
  const { internet } = ex;
  if (!internet.ligado || internet.esgotado()) return '';
  const codigo = codigoDaTask(ex);
  const direto = await internet.sobreFalha(saida, codigo);
  if (direto) return direto;
  const erro = trechoDaFalha(saida).slice(0, 300);
  const daApi = await internet.sobreApi(codigo, erro);
  if (daApi) return daApi;
  const r = await perguntarParte(ex, [
    { role: 'system', content: 'Você decide se falta informação de documentação. Responda em JSON.' },
    { role: 'user', content: `O teste continua falhando depois de várias correções.\n\nCÓDIGO\n${codigo.slice(-5000)}\n\nFALHA\n${trechoDaFalha(saida)}\n\n"precisa": true só se falta saber como funciona algo do JavaScript, do Node ou de um pacote do projeto. Defeito de lógica ou de regra do pedido → false. "pergunta": em inglês, 3 a 8 palavras, sem nome nem dado do projeto. "modulo": módulo do Node, se for dele. "pacote": só se já está no package.json.` },
  ], { formato: DUVIDA }).catch(() => ({ texto: '' }));
  let d = {};
  try { d = JSON.parse(r.texto); } catch { /* cortada: segue sem pesquisa */ }
  if (d.precisa !== true) ex.log('[local] pesquisa: o modelo diz que não falta informação');
  return d.precisa === true ? internet.perguntar(d.pergunta, { modulo: d.modulo, pacote: d.pacote, erro, codigo }) : '';
}

async function pesquisarPedido(ex, rawArgs) {
  let a = rawArgs;
  if (typeof a === 'string') { try { a = JSON.parse(a); } catch { a = {}; } }
  if (!String(a?.pergunta || '').trim()) return 'ERRO: informe "pergunta"';
  if (ex.internet.esgotado()) return 'ERRO: limite de pesquisas desta task atingido. Siga com o que você tem.';
  return await ex.internet.perguntar(a.pergunta, { modulo: a.modulo, pacote: a.pacote, codigo: codigoDaTask(ex) }) || 'Nada confiável encontrado. Não invente: use só o que você tem certeza que existe.';
}

const EM_PARTES = 'Sua última resposta veio cortada e não foi executada. Chame de novo com o JSON completo, uma ferramenta só. Arquivo grande → crie com a primeira parte (imports, preparo e os 2 primeiros casos ou funções) e acrescente o resto com editar_arquivo, uma parte por chamada.';

// O que o kit recusa antes de executar, por causa do momento e não do escopo. Vazio = segue.
function recusaDoMomento(ex, nome, args) {
  if (ex.soEscrever && SO_OLHAM.has(nome)) return '[kit] a leitura acabou: os passos estão no fim e nada foi gravado. Grave agora com o que já leu, ou devolva FALTA: <arquivo> — <motivo>';
  if (nome !== 'executar_comando') return '';
  const comando = semCorteDeSaida(args.comando);
  const n = (ex.rodados.get(comando) || 0) + 1;
  ex.rodados.set(comando, n);
  return n > MAX_MESMO_COMANDO ? `[kit] este comando já rodou ${MAX_MESMO_COMANDO}x sem nada gravado entre elas: o resultado é o mesmo. Corrija o arquivo ou entregue o RETORNO` : '';
}

const lerArgumentos = (a) => { if (typeof a !== 'string') return a && typeof a === 'object' ? a : {}; try { return JSON.parse(a) || {}; } catch { return null; } };

// Executa as ferramentas pedidas. Devolve o motivo para parar ou null.
async function usarFerramentas(ex, messages, msg, nativas, chamadas) {
  const { ctx, recusas } = ex;
  messages.push({ role: 'assistant', content: msg.content || '', ...(nativas.length ? { tool_calls: nativas } : {}) });
  // Conta por passo: chamadas iguais no mesmo passo saíram antes de o modelo ver a recusa.
  const recusadas = new Map();
  for (const tc of chamadas) {
    const fn = tc.function || {};
    const nomeTool = String(fn.name || '');
    const args = lerArgumentos(fn.arguments);
    const antesDeRodar = args ? camposQueFaltam(ex.tools, nomeTool, args) || recusaDoMomento(ex, nomeTool, args) : '';
    let saidaTool = antesDeRodar
      || (nomeTool === 'pesquisar_internet' && ex.internet.ligado ? await pesquisarPedido(ex, fn.arguments) : executarFerramenta(ctx, nomeTool, fn.arguments));
    if (/^(OK|ERRO): |^exit=[1-9]/.test(saidaTool)) {
      const info = await ex.internet.seRepetiu(saidaTool, codigoDaTask(ex));
      if (info) saidaTool += `\n\n${info}`;
    }
    // Recusada antes de rodar: o motivo não depende do alvo, e trocar de arquivo não a torna outra.
    if (antesDeRodar) recusadas.set(antesDeRodar, antesDeRodar.replace(/^(\[kit\]|ERRO:) /, ''));
    else if (saidaTool.startsWith('[kit] ')) recusadas.set(chaveDaChamada(nomeTool, fn.arguments, saidaTool), saidaTool.slice(6));
    else if (/^OK: /.test(saidaTool)) { recusas.clear(); ex.rodados.clear(); ex.cortadas = 0; } // gravou: está avançando
    messages.push(nativas.length
      ? { role: 'tool', ...(tc.id ? { tool_call_id: tc.id } : {}), tool_name: nomeTool, content: String(saidaTool) }
      : { role: 'user', content: `Resultado de ${nomeTool}:\n${saidaTool}\nContinue ou entregue o RETORNO final.` });
  }
  for (const [chave, motivo] of recusadas) {
    recusas.set(chave, (recusas.get(chave) || 0) + 1);
    if (recusas.get(chave) >= MAX_RECUSAS) return `FALTA: o modelo local repetiu ${MAX_RECUSAS}x a mesma chamada recusada — ${motivo}\nTrabalho incompleto: confira o que já foi gravado antes de delegar de novo.`;
  }
  return null;
}

// Conversa com ferramentas. Devolve a resposta final do modelo.
async function conversar(ex, pedidoFinal) {
  const messages = [
    { role: 'system', content: promptSistema(ex.cfg, ex.nomeAgente, ex.cli, { raiz: ex.dirTrabalho, task: ex.task }) },
    { role: 'user', content: pedidoFinal },
  ];
  const conversa = { messages, cobrancas: 0, cutucado: false };
  ex.soEscrever = false;
  ex.cortadas = 0;
  while (ex.passos < ex.limitePassos) {
    const soEscrever = Boolean(ex.task && ex.perfil.escreve) && ex.passos >= Math.ceil(ex.limitePassos * PARTE_PARA_LER) && !alterados(ex.ctx).length;
    if (soEscrever && !ex.soEscrever) {
      ex.log('[local] passos acabando sem arquivo gravado: só escrita até gravar');
      messages.push({ role: 'user', content: `Restam ${ex.limitePassos - ex.passos} passos e nada foi gravado. Pare de ler: grave agora, com o que já leu, o arquivo de ARQ. Falta algo essencial → devolva FALTA: <arquivo> — <motivo>.` });
    }
    ex.soEscrever = soEscrever;
    ex.passos++;
    let res = null;
    let erro = null;
    try {
      res = await enviarCabendo(ex, messages, true);
    } catch (e) {
      if (!chamadaCortada(e)) throw e;
      erro = e;
    }
    // O Ollama avisa o corte com erro; os provedores OpenAI, com o JSON dos argumentos pela metade.
    if (erro || res.chamadaCortada) {
      ex.cortes++;
      if (++ex.cortadas > MAX_CHAMADAS_CORTADAS) {
        if (erro) throw erro;
        return `FALTA: o modelo local não consegue entregar a chamada inteira: a resposta passou de ${tetoDaResposta(ex, ex.destinoAtivo)} tokens ${ex.cortadas}x seguidas. Peça em partes menores ou mande à nuvem.`;
      }
      ex.log(`[local] chamada de ferramenta cortada; pedindo em partes (${ex.cortadas}/${MAX_CHAMADAS_CORTADAS})`);
      messages.push({ role: 'user', content: EM_PARTES });
      continue;
    }
    const msg = res.message || {};
    const textoLimpo = limparPensamento(msg.content);
    const nativas = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
    const chamadas = nativas.length ? nativas : extrairToolCallsDoTexto(textoLimpo, ex.nomesTools);
    const fim = chamadas.length ? await usarFerramentas(ex, messages, msg, nativas, chamadas) : avaliarResposta(ex, conversa, res, textoLimpo);
    if (fim !== null) return fim;
  }
  messages.push({
    role: 'user',
    content: 'Limite de passos atingido. Encerre agora devolvendo o RETORNO objetivo com o que foi feito e o que ficou em FALTA (ou ESCALAR).',
  });
  return limparPensamento((await enviarCabendo(ex, messages, false)).message?.content) || 'FALTA: limite de passos atingido sem resposta final.';
}

async function perguntarParte(ex, messages, { temperatura = 0.1, formato, pensar = false } = {}) {
  ex.passosDasPartes++;
  const pensando = Boolean(pensar && ex.pensar && !formato && messages.at(-1)?.role !== 'assistant');
  const opcoes = pensando
    ? { num_predict: MAX_RESPOSTA_CORRIGIR_PENSANDO }
    : { temperature: temperatura, num_predict: MAX_RESPOSTA_PARTE };
  // Sem stop em "\n```": quando o modelo ignora prefill e manda "Aqui está:\n```ts", esse stop corta antes do código.
  const res = await enviar(ex, messages, { formato, opcoes });
  return { texto: String(res.message?.content || '').replace(/<think>[\s\S]*?<\/think>\s*/gi, ''), cortada: res.done_reason === 'length' };
}

function gravarParte({ ctx, dirTrabalho }, rel, conteudo) {
  const abs = path.resolve(dirTrabalho, rel);
  const cheio = fs.existsSync(abs) && fs.statSync(abs).size > 0;
  const bloqueio = travar(ctx, { acao: cheio ? 'editar' : 'criar', caminho: abs });
  if (!bloqueio) gravar(ctx, abs, () => salvarMantendoCodificacao(abs, conteudo));
  return bloqueio || '';
}

// Compila, mas o teste do PRONTO reprova: uma função por vez, até 3 voltas sem melhora. Falha daqui não derruba o que já foi escrito.
async function corrigir(ex) {
  const { cfg, ctx, task, dirTrabalho, instrucao, contexto, log } = ex;
  const arquivos = alterados(ctx).map((abs) => barras(relativo(dirTrabalho, abs) ?? abs));
  if (!arquivos.length || naoCompila(ctx).length || !comandosDeTeste(ctx, task).length) return '';
  const guia = montarGuiaLinguagem(cfg, { raiz: dirTrabalho, arquivos });
  const tentar = (extra = '', voltas = undefined) => corrigirPeloTeste({
    dir: dirTrabalho,
    arquivos,
    original: (rel) => textoDe(ctx.originais.get(path.resolve(dirTrabalho, rel)) || Buffer.alloc(0)).replace(/\r\n/g, '\n'),
    baseDe: (rel) => montarBase({ cfg, dir: dirTrabalho, task, instrucao, contexto: contexto - FOLGA - (extra ? FOLGA_PESQUISA : 0), prontos: arquivos.filter((a) => a !== rel) }) + extra,
    pedido: instrucao || task.titulo,
    perguntar: (...a) => perguntarParte(ex, ...a),
    gravar: (...a) => gravarParte(ex, ...a),
    testar: () => rodarTestes(ctx, task),
    pensar: ex.pensar,
    guia,
    log,
    voltas,
  });
  try {
    const r = await tentar();
    if (!r) return '';
    ex.ultimoTeste = r.resultado;
    let ultima = r;
    let relato = '';
    // A segunda pesquisa é para quando a primeira não era o assunto certo ou o erro mudou.
    for (let n = 0; n < 2 && !ultima.passou && !ultima.ambiente; n++) {
      const info = await informar(ex, ultima.resultado.saida);
      const depois = info ? await tentar(`\n\n${info}`, 2) : null;
      if (!depois) break;
      ultima = depois;
      ex.ultimoTeste = depois.resultado;
      relato += `\nDEPOIS DE PESQUISAR · ${depois.texto}`;
    }
    return `\n${r.texto}${relato}`;
  } catch (e) {
    log(`[local] correção pelo teste interrompida: ${e.message}`);
    ex.ultimoTeste = null;
    return '';
  }
}

// Arquivo novo sai por partes. Devolve a resposta pronta ou, se ainda há arquivo para editar, o recado para a conversa.
async function porPartes(ex) {
  const { cfg, task, dirTrabalho, instrucao, contexto, log } = ex;
  const novos = arquivosPorPartes({ task, dir: dirTrabalho, pedido: instrucao });
  if (!novos.length) return {};
  const contrato = task.escrita.filter((a) => !a.teste).length === 1 ? exportadosNoContrato(task) : [];
  const feitos = [];
  for (const [i, rel] of novos.entries()) {
    const base = montarBase({ cfg, dir: dirTrabalho, task, instrucao, contexto, prontos: novos.slice(0, i) });
    const guia = montarGuiaLinguagem(cfg, { raiz: dirTrabalho, arquivos: [rel] });
    const escrever = (extra = '') => escreverPorPartes({ dir: dirTrabalho, rel, base: base + extra, pedido: instrucao || task.titulo, perguntar: (...a) => perguntarParte(ex, ...a), gravar: (...a) => gravarParte(ex, ...a), aindaNaoExistem: novos.slice(i + 1), arquivos: task.escrita.map((a) => a.caminho), novos, contrato, guia, log });
    let r = await escrever();
    if (!r.bloqueado && (!r.criado || r.faltam.length)) {
      const info = await ex.internet.sobreFalha(r.criado ? r.faltam.map((x) => x.erro).join('\n') : r.erro, codigoDaTask(ex));
      const antes = r.feitas;
      if (info) { r = await escrever(`\n\n${info}`); r.feitas = [...antes, ...r.feitas]; }
    }
    if (!r.criado) return { resposta: `FALTA: ${rel} — o modelo local não conseguiu nem o esqueleto: ${r.erro}` };
    if (r.faltam.length) {
      const erros = r.faltam.map((x) => `${x.nome}: ${x.erro}`).join('\n');
      return { resposta: `FALTA: ${rel} — ficou sem código em ${r.faltam.map((x) => x.nome).join(', ')} (marcado com "KIT: falta escrever"; delegar de novo continua daí)\n${erros}${r.feitas.length ? `\nEscritos: ${r.feitas.join(', ')}` : ''}` };
    }
    feitos.push(`${rel} (${r.feitas.length} função(ões))`);
  }
  const resto = restantes({ task, novos, pedido: instrucao });
  if (!resto.length) return { resposta: `FEITO: escrito por partes: ${feitos.join(' · ')}` };
  return { recado: `\n\nJÁ ESCRITO POR VOCÊ, conferido pelo kit: ${feitos.join(' · ')}. Não recrie.\nFALTA AGORA só: ${resto.join(' · ')}. Depois entregue o RETORNO.` };
}

// Teste novo sai em lotes curtos (2 casos por vez), validado pelo compilador (com aindaVaiNascer) a cada lote.
async function testesPorPartes(ex) {
  const { cfg, task, dirTrabalho, instrucao, contexto, log } = ex;
  const casos = casosDeTeste(task);
  if (casos.length < 3) return {};
  const novos = arquivosPorPartes({ task, dir: dirTrabalho, pedido: instrucao, testes: true });
  if (novos.length !== 1) return {};
  const rel = novos[0];
  const pasta = path.join(dirTrabalho, path.dirname(rel));
  let vizinho = '';
  if (fs.existsSync(pasta)) {
    const irmao = fs.readdirSync(pasta).find((f) => f !== path.basename(rel) && path.extname(f) === path.extname(rel) && ehTeste(barras(path.join(path.dirname(rel), f))));
    if (irmao) vizinho = lerTexto(path.join(pasta, irmao)).split(/\r?\n/).slice(0, 30).join('\n');
  }
  const base = montarBase({ cfg, dir: dirTrabalho, task, instrucao, contexto });
  const guia = montarGuiaLinguagem(cfg, { raiz: dirTrabalho, arquivos: [rel] });
  const r = await escreverTestesPorPartes({ dir: dirTrabalho, rel, base, casos, vizinho, pedido: instrucao || task.titulo, perguntar: (...a) => perguntarParte(ex, ...a), gravar: (...a) => gravarParte(ex, ...a), guia, log });
  if (!r.criado) return { resposta: `FALTA: ${rel} — o modelo local não conseguiu iniciar o teste: ${r.erro}` };
  if (r.faltam.length) return { resposta: `FALTA: ${rel} — escritos ${r.casosFeitos}/${casos.length} caso(s); faltaram: ${r.faltam.join(' · ')}` };
  return { resposta: `FEITO: teste escrito por partes: ${rel} (${r.casosFeitos} caso(s))` };
}

// Leitor: o kit procura e confere; o modelo só escolhe e responde, em JSON com lista fechada.
const peloMapa = (ex) => procurar({
  dir: ex.dirTrabalho,
  pedido: ex.pedidoLivre,
  contexto: ex.contexto,
  log: ex.log,
  perguntar: async (messages, formato) => {
    for (const temperature of [0, 0.3]) {
      ex.passos++;
      const res = await enviar(ex, messages, { formato, opcoes: { temperature, num_predict: 800 } });
      try { return JSON.parse(limparPensamento(res.message?.content)); } catch { /* cortada ou fora do formato: mais uma vez */ }
    }
    throw Object.assign(new Error('o modelo local não respondeu no formato pedido'), { formato: true });
  },
}).catch((e) => { if (e.formato) return `FALTA: ${e.message}`; throw e; });

// Construtor local não precisa do modelo para rodar "compilar": executa direto em ~1s, grava estado e devolve VEREDITO.
function construirDireto(ex) {
  ex.modo = 'direto';
  const r = compilar({ ...ex.cfg, raiz: ex.dirTrabalho }, { sessao: ex.sessao || ex.ctx.agenteId });
  ex.log(`[local] construtor: compilar direto (${r.status})`);
  const linhas = [`BUILD: ${r.status}`];
  const gerado = r.texto.match(/^Gerado:\s*(.+)$/m)?.[1]?.trim();
  if (gerado) linhas.push(`GERADO: ${gerado}`);
  const log = r.texto.match(/^Log inteiro:\s*(.+)$/m)?.[1]?.trim();
  if (r.status === 'PASSOU') {
    linhas.push('VEREDITO: APROVADO');
    return linhas.join('\n');
  }
  const ambiente = ['SEM COMANDO', 'OCUPADO'].includes(r.status)
    || /n.o .+ reconhecido|is not recognized|command not found|ENOENT|usado por outro processo|being used by another process/i.test(r.texto);
  const erros = r.texto.match(/## Erros\n([\s\S]*?)(?=\n## |$)/)?.[1]?.trim();
  if (erros) linhas.push(`ERROS:\n${erros}`);
  else if (r.texto.trim()) linhas.push(r.texto.trim().slice(0, 1500));
  if (log && r.status === 'FALHOU') linhas.push(`LOG: ${log}`);
  linhas.push(`VEREDITO: REPROVADO${ambiente ? ' - AMBIENTE' : ''}`);
  return linhas.join('\n');
}

// Total de linhas de cobertura de cada ferramenta: istanbul/vitest/node ("All files | 85.3"), pytest ("TOTAL … 85%"), go ("coverage: 85.3%").
export function percentualDeCobertura(saida) {
  const s = semCor(saida);
  const m = s.match(/^\W*all files\s*\|\s*([\d.]+)/im) || s.match(/^\s*TOTAL\b.*?([\d.]+)%/m) || s.match(/\bcoverage:\s*([\d.]+)%/i) || s.match(/^\s*(?:Lines|Statements)\s*:\s*([\d.]+)%/im);
  return m ? Number(m[1]) : null;
}

const PRAZO_VERIFICAR = 9 * 60e3;

// Verificador local não decide nada que o kit não saiba medir: o modelo aprovou task sem rodar a suíte e reprovou com ela verde 7 vezes.
function verificarDireto(ex) {
  ex.modo = 'direto';
  const { cfg, task, perfil, instrucao, log } = ex;
  const ctx = { ...ex.ctx, prazo: PRAZO_VERIFICAR };
  const reprovou = [];
  const semProva = [];
  let ambiente = false;
  let rodou = 0;
  const falhou = (nome, saida, doAmbiente) => { reprovou.push(nome); ambiente ||= doAmbiente; return String(saida).trim(); };

  const s = rodarSuite({ ...cfg, raiz: ex.dirTrabalho }, { sessao: ex.sessao || ex.ctx.agenteId });
  log(`[local] verificador: suíte direto (${s.status})`);
  const resumo = s.texto.match(/^Total .+$/m)?.[0] || 'sem totais';
  const linhas = [`SUITE: ${s.status}${s.status === 'SEM COMANDO' ? '' : ` · ${resumo}`}`];
  if (s.status === 'SEM COMANDO') semProva.push('suíte: nenhum comando de teste em .kit/config.json');
  else rodou++;
  if (s.status === 'INCOMPLETO') semProva.push(`testes pulados:\n${s.texto.match(/## Pulados[\s\S]*?(?=\n## (?!#)|$)/)?.[0].slice(0, 1500) || ''}`);
  if (['FALHOU', 'OCUPADO'].includes(s.status)) {
    const trecho = s.texto.match(/## (?:Falhas|Fim da saída)[\s\S]*?(?=\n## (?!#)|$)/)?.[0] || s.texto;
    linhas.push(`FALHAS:\n${falhou('suíte', trecho.slice(0, 4000), s.status === 'OCUPADO' || ehFalhaDeAmbiente(trecho))}`);
  }

  const comandos = Object.entries(comandosDe(perfil, { cfg, task, cli: ex.cli, agente: ex.nomeAgente })).filter(([k]) => k !== 'suíte');
  const querCobertura = /cobertura|coverage/i.test(instrucao);
  for (const [chave, comando] of comandos) {
    const ehCobertura = /^coverage\d*$/.test(chave); // comando encadeado vira coverage1, coverage2
    if (ehCobertura && !querCobertura) continue;
    // Extra é opcional: só o que o pedido cita. Formatação é do orquestrador e sai em FORMATAR, abaixo.
    if ((chave.startsWith('extra') && !instrucao.includes(comando)) || soConfereFormato(comando)) continue;
    const saida = executarFerramenta(ctx, 'executar_comando', { comando });
    const passou = saida.startsWith('exit=0\n');
    rodou++;
    log(`[local] verificador: ${comando} (${passou ? 'passou' : 'falhou'})`);
    const rotulo = chave.startsWith('lint') ? 'LINT' : ehCobertura ? 'COBERTURA' : `\`${comando}\``;
    if (!passou) { linhas.push(`${rotulo}: falhou\n${falhou(rotulo, saida.slice(-2500), ehFalhaDeAmbiente(saida))}`); continue; }
    if (!ehCobertura) { linhas.push(`${rotulo}: ok`); continue; }
    const pct = percentualDeCobertura(saida);
    linhas.push(`COBERTURA: ${pct ?? '?'}% (mínimo ${cfg.coberturaMinima}%)`);
    if (pct === null) semProva.push('cobertura: o comando passou, mas não achei o percentual na saída');
    else if (pct < cfg.coberturaMinima) reprovou.push('cobertura abaixo do mínimo');
  }
  const formato = conferirFormato(ctx, task, (task?.escrita || []).map((a) => barras(a.caminho)));
  linhas.push(...formato);

  const { livres, barrados } = comandosDoPronto(task);
  for (const c of [...barrados, ...livres.filter((x) => ehFormatadorEmMassa(x, cfg))]) semProva.push(`\`${c}\`: o kit não roda este comando`);
  if (/\bmanual\b/i.test(task?.campos.PRONTO || '')) semProva.push('item manual de PRONTO');
  if (!rodou) { reprovou.push('nenhum comando para rodar'); ambiente = true; }
  if (semProva.length) linhas.push(`NAO VERIFICADO: ${semProva.join(' · ')}`);
  linhas.push(reprovou.length ? `VEREDITO: REPROVADO${ambiente ? ' - AMBIENTE' : ''}` : 'VEREDITO: APROVADO');
  return linhas.join('\n');
}

// Escolhe o caminho (construtor e verificador diretos, edição pronta, por partes, mapa ou conversa) e devolve a resposta do agente.
async function responder(ex, prontas, promptUsuario) {
  const { task, perfil, localCfg, instrucao } = ex;
  let resposta = '';
  let recado = '';
  if (perfil.base === 'construtor') {
    return construirDireto(ex);
  }
  if (perfil.base === 'verificador' && ex.cfg.ativo) return verificarDireto(ex);
  if (perfil.base === 'escriba' && ex.cfg.ativo && !lerFila(ex.cfg.principal).length) {
    ex.modo = 'direto';
    return 'PENDENTES: 0\nDESCARTADOS: 0 (fila vazia)\nVEREDITO: OK';
  }
  if (prontas.length) {
    try {
      const feito = aplicarProntas(ex.ctx, prontas);
      if (instrucao) recado = `\n\nO KIT JÁ APLICOU: ${feito}. Não refaça.`;
      else { ex.modo = 'pronto'; resposta = `FEITO: edição pronta aplicada pelo kit, sem modelo: ${feito}`; }
    } catch (e) {
      resposta = `FALTA: edição pronta não aplicada, nada foi alterado — ${e.message}`;
    }
  }
  if (!resposta && task && perfil.base === 'programador' && ex.destinoAtivo?.porPartes !== false) {
    const r = await porPartes(ex);
    if (r.resposta || r.recado) ex.modo = 'partes';
    resposta = r.resposta || '';
    recado += r.recado || '';
  }
  if (!resposta && task && perfil.base === 'testador' && ex.destinoAtivo?.porPartes !== false) {
    const r = await testesPorPartes(ex);
    if (r.resposta) { ex.modo = 'testes-partes'; resposta = r.resposta; }
  }
  if (!resposta && perfil.base === 'leitor' && localCfg.leitorPorMapa !== false) {
    const r = await peloMapa(ex);
    if (r) { ex.modo = 'mapa'; resposta = r; }
  }
  resposta ||= await conversar(ex, promptUsuario + recado);
  if (ex.corrige && !DESISTIU.test(resposta)) resposta += await corrigir(ex);
  return resposta;
}

const telemetria = (ex) => ({
  modelo: ex.modeloAtivo,
  ...(ex.destinoAtivo?.nomeProvedor ? { provedor: ex.destinoAtivo.nomeProvedor } : {}),
  usouFallback: ex.usouFallback,
  passos: ex.passosAcumulados + ex.passos + ex.passosDasPartes,
  picoContexto: ex.picoContexto,
  modo: ex.modo,
  ...(ex.promptTokens || ex.evalTokens ? { tokens: { entrada: ex.promptTokens, saida: ex.evalTokens } } : {}),
});

const usoRemoto = (ex) => (ex.destinoAtivo?.remoto && (ex.promptTokens || ex.evalTokens || ex.custoUsdReal)
  ? { modelo: ex.destinoAtivo.modelo, provedor: ex.destinoAtivo.nomeProvedor || 'openai', entrada: ex.promptTokens, saida: ex.evalTokens, ...(ex.custoUsdReal > 0 ? { custoUsd: Number(ex.custoUsdReal.toFixed(6)) } : {}) }
  : undefined);

// O agente local não é cobrado (a execução acabou), mas o que o fez falhar vai para a caixa sem depender de alguém anotar.
function anotarExecucao(ex, resposta) {
  const alvo = [ex.task?.id, ex.modeloAtivo].filter(Boolean).join(' ');
  const anotar = (texto) => registrar(ex.cfg, { tipo: 'vigia', texto, alvo, ia: 'ollama', agente: ex.nomeAgente });
  if (ex.cortes) anotar('resposta do modelo local cortada no teto de tokens');
  if (ex.task && ['teste', 'codigo'].includes(ex.perfil.escreve) && /^\W*FALTA\b/m.test(resposta) && !alterados(ex.ctx).length) anotar('agente local terminou sem gravar nada');
}

const capturarArquivos = (ctx) => new Map([...ctx.originais.keys()].map((abs) => [abs, lerSeHouver(abs)]));

function restaurarArquivos(mapa) {
  for (const [abs, buf] of mapa) {
    if (buf === null) {
      if (fs.existsSync(abs)) fs.rmSync(abs, { force: true });
    } else {
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, buf);
    }
  }
}

function pontuarVerificacao(c) {
  const passou = !c.motivo;
  const falhas = passou ? 0 : c.teste && !c.teste.passou ? (quantasFalhas(c.teste.saida) ?? Infinity) : Infinity;
  return { passou, compila: Boolean(c.compila), falhas };
}

function ehMelhorVerificacao(nova, atual) {
  if (nova.passou !== atual.passou) return nova.passou;
  if (nova.compila !== atual.compila) return nova.compila;
  if (nova.falhas !== atual.falhas) return nova.falhas < atual.falhas;
  return false;
}

// Executa um subagente localmente via Ollama com todas as regras e estado do kit.
export async function executarLocal({
  cfg,
  agente,
  pedido,
  cli = 'kit',
  sessao = null,
  modelo = '',
  pensar = undefined,
  maxPassos = undefined,
  tentativas = undefined,
  fallbackAoFalhar = undefined,
  fetchFn = postarSemTeto,
  fetchInternet = undefined,
  log = () => {},
}) {
  const localCfg = cfg.local || {};
  const nomeAgente = resolverAgenteLocal(agente);
  if (!nomeAgente) throw new Error('informe o agente (ex.: leitor, programador, testador, verificador, construtor, escriba)');

  const papel = papelDoAgenteLocal(nomeAgente);
  const limitePassos = Number(maxPassos || localCfg.maxPassos) || 18;
  const totalTentativas = Math.max(1, Number(tentativas ?? localCfg.tentativas) || 1);
  const tentarFallback = typeof fallbackAoFalhar === 'boolean' ? fallbackAoFalhar : localCfg.fallbackAoFalhar !== false;

  const modeloEscolhido = modelo || modeloDoPapel(localCfg, papel, nomeAgente);
  const destinoPrincipal = resolverDestinoLocal(localCfg, modeloEscolhido);
  const fallback = localCfg.fallback && localCfg.fallback !== modeloEscolhido ? localCfg.fallback : '';
  const destinoFallback = fallback ? resolverDestinoLocal(localCfg, fallback) : null;
  const modeloAtivo = destinoPrincipal.especOriginal || destinoPrincipal.modelo;
  const url = destinoPrincipal.url;
  const contexto = destinoPrincipal.contexto;

  const perfil = perfilDe(nomeAgente);
  const agenteId = `ollama-${randomBytes(4).toString('hex')}`;
  // Bloco de edição malformado é erro de quem pediu: acusa antes de registrar a delegação.
  const separado = perfil.escreve ? separarTrocas(pedido) : { arquivos: [], resto: String(pedido || '').trim() };
  const instrucao = separado.resto.replace(/^[\s>*_-]*(TASK|PASTA|LER|NIVEL)[*_]*:.*$/gm, '').trim();
  let promptUsuario = separado.resto;
  let dirTrabalho = cfg.raiz;
  let task = null;

  if (cfg.ativo) {
    const prep = preparar({ cfg, agente: nomeAgente, prompt: promptUsuario, ia: 'ollama', cli, sessao });
    if (prep.negar) throw new Error(`[kit] ${prep.negar}`);
    promptUsuario = prep.prompt;
    const v = vincular(cfg, agenteId, nomeAgente, promptUsuario, { dono: donoAtual() });
    if (v?.worktree) dirTrabalho = v.worktree;
    task = v?.task ? acharTask(cfg, v.task) : null;
  }

  const comInternet = Boolean(localCfg.pesquisarNaInternet) && ['teste', 'codigo'].includes(perfil.escreve);
  const tools = ferramentasDoPerfil(perfil, { internet: comInternet });
  const inicio = Date.now();
  const registrarLog = (msg) => {
    log(msg);
    registrarAtividade(cfg, {
      tipo: 'etapa', ia: 'ollama', agente: nomeAgente, agenteId, task: task?.id || '',
      detalhe: String(msg || ''), extra: { modelo: ex.modeloAtivo, modo: ex.modo },
    });
  };
  // Tudo que as etapas compartilham. Da linha em branco em diante, muda durante a execução.
  const ex = {
    cfg,
    localCfg,
    nomeAgente,
    perfil,
    task,
    sessao,
    instrucao,
    pedidoLivre: separado.resto,
    dirTrabalho,
    cli,
    url,
    contexto,
    limitePassos,
    timeoutMs: destinoPrincipal.timeoutMs || PADRAO.local.timeoutMs,
    pensar: typeof pensar === 'boolean' ? pensar : Array.isArray(destinoPrincipal.pensar) ? destinoPrincipal.pensar.includes(papel) || destinoPrincipal.pensar.includes(nomeAgente) : Boolean(destinoPrincipal.pensar),
    fallback,
    destinoAtivo: destinoPrincipal,
    destinoFallback,
    fetchFn,
    log: registrarLog,
    internet: criarPesquisador(cfg, {
      ligado: comInternet,
      nomes: task ? [...exportadosNoContrato(task), ...task.escrita.map((a) => path.basename(a.caminho).replace(/\..*$/, ''))] : [],
      pacotes: () => pacotesDe(dirTrabalho),
      fetchFn: fetchInternet,
      log: registrarLog,
    }),
    tools,
    nomesTools: new Set(tools.map((t) => t.function.name)),
    corrige: Boolean(task) && perfil.base === 'programador' && localCfg.corrigirPeloTeste !== false,
    ctx: { cfg, agente: nomeAgente, agenteId, dir: dirTrabalho, cli, jaRegistrados: new Set(), originais: new Map() },

    recusas: new Map(),
    // Mesmo comando desde a última gravação · respostas cortadas em seguida · total delas na execução.
    rodados: new Map(),
    cortadas: 0,
    cortes: 0,
    modeloAtivo,
    usouFallback: false,
    modo: 'conversa',
    passos: 0,
    passosDasPartes: 0,
    passosAcumulados: 0,
    opcoesTentativa: null,
    promptTokens: 0,
    evalTokens: 0,
    custoUsdReal: 0,
    evalNs: 0,
    ultimoPromptTokens: 0,
    picoContexto: 0,
    ultimoTeste: null,
  };

  let respostaFinal;
  try {
    respostaFinal = await responder(ex, separado.arquivos, promptUsuario);
  } catch (e) {
    if (!estourouContexto(e)) {
      if (cfg.ativo) encerrar(cfg, agenteId, `FALTA: erro no modelo local (${ex.modeloAtivo}) — ${e.message}`, { local: telemetria(ex) });
      throw e;
    }
    respostaFinal = `FALTA: o pedido não cabe no contexto do modelo local (${contexto} tokens). ${DICA_CONTEXTO}`;
  }

  let verificacao = null;
  let tentativasFeitas = 1;
  if (['teste', 'codigo'].includes(perfil.escreve)) {
    verificacao = conferirTrabalho(ex.ctx, task, perfil.base, ex.ultimoTeste, { pronta: ex.modo === 'pronto' });
    const podeTentarLimpo = perfil.base === 'programador'
      && Boolean(task)
      && comandosDeTeste(ex.ctx, task).length > 0
      && Boolean(verificacao.motivo)
      // Edição pronta é do orquestrador: tentar de novo aplicaria a mesma, só que no modelo mais fraco.
      && ex.modo !== 'pronto'
      && !/a falha é do ambiente/i.test(respostaFinal);

    if (podeTentarLimpo) {
      const extras = [];
      for (let i = 1; i < totalTentativas; i++) extras.push({ modelo: ex.modeloAtivo, fallback: false, temperatura: Math.min(0.6, 0.35 + (i - 1) * 0.15) });
      if (tentarFallback && ex.fallback && !ex.usouFallback) extras.push({ modelo: ex.fallback, fallback: true, temperatura: null });

      if (extras.length) {
        let melhor = {
          resposta: respostaFinal,
          verificacao,
          pontos: pontuarVerificacao(verificacao),
          snapshot: capturarArquivos(ex.ctx),
          modelo: ex.modeloAtivo,
          usouFallback: ex.usouFallback,
        };
        for (const extra of extras) {
          if (melhor.pontos.passou) break;
          tentativasFeitas++;
          ex.passosAcumulados += ex.passos + ex.passosDasPartes;
          ex.passos = 0;
          ex.passosDasPartes = 0;
          ex.recusas.clear();
          ex.rodados.clear();
          ex.ultimoTeste = null;
          ex.ultimoPromptTokens = 0;
          ex.modo = 'conversa';
          const novoDest = extra.fallback && ex.destinoFallback ? ex.destinoFallback : resolverDestinoLocal(localCfg, extra.modelo);
          ex.destinoAtivo = novoDest;
          ex.modeloAtivo = novoDest.especOriginal || novoDest.modelo;
          ex.contexto = novoDest.contexto;
          ex.timeoutMs = novoDest.timeoutMs;
          if (extra.fallback) ex.usouFallback = true;
          ex.opcoesTentativa = !ex.pensar && extra.temperatura != null ? { temperature: extra.temperatura } : null;
          restaurarArquivos(ex.ctx.originais);
          registrarLog(`[local] tentativa anterior reprovou (${melhor.verificacao.motivo}); tentando limpo (${tentativasFeitas}) com ${extra.modelo}...`);

          let respNova;
          try {
            respNova = await responder(ex, separado.arquivos, promptUsuario);
          } catch (e) {
            registrarLog(`[local] tentativa limpa com ${extra.modelo} falhou: ${e.message}`);
            continue;
          }
          const confNova = conferirTrabalho(ex.ctx, task, perfil.base, ex.ultimoTeste);
          const pontosNovos = pontuarVerificacao(confNova);
          if (ehMelhorVerificacao(pontosNovos, melhor.pontos)) {
            melhor = {
              resposta: respNova,
              verificacao: confNova,
              pontos: pontosNovos,
              snapshot: capturarArquivos(ex.ctx),
              modelo: ex.modeloAtivo,
              usouFallback: ex.usouFallback,
            };
            registrarLog(`[local] tentativa ${tentativasFeitas} (${ex.modeloAtivo}) melhorou o resultado${pontosNovos.passou ? ' (passou nos testes)' : ''}`);
          } else {
            registrarLog(`[local] tentativa ${tentativasFeitas} (${ex.modeloAtivo}) não superou a melhor anterior; mantendo a melhor`);
          }
        }
        // Restaura estado original e aplica o snapshot vencedor para não sobrar lixo de tentativa descartada.
        restaurarArquivos(ex.ctx.originais);
        restaurarArquivos(melhor.snapshot);
        ex.modeloAtivo = melhor.modelo;
        ex.usouFallback = melhor.usouFallback;
        ex.opcoesTentativa = null;
        respostaFinal = melhor.resposta;
        verificacao = melhor.verificacao;
      }
    }
  }

  const encerrado = cfg.ativo ? encerrar(cfg, agenteId, respostaFinal, { local: telemetria(ex), uso: usoRemoto(ex), ...(verificacao && { gravou: alterados(ex.ctx).length > 0 }) }) : null;
  if (cfg.ativo) anotarExecucao(ex, respostaFinal);
  if (verificacao) {
    const desmentido = verificacao.motivo && /^\W*FEITO\b/m.test(respostaFinal) ? `FALTA: o relato diz FEITO, mas o kit conferiu: ${verificacao.motivo}\n` : '';
    const { usadas } = ex.internet;
    // Teste escrito antes do código falha de propósito: não prova nem desmente a pesquisa.
    if (usadas.length && verificacao.testou && perfil.base !== 'testador') ex.internet.avaliar({ passou: !verificacao.motivo, task: task?.id });
    const pesquisas = usadas.map((u) => `\n- pesquisou na internet: "${u.consulta}" (${u.origem === 'guardada' ? 'nota já guardada' : 'nota nova'}: ${path.basename(u.nota)})`).join('');
    respostaFinal = `${desmentido}${respostaFinal}\n\n${verificacao.texto}${pesquisas}`;
  }
  return {
    agente: nomeAgente,
    modelo: ex.modeloAtivo,
    usouFallback: ex.usouFallback,
    tentativas: tentativasFeitas,
    passos: ex.passosAcumulados + ex.passos + ex.passosDasPartes,
    duracaoMs: Date.now() - inicio,
    tokPorSeg: ex.evalNs > 0 ? +(ex.evalTokens / (ex.evalNs / 1e9)).toFixed(1) : null,
    picoContexto: ex.picoContexto,
    resposta: respostaFinal,
    encerrado,
  };
}

// Atualiza o modelo principal (ou fallback) no padrão global (~/.kit-agentes/padrao.json) ou no projeto (.kit/config.json).
export function definirModeloLocal({ raiz, projeto: noProjeto = false, modelo, fallback = '' }) {
  const destino = noProjeto ? path.join(raiz, '.kit', 'config.json') : path.join(INSTALADO(), 'padrao.json');
  const lido = lerJson(destino);
  if (lido.erro) throw new Error(lido.erro);
  const dados = lido.valor || {};
  // Só o que foi escolhido: gravar o resto congelaria os padrões do kit neste arquivo.
  dados.local = { ativo: true, ...dados.local };
  if (modelo) dados.local.modelo = modelo;
  if (fallback) dados.local.fallback = fallback;
  fs.mkdirSync(path.dirname(destino), { recursive: true });
  fs.writeFileSync(destino, `${JSON.stringify(dados, null, 2)}\n`);
  return { destino, local: (noProjeto ? lerConfig(raiz) : lerPadrao()).local };
}

// Muda uma chave de "local" em bruto (o conteúdo do arquivo). efetivo = o "local" que vale hoje, já com os padrões.
// "-" tira o ajuste deste arquivo; "nuvem" tira o papel do agente local.
export function ajustarLocal(bruto, efetivo, chave, valor) {
  const local = (bruto.local ||= {});
  if (valor.includes('#')) throw new Error('modelo local não tem esforço: use só o nome, por exemplo qwen3.5:9b');
  if (chave === 'ativo') {
    if (!['sim', 'nao', 'não', '-'].includes(valor)) throw new Error('use: configurar local ativo <sim|nao|->');
    if (valor === '-') delete local.ativo;
    else local.ativo = valor === 'sim';
  } else if (['modelo', 'fallback'].includes(chave)) {
    if (valor === 'nuvem') throw new Error(`"nuvem" vale para um papel. Para desligar tudo: configurar local ativo nao`);
    if (valor === '-') delete local[chave];
    else local[chave] = valor;
  } else if (PADRAO.local.papeis.includes(chave)) {
    const papeis = efetivo.papeis || [];
    const fica = valor !== 'nuvem';
    if (fica !== papeis.includes(chave)) local.papeis = fica ? [...papeis, chave] : papeis.filter((p) => p !== chave);
    const { [chave]: _, [PAPEL_AGENTE[chave]]: __, ...outros } = local.modelosPorPapel || {};
    local.modelosPorPapel = fica && valor !== '-' ? { ...outros, [chave]: valor } : outros;
    if (!Object.keys(local.modelosPorPapel).length) delete local.modelosPorPapel;
  } else {
    throw new Error(`"${chave}" não roda no agente local. Use: ativo, modelo, fallback, ${PADRAO.local.papeis.join(', ')}`);
  }
}
