// magpie-agentone 入口：只装配钩子，协议事实见 docs/protocol.md。

import { createRequire } from "node:module"

import {
  BASE,
  ICON,
  MODEL_ID,
  PROVIDER,
  PROVIDER_NAME,
  SDK,
  clientHeaders,
  modelsForConfig,
  stripModelPrefix,
} from "./src/provider.mjs"
import { requestDeviceCode, waitForDeviceToken } from "./src/device.mjs"
import { importLocalToken } from "./src/local.mjs"
import { getSession, successOf, tokenOf, normalizeSecret, looksLikeToken } from "./src/session.mjs"
import { readUsage } from "./src/credits.mjs"
import { AgentOneError, CODES, errorResponse, upstreamMessage } from "./src/errors.mjs"
import { errorText } from "./src/http.mjs"

const VERSION = createRequire(import.meta.url)("./package.json").version

export const AgentOneAuthPlugin = async (_ctx = {}, options = {}) => {
  const fetchImpl = typeof options?.fetch === "function" ? options.fetch : globalThis.fetch
  const localDeps = {
    platform: options?.platform ?? process.platform,
    ...(typeof options?.run === "function" ? { run: options.run } : {}),
    ...(typeof options?.home === "string" ? { home: options.home } : {}),
  }
  // 轮询间隔的 sleep 可以注入：单测里不该真的等 5 秒。
  const sleepOpt = typeof options?.sleep === "function" ? { sleep: options.sleep } : {}

  const complete = async (rawToken) => {
    const token = normalizeSecret(rawToken)
    if (!looksLikeToken(token)) {
      throw new AgentOneError(CODES.BAD_TOKEN, "token 形状不对（AgentOne 的 session token 是 32 位字符）")
    }
    const session = await getSession(token, { fetchImpl })
    if (!session.ok) {
      if (session.reason === CODES.UNAUTHORIZED) {
        throw new AgentOneError(CODES.UNAUTHORIZED, "这个 token 已经失效：请在 AgentOne 里重新登录一次")
      }
      throw new AgentOneError(CODES.UPSTREAM, `校验 token 失败：HTTP ${session.status}`)
    }
    return successOf(token, session.session, session.user)
  }

  const guard = (fn) => async (...args) => {
    try {
      return await fn(...args)
    } catch (error) {
      return { type: "failed", error: errorText(error) || "登录失败" }
    }
  }

  /** 只为了让非 agent-one-auto 的模型回干净的 404，并翻译上游 400。 */
  const relay = async (input, init = {}) => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : String(input?.url ?? "")
    const isChat = /\/chat\/completions(\?|$)/.test(url)
    let body = init.body ?? null

    if (isChat && body != null) {
      const text =
        typeof body === "string"
          ? body
          : body instanceof Uint8Array
            ? new TextDecoder().decode(body)
            : body instanceof ArrayBuffer
              ? new TextDecoder().decode(new Uint8Array(body))
              : ""
      if (text) {
        let payload = null
        try {
          payload = JSON.parse(text)
        } catch {
          payload = null
        }
        if (payload && typeof payload === "object" && typeof payload.model === "string") {
          const wanted = stripModelPrefix(payload.model)
          if (wanted && wanted !== MODEL_ID) {
            return errorResponse(
              "model_not_found",
              `AgentOne 只有 ${MODEL_ID} 一个模型（收到 ${payload.model}）：它在服务端自动路由到上游模型`,
              404
            )
          }
          payload.model = MODEL_ID
          body = JSON.stringify(payload)
        }
      }
    }

    const headers = new Headers(init.headers ?? undefined)
    const res = await fetchImpl(url, { ...init, body, headers })

    // 上游对未知模型回 400 Model unavailable；映射成 404 只搁置这个模型。
    if (res.status === 400) {
      const type = String(res.headers.get("content-type") ?? "")
      if (type.includes("json")) {
        const text = await res.text()
        let said = ""
        try {
          said = upstreamMessage(JSON.parse(text))
        } catch {
          said = ""
        }
        if (/model unavailable/i.test(said)) {
          return errorResponse("model_not_found", said || "模型不可用", 404)
        }
        return new Response(text, { status: 400, headers: res.headers })
      }
    }
    return res
  }

  return {
    config: async (cfg) => {
      cfg.provider ??= {}
      cfg.provider[PROVIDER] ??= {
        name: PROVIDER_NAME,
        npm: SDK,
        api: BASE,
        // 网关没有 /models，未登录也必须有内容，否则界面显示 0 models。
        models: modelsForConfig(),
        searches: false,
      }
    },

    auth: {
      provider: PROVIDER,
      icon: ICON,

      methods: [
        {
          type: "oauth",
          label: "浏览器登录（AgentOne 设备码）",
          async authorize() {
            // authorize 只能有一次快请求：等待用户全在 callback 里。
            const flow = await requestDeviceCode({ fetchImpl })
            return {
              url: flow.verificationUriComplete || flow.verificationUri,
              opened: false,
              method: "auto",
              instructions: flow.userCode
                ? `已打开 agent-one.dev 授权页：登录后确认代码 ${flow.userCode}。确认完自动登录，不需要回来粘贴任何东西。`
                : "请在打开的 agent-one.dev 页面确认登录；确认后自动完成。",
              callback: guard(async (_value, { signal } = {}) => {
                const token = await waitForDeviceToken({ ...flow, fetchImpl, signal, ...sleepOpt })
                return complete(token)
              }),
            }
          },
        },

        {
          type: "oauth",
          label: "本机导入（已登录的 AgentOne 客户端）",
          async authorize() {
            // 只做本地读盘 / 钥匙串查询，毫秒级，不发任何出站请求。
            const found = await importLocalToken(localDeps)
            return {
              url: "",
              opened: true,
              method: "auto",
              instructions: found.token
                ? `已在本机找到 AgentOne 登录态（${found.source}），正在校验…`
                : "没有找到本机登录态：请先在这台机器的 AgentOne 客户端里登录一次，或改用「浏览器登录」。",
              callback: guard(async () => {
                if (!found.token) {
                  const detail = (found.notes ?? []).filter(Boolean).slice(-2).join("；")
                  throw new AgentOneError(
                    CODES.LOCAL_NOT_FOUND,
                    `本机没有找到 AgentOne 登录态${detail ? `（${detail}）` : ""}`
                  )
                }
                return complete(found.token)
              }),
            }
          },
        },

        {
          type: "api",
          label: "AgentOne session token（粘贴）",
          placeholder: "32 位 session token，或 Bearer 后面的那一串",
        },
      ],

      // AgentOne 没有 refresh_token：本机那份变了才是新的新鲜来源。
      async refresh(auth) {
        const current = tokenOf(auth)
        if (!current) return undefined
        let found
        try {
          found = await importLocalToken(localDeps)
        } catch {
          return undefined
        }
        if (!found.token || found.token === current) return undefined
        const session = await getSession(found.token, { fetchImpl })
        if (!session.ok) return undefined
        const who = successOf(found.token, session.session, session.user)
        // 不拿另一个账号的 token 覆盖当前卡片。
        if (auth.uid && who.uid && auth.uid !== who.uid) return undefined
        return {
          access: who.access,
          ...(who.expires ? { expires: who.expires } : {}),
          ...(who.accountId ? { accountId: who.accountId } : {}),
          ...(who.uid ? { uid: who.uid } : {}),
        }
      },

      async loader(getAuth) {
        const auth = await getAuth()
        const token = tokenOf(auth)
        return {
          baseURL: BASE,
          // 未登录也给空 key：让上游回它自己的 401 文案。
          apiKey: token || "",
          headers: clientHeaders(VERSION),
          fetch: relay,
        }
      },

      async usage(getAuth) {
        let auth
        try {
          auth = await getAuth()
        } catch {
          return { windows: [], error: "读取登录态失败" }
        }
        return readUsage(tokenOf(auth), { fetchImpl })
      },
    },

    provider: {
      id: PROVIDER,
      async models() {
        // 网关没有 /models（实测 404），目录是硬编码的一个条目。
        return modelsForConfig()
      },
    },
  }
}

export default AgentOneAuthPlugin

