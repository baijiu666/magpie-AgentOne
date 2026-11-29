# Changelog

## 0.1.0 — 2026-11-29

首个版本。逆向 `AgentOne_1.3.1_x64-setup.exe`（Tauri v2）后实现：

- 登录：浏览器设备码（RFC 8628，`POST /api/auth/device/code` + `device/token`，授权页 `agent-one.dev/device`）。
- 登录：本机导入 —— 读本机已登录 AgentOne 的钥匙串条目（Windows 凭据管理器实测；macOS Keychain / Linux Secret Service + kernel keyring 按 keyring-rs 约定实现）。
- 登录：粘贴 session token。
- 模型：`agent-one-auto`（context 100000 / output 32000 / 工具 / 图片 / PDF / 推理）。
- 额度：`/api/auth/customer/state` → credits 窗口（免费档 100 credits/月）。
- 续期：没有 refresh_token；只有「本机钥匙串里的 token 变了」这一条路，且必须同一 `uid`。
- 请求接管：`/api/openai-compat/v1` OpenAI 兼容转发；未知模型直接 404，上游 `Model unavailable` 翻成 404。
