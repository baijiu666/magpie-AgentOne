// src/errors.mjs —— 稳定错误码 + OpenAI 形状的错误体。
//
// 词表（机器读）与文案（人读）分开：宿主只拿得到状态码，用户只看到 message。

export const CODES = Object.freeze({
  UNAUTHORIZED: "unauthorized",
  DEVICE_EXPIRED: "device_code_expired",
  DEVICE_DENIED: "device_code_denied",
  LOCAL_NOT_FOUND: "local_token_not_found",
  LOCAL_UNSUPPORTED: "local_import_unsupported",
  BAD_TOKEN: "invalid_token",
  NETWORK: "network_error",
  UPSTREAM: "upstream_error",
})

export class AgentOneError extends Error {
  constructor(code, message, extra = {}) {
    super(message)
    this.name = "AgentOneError"
    this.code = code
    Object.assign(this, extra)
  }
}

/** OpenAI 形状的错误体：上游自己的错误就是这种形状，插件内部错误也照写。 */
export function errorBody(code, message, type = "invalid_request_error") {
  return { error: { message, type, code } }
}

export function errorResponse(code, message, status = 400, type = "invalid_request_error") {
  return new Response(JSON.stringify(errorBody(code, message, type)), {
    status,
    headers: { "content-type": "application/json" },
  })
}

/** 上游错误里抽 message/code，抽不到就给整段文本。 */
export function upstreamMessage(payload, fallback = "") {
  if (payload && typeof payload === "object") {
    const err = payload.error
    if (typeof err === "string" && err.trim()) return err.trim()
    if (err && typeof err === "object") {
      const text = err.message ?? err.error_description ?? err.code
      if (typeof text === "string" && text.trim()) return text.trim()
    }
    for (const key of ["message", "error_description", "detail"]) {
      const text = payload[key]
      if (typeof text === "string" && text.trim()) return text.trim()
    }
  }
  return String(fallback || "").trim()
}

/** 设备码流程里服务端回的 error 字段。 */
export function deviceTokenError(payload) {
  const code = typeof payload?.error === "string" ? payload.error : ""
  return code.trim()
}
