// AgentOne 的固定事实：地址、端点、模型表、图标。逆向依据见 docs/protocol.md。

export const PROVIDER = "agentone"
export const PROVIDER_NAME = "AgentOne"

/** 站点与网关。 */
export const ORIGIN = "https://www.agent-one.dev"
export const BASE = `${ORIGIN}/api/openai-compat/v1`
export const SDK = "@ai-sdk/openai-compatible"

export const CLIENT_ID = "agent-one-desktop"

export const DEVICE_CODE_PATH = "/api/auth/device/code"
export const DEVICE_TOKEN_PATH = "/api/auth/device/token"
export const SESSION_PATH = "/api/auth/get-session"
export const CUSTOMER_STATE_PATH = "/api/auth/customer/state"
/** RFC 8628 的 grant_type，客户端里写作 SO。 */
export const GRANT_TYPE = "urn:ietf:params:oauth:grant-type:device_code"

export const REQUEST_TIMEOUT_MS = 20_000
/** 服务端会给 expires_in=1800 / interval=5，这里只是兜底。 */
export const DEVICE_TTL_MS = 1_800_000
export const DEVICE_INTERVAL_S = 5
export const VERIFICATION_URI = `${ORIGIN}/device`

/** 唯一的模型 id。客户端 provider 前缀是 agent-one.。 */
export const MODEL_ID = "agent-one-auto"
export const CONTEXT_WINDOW = 100_000
export const MAX_OUTPUT_TOKENS = 32_000

/** 必须与 package.json 的 magpie.icon 一致。 */
export const ICON =
  "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjQ1NiAxNTYgMjg4IDI4OCI+PHJlY3QgeD0iNDU2IiB5PSIxNTYiIHdpZHRoPSIyODgiIGhlaWdodD0iMjg4IiByeD0iNjQiIGZpbGw9IiMxMTE4MjciLz48cGF0aCBkPSJNIDQ4MCAxODAgTCA2NjAgMTgwIEwgNzIwIDI0MCBMIDcyMCA0MjAgTCA2NjAgNDIwIEwgNjAwIDM2MCBMIDU0MCAzNjAgTCA0ODAgNDIwIEwgNDgwIDE4MCBaIE0gNjAwIDM2MCBMIDY2MCAzNjAgTCA2NjAgMjQwIEwgNTQwIDI0MCBMIDU0MCAzMDAgTCA2MDAgMzAwIEwgNjAwIDM2MCBaIiBmaWxsPSIjZmZmZmZmIiBmaWxsLXJ1bGU9ImV2ZW5vZGQiLz48L3N2Zz4="

/** 模型事实与实测见 docs/protocol.md「模型行为」。 */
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

export function modelsForConfig() {
  return { [MODEL_ID]: modelEntry() }
}

export function stripModelPrefix(model) {
  const raw = String(model ?? "").trim()
  return raw.startsWith(`${PROVIDER}/`) ? raw.slice(PROVIDER.length + 1) : raw
}

export function clientHeaders(version = "0.0.0") {
  return { "user-agent": `magpie-agentone/${version}` }
}
