// 真机冒烟：用插件自己的代码（不是探针）读本机登录态、校验、取额度。
// 不发起对话请求 —— 那要花 credits。
import { AgentOneAuthPlugin } from "../index.mjs"
import { importLocalToken } from "../src/local.mjs"

const found = await importLocalToken({})
console.log("import:", { source: found.source, key: found.key, service: found.service, len: found.token.length, notes: found.notes })

const plugin = await AgentOneAuthPlugin({}, {})
const flow = await plugin.auth.methods[1].authorize()
console.log("authorize.instructions:", flow.instructions)
const result = await flow.callback()
console.log("login result:", { ...result, access: result.access ? `${result.access.slice(0, 4)}…(${result.access.length})` : "" })

const usage = await plugin.auth.usage(async () => ({ access: found.token }))
console.log("usage:", JSON.stringify(usage, null, 2))

const loaded = await plugin.auth.loader(async () => ({ access: found.token }))
console.log("loader:", { baseURL: loaded.baseURL, apiKeyLen: loaded.apiKey.length, headers: loaded.headers })

const models = await plugin.provider.models({}, {})
console.log("models:", Object.keys(models))
