// src/local.mjs —— 本机导入：把「这台机器上已经登录过的 AgentOne」的 token 读出来。
//
// 证据（逆向 AgentOne 1.3.1）：
//   · 前端 `Kp` 是钥匙串封装，走 Tauri 命令 `storage_get_item` / `storage_set_item`
//     → Rust `src/keyring.rs`，service 用应用 identifier `dev.agent-one`；
//   · 存进去的 key 有两个，值完全相同（都是同一枚 session token 的 JSON 字符串）：
//       agent-one-web-auth-token   ← 登录态本体
//       AGENT_ONE_API_KEY          ← provider 配置里持久化下来的 apiKey
//   · Windows 实测（cmdkey /list）：
//       LegacyGeneric:target=agent-one-web-auth-token.dev.agent-one   User: agent-one-web-auth-token
//       LegacyGeneric:target=AGENT_ONE_API_KEY.dev.agent-one          User: AGENT_ONE_API_KEY
//     ⇒ Windows 的目标名是 `<user>.<service>`，blob 是 CredWriteW 写的 UTF-16LE，
//       内容形如 `"<32 字符 token>"`（JSON 字符串）；
//   · macOS / Linux 用 keyring-rs 的对应后端：Keychain 的 generic-password
//     （service = dev.agent-one、account = <key>）/ Secret Service（同样两个属性）。
//
// 这个模块只负责「读」，不校验、不落盘：校验在 index.mjs 里走 get-session。

import os from "node:os"
import path from "node:path"
import fs from "node:fs"

import { normalizeSecret, looksLikeToken } from "./session.mjs"
import { CODES } from "./errors.mjs"

/** 应用 identifier，也是钥匙串里的 service。 */
export const SERVICE = "dev.agent-one"
/** 桌面端用过的 identifier（安装包里还有这一串，做个兜底）。 */
export const ALT_SERVICES = ["dev.agent-one", "com.agentone.app"]
/** 两个 key 值一样，按「登录态本体优先」的顺序试。 */
export const SECRET_KEYS = ["agent-one-web-auth-token", "AGENT_ONE_API_KEY"]

/** 开门钥匙：环境变量与文本文件，都是有钥匙串的平台的逃生口。 */
export const ENV_TOKEN = "MAGPIE_AGENTONE_TOKEN"

const RUN_TIMEOUT_MS = 20_000

/** 起一个子进程，永不抛：非零退出也把 stdout/stderr 交回去。 */
export function defaultRun(file, args = [], { env = process.env, timeout = RUN_TIMEOUT_MS, input } = {}) {
  return import("node:child_process").then(
    ({ spawn }) =>
      new Promise((resolve) => {
        let child
        try {
          child = spawn(file, args, { env, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] })
        } catch (error) {
          resolve({ code: -1, stdout: "", stderr: String(error?.message ?? error) })
          return
        }
        let stdout = ""
        let stderr = ""
        let settled = false
        const finish = (code) => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          resolve({ code: typeof code === "number" ? code : -1, stdout, stderr })
        }
        const timer = setTimeout(() => {
          try {
            child.kill()
          } catch {}
          finish(-2)
        }, Math.max(1_000, timeout))
        child.stdout?.setEncoding?.("utf8")
        child.stderr?.setEncoding?.("utf8")
        child.stdout?.on("data", (chunk) => {
          stdout += chunk
        })
        child.stderr?.on("data", (chunk) => {
          stderr += chunk
        })
        child.on("error", (error) => {
          stderr += String(error?.message ?? error)
          finish(-1)
        })
        child.on("close", (code) => finish(code))
        try {
          if (input !== undefined) child.stdin?.end(input)
          else child.stdin?.end()
        } catch {}
      })
  )
}

/**
 * 读本机登录态。
 * @returns {Promise<{token:string, source:string, key:string, service:string, notes:string[]}>}
 *          token 为空表示没找到；notes 是给用户看的原因（永不含 secret）。
 */
