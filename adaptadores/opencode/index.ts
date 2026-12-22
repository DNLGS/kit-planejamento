// OpenCode V2: traduz os eventos do plugin para o núcleo em ~/.kit-agentes. Gerado pelo kit; não edite aqui.
import { Plugin } from "@opencode/plugin"
import { spawn } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"

const CASA = "{{NUCLEO}}"
const modulo = (f: string) => import(pathToFileURL(path.join(CASA, f)).href) as Promise<any>

const ACAO: Record<string, string> = {
  read: "ler", grep: "buscar", glob: "listar", edit: "editar", patch: "editar", write: "criar", shell: "shell",
  webfetch: "web", websearch: "web", subagent: "delegar", skill: "mcp", execute: "mcp", question: "mcp",
}
const CONHECIDAS = new Set(Object.keys(ACAO))

export default Plugin.define({
  id: "kit",
  async setup(ctx: any) {
    const { lerConfig } = await modulo("nucleo/config.mjs")
    const { preparar, vincular, encerrar } = await modulo("nucleo/despacho.mjs")
    const ev = await modulo("nucleo/eventos.mjs")
    const { garantirPasta, lerEstado } = await modulo("nucleo/estado.mjs")
    const { comandoCli } = await modulo("adaptadores/gerar.mjs")
    const { doKit } = await modulo("nucleo/despacho.mjs")

    const cfgAtual = () => lerConfig(ctx.location.directory)
    const registrar = (onde: string, e: any) => {
      try {
        const c = cfgAtual()
        if (c.ativo) fs.appendFileSync(path.join(garantirPasta(c.principal), "erros.log"), `${new Date().toISOString()} ${onde} ${e?.stack || e}\n`)
      } catch {}
    }

    const pais = new Map<string, string | null>()
    const paiDe = async (sessionID: string) => {
      if (!pais.has(sessionID)) {
        const r: any = await ctx.session.get({ sessionID })
        pais.set(sessionID, (r?.data ?? r)?.parentID || null)
      }
      return pais.get(sessionID)
    }

    await ctx.tool.hook("execute.before", async (e: any) => {
      const cfg = cfgAtual()
      const i = e.input || {}
      let sub = doKit(e.agent)
      let motivo: string | null = null
      try {
        sub ||= Boolean(await paiDe(e.sessionID))
        const acao = ACAO[e.tool] || "mcp"
        if (!sub && acao === "delegar" && cfg.ativo) {
          const r = preparar({ cfg, agente: i.agent, prompt: i.prompt, ia: "opencode", cli: comandoCli(), sessao: e.sessionID })
          if (r.negar) motivo = r.negar
          else i.prompt = r.prompt
        } else {
          const alvo = i.path || i.filePath
          motivo = ev.antes({
            cfg, ia: "opencode", agenteId: e.sessionID, agente: e.agent, sub, acao: sub || CONHECIDAS.has(e.tool) ? acao : "outra",
            caminho: alvo ? path.resolve(cfg.raiz, alvo) : undefined, comando: i.command, dir: cfg.raiz, cli: comandoCli(),
            faixa: i.offset || i.limit ? { ini: Number(i.offset) || 1, qtd: Number(i.limit) || undefined } : undefined,
          })
        }
      } catch (erro: any) {
        registrar("execute.before", erro)
        // Erro do kit: trava o subagente, mas não o agente principal.
        if (sub && cfg.ativo) motivo = `erro interno: ${erro?.message}. Devolva ao orquestrador`
      }
      if (motivo) throw new Error(`[kit] ${motivo}`)
    })

    await ctx.tool.hook("execute.after", async (e: any) => {
      if (!["edit", "write", "patch"].includes(e.tool) || e.status !== "completed") return
      try {
        const alvo = e.input?.path || e.input?.filePath
        const aviso = alvo && ev.depoisDeEditar(path.resolve(ctx.location.directory, alvo), e.sessionID)
        if (aviso) e.result = { ...e.result, content: [...(Array.isArray(e.result?.content) ? e.result.content : []), { type: "text", text: `[kit] ${aviso}` }] }
      } catch (erro) {
        registrar("execute.after", erro)
      }
    })

    const vistas = new Set<string>()
    await ctx.session.hook("prompt", async (e: any) => {
      try {
        const cfg = cfgAtual()
        if (!cfg.ativo) return
        const texto = String(e.prompt?.text ?? "")
        if (/\[kit:[0-9a-f]{8}\]/.test(texto)) {
          vincular(cfg, e.sessionID, null, texto)
          return
        }
        if (texto.startsWith("[kit]") || (await paiDe(e.sessionID))) return
        const blocos = [vistas.has(e.sessionID) ? "" : ev.aoIniciar(cfg), ev.aoPedir(cfg, texto)].filter(Boolean)
        vistas.add(e.sessionID)
        if (blocos.length) e.prompt.text = `<kit>\n${blocos.join("\n\n")}\n</kit>\n\n${texto}`
      } catch (erro) {
        registrar("prompt", erro)
      }
    })

    // A suíte roda em processo separado para não travar o servidor do OpenCode.
    const rodarSuite = (raiz: string, sessao: string) => new Promise<{ codigo: number; texto: string }>((ok) => {
      const p = spawn("node", [path.join(CASA, "cli.mjs"), "testar"], { cwd: raiz, windowsHide: true, env: { ...process.env, KIT_SESSAO: sessao } })
      let texto = ""
      p.stdout.on("data", (d) => (texto += d))
      p.stderr.on("data", (d) => (texto += d))
      p.on("error", (er) => ok({ codigo: -1, texto: er.message }))
      p.on("close", (codigo) => ok({ codigo: codigo ?? -1, texto }))
    })

    const ocupadas = new Set<string>()
    const terminou = async (sessionID: string) => {
      const cfg = cfgAtual()
      if (!cfg.ativo) return
      const estado = lerEstado(cfg.principal)
      if (estado.agentes[sessionID]) {
        const r: any = await ctx.session.context({ sessionID })
        const msgs: any[] = Array.isArray(r) ? r : r?.data || r?.messages || []
        const ultima = msgs.filter((m) => m.type === "assistant").at(-1)
        encerrar(cfg, sessionID, (ultima?.content || []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("\n"))
        return
      }
      if ((await paiDe(sessionID)) || ocupadas.has(sessionID)) return
      // Com agente trabalhando em segundo plano o teste ainda pode estar vermelho de propósito.
      const vivos = Object.values(estado.agentes).some((a: any) => !a.fim && Date.now() - a.inicio < 2 * 3600e3)
      if (vivos) return
      ocupadas.add(sessionID)
      try {
        if (ev.precisaTestar(cfg, sessionID)) {
          const s = await rodarSuite(cfg.raiz, sessionID)
          if (s.codigo !== 0) {
            await ctx.session.prompt({ sessionID, text: `[kit] ${ev.motivoFalha(s.texto)}`, delivery: "queue" })
            return
          }
          await ctx.session.synthetic({ sessionID, text: "[kit] Testes: PASSOU", resume: false })
        }
        const build = ev.pedirBuild(cfg, sessionID, comandoCli())
        if (build) await ctx.session.prompt({ sessionID, text: `[kit] ${build}`, delivery: "queue" })
      } finally {
        ocupadas.delete(sessionID)
      }
    }

    const controle = new AbortController()
    void (async () => {
      try {
        for await (const e of ctx.event.subscribe({ signal: controle.signal })) {
          const id = e?.data?.sessionID
          if (id && e.type === "session.execution.succeeded") void terminou(id).catch((erro) => registrar(e.type, erro))
        }
      } catch {}
    })()
    return () => controle.abort()
  },
})
