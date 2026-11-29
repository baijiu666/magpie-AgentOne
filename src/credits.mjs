// src/credits.mjs —— 额度：GET /api/auth/customer/state → magpie 的 usage 形状。
//
// 官方客户端就是用这个接口画「Plan / credits」的（reverse: `vu.customer.state()`），
// 它返回 Polar 的 customer 结构。2026-11-29 实测（免费账号）：
//
//   active_subscriptions[0] = { status:"active", amount:0, currency:"usd",
//                               recurring_interval:"month",
//                               current_period_end:"2026-12-29T06:20:00.779466Z",
//                               cancel_at_period_end:false }
//   active_meters[0]        = { consumed_units:0.4, credited_units:100, balance:99.6 }
//
// ⇒ 免费档 100 credits/月，按自然月重置；每花一次都在 consumed_units 上累加。

import { CUSTOMER_STATE_PATH, ORIGIN, REQUEST_TIMEOUT_MS } from "./provider.mjs"
import { request } from "./http.mjs"
import { CODES } from "./errors.mjs"

export async function readCustomerState(token, { fetchImpl = globalThis.fetch, origin = ORIGIN, timeout = REQUEST_TIMEOUT_MS } = {}) {
  const res = await request(`${origin}${CUSTOMER_STATE_PATH}`, {
    token,
    fetchImpl,
    timeout,
    headers: { accept: "application/json" },
  })
  return res
}

const num = (value) => (Number.isFinite(Number(value)) ? Number(value) : null)

function isoOr(value) {
  const text = String(value ?? "").trim()
  if (!text) return undefined
  const ms = Date.parse(text)
  return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined
}

/** 把 Polar 的 customer 折叠成 magpie 的 usage。纯函数，便于单测。 */
export function usageFromCustomer(state) {
  const customer = state && typeof state === "object" ? state : {}
  const sub = Array.isArray(customer.active_subscriptions) ? customer.active_subscriptions[0] : null
  const meters = Array.isArray(customer.active_meters) ? customer.active_meters.filter(Boolean) : []

  const periodEnd = isoOr(sub?.current_period_end ?? meters[0]?.current_period_end)
  const amount = num(sub?.amount)
  const currency = String(sub?.currency ?? "").trim().toUpperCase()
  const plan = !sub ? "Free" : amount && amount > 0 ? `${currency || "USD"} ${amount}/${sub?.recurring_interval || "mo"}` : "Free"

  const windows = []
  if (meters.length > 0) {
    let consumed = 0
    let credited = 0
    let balance = 0
    let hasLimit = false
    for (const meter of meters) {
      const c = num(meter.consumed_units)
      const l = num(meter.credited_units)
      const b = num(meter.balance)
      if (c !== null) consumed += c
      if (l !== null) {
        credited += l
        if (l > 0) hasLimit = true
      }
      if (b !== null) balance += b
    }
    consumed = round2(consumed)
    credited = round2(credited)
    balance = round2(balance)
    // used 必填：耗尽的号要能沉底，不能因为「没上报」被当成 0%（HOOKS §十一）。
    const used = hasLimit ? Math.max(0, round2((consumed / credited) * 100)) : 0
    windows.push({
      name: "Credits",
      used,
      ...(hasLimit
        ? { amount: consumed, limit: credited, unit: "credits", display: `${fmt(consumed)} / ${fmt(credited)} credits` }
        : { aside: true, display: `${fmt(balance)} credits（上限未知）` }),
      ...(periodEnd ? { resetsAt: periodEnd } : {}),
    })
  } else {
    // 没有任何 meter：只展示，不参与路由打分。
    windows.push({ name: "Credits", used: 0, aside: true, display: "上限未知" })
  }

  const balanceText = meters.length > 0 ? `${fmt(round2(meters.reduce((sum, m) => sum + (num(m.balance) ?? 0), 0)))} credits` : undefined

  return {
    plan,
    ...(customer.name || customer.email ? { user: String(customer.name || customer.email) } : {}),
    ...(periodEnd ? { until: periodEnd } : {}),
    ...(sub ? { renew: sub.cancel_at_period_end ? "off" : "auto" } : {}),
    ...(balanceText ? { balance: balanceText } : {}),
    windows,
  }
}

function round2(value) {
  return Math.round(value * 100) / 100
}

function fmt(value) {
  return Number(value).toLocaleString("en-US", { maximumFractionDigits: 2 })
}

/**
 * auth.usage 的实现：读不到就退化成一条 error 文案，绝不返回空 windows 让卡片显示「剩余 100%」。
 */
export async function readUsage(token, { fetchImpl = globalThis.fetch } = {}) {
  if (!token) return { windows: [], error: "没有登录态", signIn: "expired" }
  let res
  try {
    res = await readCustomerState(token, { fetchImpl })
  } catch (error) {
    return { windows: [], error: `读取额度失败：${error?.message ?? error}` }
  }
  if (res.status === 401 || res.status === 403) {
    return { windows: [], error: "登录已失效，请重新登录", signIn: "expired" }
  }
  if (!res.ok || !res.json) {
    return { windows: [], error: `读取额度失败：HTTP ${res.status}` }
  }
  try {
    return usageFromCustomer(res.json)
  } catch (error) {
    return { windows: [], error: `额度数据解析失败：${error?.message ?? error}` }
  }
}

export { CODES }