export async function importLocalToken({
  platform = process.platform,
  run,
  env = process.env,
  home = os.homedir(),
  timeout = RUN_TIMEOUT_MS,
} = {}) {
  const exec = run ?? ((file, args, opts) => defaultRun(file, args, { env, timeout, ...opts }))
  const notes = []

  // ① 环境变量 / 文本文件：所有平台可用，Linux 上没有 secret-service 时的正路。
  const fromEnv = normalizeSecret(env[ENV_TOKEN])
  if (looksLikeToken(fromEnv)) {
    return { token: fromEnv, source: ENV_TOKEN, key: "", service: "", notes }
  }
  const fromFile = readTokenFile({ env, home, notes })
  if (looksLikeToken(fromFile)) {
    return { token: fromFile, source: "token file", key: "", service: "", notes }
  }

  // ② 平台钥匙串。
  if (platform === "win32") {
    const hit = await fromWindowsCredential(exec, notes)
    if (hit) return hit
  } else if (platform === "darwin") {
    const hit = await fromMacKeychain(exec, notes)
    if (hit) return hit
  } else if (platform === "linux") {
    const hit = (await fromSecretTool(exec, notes)) || (await fromKeyctl(exec, notes))
    if (hit) return hit
  } else {
    notes.push(`不支持的本机平台：${platform}`)
  }

  return { token: "", source: "", key: "", service: "", notes }
}

function readTokenFile({ env, home, notes }) {
  const candidates = []
  if (env.AGENTONE_TOKEN_FILE) candidates.push(env.AGENTONE_TOKEN_FILE)
  const configHome = env.XDG_CONFIG_HOME || path.join(home, ".config")
  candidates.push(path.join(configHome, "agentone", "token"))
  candidates.push(path.join(home, ".agentone", "token"))
  for (const file of candidates) {
    try {
      const text = fs.readFileSync(file, "utf8")
      const token = normalizeSecret(text)
      if (looksLikeToken(token)) return token
    } catch {
      /* 没有就下一个 */
    }
  }
  return ""
}

