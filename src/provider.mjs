// src/provider.mjs —— AgentOne 的固定事实：地址、端点、模型表、图标。
//
// 全部来自 2026-11-29 对 AgentOne_1.3.1_x64-setup.exe（Tauri v2, release 1.3.1）的逆向与真机实测：
//   · 前端资源（122 个 asset）从 exe 里 brotli 解出，登录逻辑在 index-*.js；
//   · 官方客户端对 https://www.agent-one.dev 用 better-auth，插件列表里有 @better-auth/device-authorization；
//   · 模型表在客户端是**硬编码的一个条目**：mh["agent-one"].models.auto = { id: "agent-one-auto",
//     name: "Default", limit: { context: 100000, output: 32000 } }；
//   · 网关是 https://www.agent-one.dev/api/openai-compat/v1（OpenAI 兼容，Bearer 鉴权），
//     实测 /models 是 Next.js 404，所以模型表只能静态写死。

export const PROVIDER = "agentone"
export const PROVIDER_NAME = "AgentOne"

/** 站点与网关。chat 走 `${BASE}/chat/completions`，账号/额度/登录都在 ORIGIN 下。 */
export const ORIGIN = "https://www.agent-one.dev"
export const BASE = `${ORIGIN}/api/openai-compat/v1`
export const SDK = "@ai-sdk/openai-compatible"

/** 官方客户端的 OAuth client_id（POST /api/auth/device/code 里的 client_id）。 */
export const CLIENT_ID = "agent-one-desktop"
/** 官方客户端版本；只用于 user-agent，服务端不校验。 */
export const CLIENT_VERSION = "1.3.1"

/** better-auth 的端点（baseURL 就是 ORIGIN，没有 /api/auth 前缀的 basePath 变量）。 */
export const DEVICE_CODE_PATH = "/api/auth/device/code"
export const DEVICE_TOKEN_PATH = "/api/auth/device/token"
export const SESSION_PATH = "/api/auth/get-session"
export const CUSTOMER_STATE_PATH = "/api/auth/customer/state"
/** RFC 8628 的 grant_type —— 客户端里写作 SO。 */
export const GRANT_TYPE = "urn:ietf:params:oauth:grant-type:device_code"

export const REQUEST_TIMEOUT_MS = 20_000
/** 设备码默认值：服务端会给 expires_in=1800 / interval=5，这里只是兜底。 */
export const DEVICE_TTL_MS = 1_800_000
export const DEVICE_INTERVAL_S = 5
/** 客户端打开授权页的地址（服务端也会在 device/code 里下发同一个）。 */
export const VERIFICATION_URI = `${ORIGIN}/device`

/** 唯一的模型 id。客户端里 provider 前缀是 `agent-one.`，裸 id 是 `agent-one-auto`。 */
export const MODEL_ID = "agent-one-auto"
export const CONTEXT_WINDOW = 100_000
export const MAX_OUTPUT_TOKENS = 32_000

/**
 * 插件图标：官方图标（exe 里的 icon-dark-raw.svg）加了深色圆角底。
 * ⚠ 两处都要写：auth.icon 管供应商卡片，package.json 的 magpie.icon 管插件卡片。
 */
export const ICON =
  "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjQ1NiAxNTYgMjg4IDI4OCI+PHJlY3QgeD0iNDU2IiB5PSIxNTYiIHdpZHRoPSIyODgiIGhlaWdodD0iMjg4IiByeD0iNjQiIGZpbGw9IiMxMTE4MjciLz48cGF0aCBkPSJNIDQ4MCAxODAgTCA2NjAgMTgwIEwgNzIwIDI0MCBMIDcyMCA0MjAgTCA2NjAgNDIwIEwgNjAwIDM2MCBMIDU0MCAzNjAgTCA0ODAgNDIwIEwgNDgwIDE4MCBaIE0gNjAwIDM2MCBMIDY2MCAzNjAgTCA2NjAgMjQwIEwgNTQwIDI0MCBMIDU0MCAzMDAgTCA2MDAgMzAwIEwgNjAwIDM2MCBaIiBmaWxsPSIjZmZmZmZmIiBmaWxsLXJ1bGU9ImV2ZW5vZGQiLz48L3N2Zz4="

/**
 * 模型事实（逆向自客户端静态表 + 2026-11-29 真机实测）：
 *   · agent-one-auto 是网关里的「自动路由」：请求被派给上游某个模型（实测被派到
 *     nvidia/nemotron-3.5-lightning-free），响应里的 `model` 字段是上游 id 而不是 agent-one-auto；
 *   · 每次请求扣 credits（实测一次 18+8 token 的调用扣 0.4 credits），所以 **不是免费模型**；
 *   · 客户端给它标 tool_call / attachment / reasoning，输入模态 text+image+file。
 *
 * cost 给 0 的原因是计费在 credits（见 auth.usage 的 credits 窗口），不是按 token 计价。
 */
export function modelEntry() {
  return {
    id: MODEL_ID,
    name: "AgentOne Auto",
    api: { id: MODEL_ID, url: BASE, npm: SDK },
    status: "active",
    default: true,
    limit: { context: CONTEXT_WINDOW, output: MAX_OUTPUT_TOKENS },
    tool_call: true,
    toolcall: true,
    attachment: true,
    reasoning: true,
    modalities: { input: ["text", "image", "pdf"], output: ["text"] },
    capabilities: {
      temperature: true,
      reasoning: true,
      toolcall: true,
      attachment: true,
      input: { text: true, image: true, pdf: true },
      output: { text: true },
    },
    cost: { input: 0, output: 0, cache: { read: 0, write: 0 } },
  }
}

/** `{id: entry}` —— config 钩子和 provider.models 都要这个形状；未登录也必须有内容。 */
export function modelsForConfig() {
  return { [MODEL_ID]: modelEntry() }
}

/** provider.models 的静态兜底：网关没有 /models，所以这里就是全部答案。 */
export const modelsForProvider = modelsForConfig

/** magpie 可能把 `agentone/agent-one-auto` 整串递过来；上游只认裸 id。 */
export function stripModelPrefix(model) {
  const raw = String(model ?? "").trim()
  return raw.startsWith(`${PROVIDER}/`) ? raw.slice(PROVIDER.length + 1) : raw
}

/** 只加一个能自证身份的 UA：网关只按 Bearer 鉴权，实测不需要客户端指纹头。 */
export function clientHeaders(version = "0.0.0") {
  return { "user-agent": `magpie-agentone/${version}` }
}
