// 静态扫描：写接口里的「枚举字段静默归一」。
//
// 第 73 轮 P1-2：全仓有 60 处 `x === 'ap' ? 'ap' : 'ar'`、`DEBT_KIND[k] ? k : 'bank'` 这种写法。
// 拼错一个字（'apx'、'principle'、'rwrok'）不报错，直接按默认值记进账：
// 应付记成应收、付息记成还本、进项票记成销项 —— 接口回 ok，事后查不出来。
// 规则：写接口（POST/PATCH/PUT）里的枚举字段必须走 enum-contract.js 的 pickEnum()：
//   · 不传 / 空  → 用默认值（本来就是合法用法）
//   · 传了不认识 → 400 code:'bad_enum'（绝不能悄悄换成另一个值）
// 读接口（GET）不在此列：读操作传错 type 归一成 ar 是无害的，也不该 400 一个查询。

import { writeRoutes } from './money-scan.mjs'

// 形如 `b.type === 'ap' ? 'ap' : 'ar'`、`body.kind === 'in' ? 'in' : 'out'`，
// 也形如 `String(x || 'ar') === 'ap' ? 'ap' : 'ar'`（比对的是字面量本身）
const TERNARY = /(?:===|==)\s*(['"])([A-Za-z_$][\w$]*)\1\s*\?\s*\1\2\1\s*:\s*(['"])([A-Za-z_$][\w$]*)\3/g
// 形如 `ENUM_MAP[x] ? x : 'other'`、`RW_KIND[body.kind] ? body.kind : 'rework'`
const LOVMAP = /\b[A-Z][A-Z0-9_]{2,}\[\s*([A-Za-z_$][\w$.]*)\s*\]\s*\?\s*([A-Za-z_$][\w$.]*)\s*:\s*(['"])/g

// 已人工核实「归一是故意的、且不涉及账务方向」的白名单，必须写清理由。
// 新增条目等于承认这里允许静默归一 —— 加之前先问：拼错会不会把账记反？
export const ENUM_ALLOW = [
  { path: '/advances', why: '上一行 DIR_OK 白名单已把 in/out/收/付/预收/预付 校验并 400，这次三元只是把中文同义词映射成 in/out' },
  { path: '/staff-perms', why: 'scope 只有 own/all 两档，最坏是多看一眼别人的单，不动账；且 mods 已按 STAFF_MOD_LABEL 过滤' },
  { path: '/import-all', why: 'mode 只有 merge/replace，且 replace 必须 confirm 写「覆盖」才过，写错字母会走 merge 不丢数据' },
  { path: '/collect-config', why: '命中的是 partyDunMap() 帮助函数的内部缓存 key，不是用户入参' },
]

export function scanSilentEnum(src) {
  const allow = new Set(ENUM_ALLOW.map((a) => a.path))
  const bad = []
  for (const r of writeRoutes(src)) {
    if (allow.has(r.path)) continue
    const hits = []
    for (const m of r.code.matchAll(TERNARY)) hits.push(m[0].replace(/\s+/g, ' '))
    for (const m of r.code.matchAll(LOVMAP)) {
      // `X ? X : 'lit'` 这种才是「查表兜底」；查表给的是不同来源变量就跳过
      const key = m[1].split('.').pop()
      const val = m[2].split('.').pop()
      if (key !== val) continue
      hits.push(m[0].split('\n')[0].replace(/\s+/g, ' '))
    }
    if (hits.length) bad.push({ method: r.method, path: r.path, hits })
  }
  return bad
}

// ── account_id 必须走 pickAcc()（第 73 轮 P1-1）──
// 以前「收账户 id」靠 19 处手改 + 回归兜着；再写第 20 个收账户的接口没人拦，
// `account_id: 99993` 会被原样写进账（或静默归 0 记到一个不存在的户头）。
// 规则：写接口里只要从请求体读了 account_id，就必须在同一路由里调用 pickAcc()。
export const ACCOUNT_ALLOW = [
  // 形如 { path: '/x', why: 'account_id 只用于过滤查询，不落库' }
]

export function scanAccountId(src) {
  const allow = new Set(ACCOUNT_ALLOW.map((a) => a.path))
  const bad = []
  for (const r of writeRoutes(src)) {
    if (allow.has(r.path)) continue
    if (!/(?:body|b|_ib|_cb|_mb|_ab|payload)\.account_id/.test(r.code)) continue
    if (/pickAcc\(/.test(r.code)) continue
    bad.push({ method: r.method, path: r.path })
  }
  return bad
}