// ── Windows：Credential Manager（generic credential）────────────────────────
//
// 只能走 P/Invoke：CredRead 拿到的是 DPAPI 解开后的明文 blob，纯 JS 无法解密。
// 用 -EncodedCommand 传脚本（UTF-16LE base64），目标名走环境变量，避免注入与转义。
const PS_READ = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class MagpieAgentOneCred {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct CREDENTIAL {
        public UInt32 Flags;
        public UInt32 Type;
        public IntPtr TargetName;
        public IntPtr Comment;
        public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
        public UInt32 CredentialBlobSize;
        public IntPtr CredentialBlob;
        public UInt32 Persist;
        public UInt32 AttributeCount;
        public IntPtr Attributes;
        public IntPtr TargetAlias;
        public IntPtr UserName;
    }

    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool CredRead(string target, UInt32 type, UInt32 flags, out IntPtr credential);

    [DllImport("advapi32.dll")]
    static extern void CredFree(IntPtr buffer);

    public static string ReadBase64(string target) {
        IntPtr ptr;
        if (!CredRead(target, 1, 0, out ptr)) { return null; }
        try {
            CREDENTIAL cred = Marshal.PtrToStructure<CREDENTIAL>(ptr);
            if (cred.CredentialBlobSize == 0) { return ""; }
            byte[] blob = new byte[cred.CredentialBlobSize];
            Marshal.Copy(cred.CredentialBlob, blob, 0, (int)cred.CredentialBlobSize);
            return Convert.ToBase64String(blob);
        } finally {
            CredFree(ptr);
        }
    }
}
'@
$target = $env:MAGPIE_AGENTONE_TARGET
if ([string]::IsNullOrWhiteSpace($target)) { exit 2 }
$value = [MagpieAgentOneCred]::ReadBase64($target)
if ($null -eq $value) { exit 3 }
$value
exit 0
`

async function fromWindowsCredential(exec, notes) {
  const script = Buffer.from(PS_READ, "utf16le").toString("base64")
  const args = ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", script]
  let lastError = ""
  for (const service of ALT_SERVICES) {
    for (const key of SECRET_KEYS) {
      // CredRead 的目标名是 `<user>.<service>`（cmdkey 里看到的 LegacyGeneric target）。
      const target = `${key}.${service}`
      const res = await exec("powershell", args, { env: { ...process.env, MAGPIE_AGENTONE_TARGET: target } })
      if (res.code === 0) {
        const token = normalizeSecret(decodeWindowsBlob(res.stdout))
        if (looksLikeToken(token)) return { token, source: "Windows 凭据管理器", key, service, notes }
        notes.push(`${target}：内容不像 token`)
        continue
      }
      if (res.code === 3) {
        notes.push(`${target}：没有这条凭据`)
        continue
      }
      lastError = `${target}：powershell 退出码 ${res.code}${trimError(res.stderr)}`
      notes.push(lastError)
      // 脚本本身起不来（没有 PowerShell / Add-Type 被策略拦下）就不要再试剩下的组合。
      if (res.code === -1 || res.code === -2) return null
    }
  }
  if (lastError) notes.push("Windows 凭据读取失败，可以改用「浏览器登录」或粘贴 token")
  return null
}

/** Windows 的 blob 是 UTF-16LE，尾部带 \0；base64 由 PowerShell 输出。 */
export function decodeWindowsBlob(stdout) {
  const b64 = String(stdout ?? "").trim().split(/\r?\n/).pop()?.trim() ?? ""
  if (!b64) return ""
  let bytes
  try {
    bytes = Buffer.from(b64, "base64")
  } catch {
    return ""
  }
  let text = bytes.toString("utf16le")
  // 万一某个平台写的是 UTF-8（旧版 / 手改），按可打印比例挑一个。
  if (!/^[\x20-\x7e"'{}[\]:,\s]+$/.test(text)) {
    const utf8 = bytes.toString("utf8")
    if (/^[\x20-\x7e"'{}[\]:,\s]+$/.test(utf8)) text = utf8
  }
  return text.replace(/\u0000+$/g, "").replace(/\0+$/g, "")
}

// ── macOS：Keychain generic password ────────────────────────────────────────
async function fromMacKeychain(exec, notes) {
  for (const service of ALT_SERVICES) {
    for (const key of SECRET_KEYS) {
      const res = await exec("security", ["find-generic-password", "-s", service, "-a", key, "-w"], {})
      if (res.code === 0) {
        const token = normalizeSecret(res.stdout)
        if (looksLikeToken(token)) return { token, source: "macOS 钥匙串", key, service, notes }
        notes.push(`${service}/${key}：内容不像 token`)
        continue
      }
      // 44 = item could not be found
      notes.push(`${service}/${key}：security 退出码 ${res.code}${trimError(res.stderr)}`)
      if (res.code === -1 || res.code === -2) return null
    }
  }
  return null
}

// ── Linux：Secret Service（secret-tool）/ kernel keyring（keyctl）────────────
const SECRET_TOOL_ATTRS = [
  ["service", "username"],
  ["service", "user"],
  ["service", "account"],
  ["application", "username"],
  ["target"],
]

async function fromSecretTool(exec, notes) {
  for (const service of ALT_SERVICES) {
    for (const key of SECRET_KEYS) {
      for (const attrs of SECRET_TOOL_ATTRS) {
        const args = ["lookup"]
        if (attrs.length === 1) args.push(attrs[0], service)
        else args.push(attrs[0], service, attrs[1], key)
        const res = await exec("secret-tool", args, {})
        if (res.code === 0) {
          const token = normalizeSecret(res.stdout)
          if (looksLikeToken(token)) return { token, source: "Secret Service", key, service, notes }
        }
        if (res.code === -1) {
          notes.push("没有 secret-tool（libsecret 未安装），跳过 Secret Service")
          return null
        }
      }
    }
  }
  notes.push("Secret Service 里没找到 AgentOne 登录态")
  return null
}

async function fromKeyctl(exec, notes) {
  for (const service of ALT_SERVICES) {
    for (const key of SECRET_KEYS) {
      const desc = `${service}:${key}`
      const search = await exec("keyctl", ["search", "@u", "user", desc], {})
      if (search.code !== 0) {
        if (search.code === -1) {
          notes.push("没有 keyctl / keyutils，跳过 kernel keyring")
          return null
        }
        continue
      }
      const id = String(search.stdout ?? "").trim().split(/\s+/).pop() ?? ""
      if (!/^\d+$/.test(id)) continue
      const print = await exec("keyctl", ["print", id], {})
      if (print.code !== 0) continue
      const token = normalizeSecret(print.stdout)
      if (looksLikeToken(token)) return { token, source: "kernel keyring", key, service, notes }
    }
  }
  return null
}

function trimError(stderr) {
  const text = String(stderr ?? "").trim().replace(/\s+/g, " ")
  return text ? ` · ${text.slice(0, 160)}` : ""
}

/** 给用户看的一句话：找不到时到底为什么。 */
export function localImportHint(result) {
  if (result?.token) return ""
  const detail = (result?.notes ?? []).filter(Boolean).slice(-2).join("；")
  return `${CODES.LOCAL_NOT_FOUND}: 本机没有找到 AgentOne 登录态${detail ? `（${detail}）` : ""}`
}
