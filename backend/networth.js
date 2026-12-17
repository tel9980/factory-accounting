// 净资产（家底）的唯一算法入口。
//
// 为什么单独一个文件：这个仓里以前有**五套**净资产公式同时活着，每一套都少算几项，
// 而且彼此对不上 ——
//   /kpi          现金 + 应收 − 应付 − 借款            （连预收预付都没算，实测和首页差 1.7 万）
//   /dashboard    现金 + 应收 − 应付 − 借款 − 预收 + 预付
//   monthSnapshot 同上（写得最全的一套）
//   /report-print 资产侧只写「现金 + 应收」、负债侧写「应付 + 借款」，预收预付两边都没有
//                 → 资产合计 ≠ 负债 + 权益，一张自己都平不了的资产负债表
//   年报/科目余额表 同上
// 更要紧的是：五套里没有一套把**固定资产净值、存货、待摊余额、员工借支**算进去。
// 老板问「我这个厂到底值多少钱」，系统给的答案是「你账上有多少现金加别人欠你的」——
// 车间里那台十八万的车床、仓里九十六张钢板、账上还摊着的押金，全都不算钱。
//
// 现在收敛成这一个函数，口径就是一张真正的资产负债表：
//
//   资产：货币资金 + 应收账款 + 预付账款 + 待摊费用余额 + 固定资产净值 + 存货 + 员工借支未还
//   负债：应付账款 + 借款余额 + 预收账款
//   净资产（所有者权益）= 资产合计 − 负债合计
//
// 权益用「倒挤」算（资产 − 负债），不再自己另算一套公式。这样资产负债表天生就是平的：
// 以前是靠「负债 + 权益」和「资产」各算一遍、然后祈祷它们相等；现在是先有资产和负债、
// 权益只是减出来的差额，**平是定义，不是巧合**。
//
// 已知口径说明（写进文档，不是隐藏）：
//   · 固定资产与材料的采购，/assets 与 /material-moves 都不写现金流水（它们是「台账」不是「付款」）。
//     所以这两项进资产、而现金没相应减少 —— 相当于认定「这笔钱在期初之前就花掉了」。
//     真要用现金买，请同时在「现金支出」记一笔，家底才不会虚增。
//   · 处置设备的损益（卖价 − 账面净值）目前没进利润表，只体现在家底的跳变上（见第 74 轮文档的遗留项）。
//   · 折旧按「购入月到该月」直线计提，与 /assets 页面同一套 assetCalc 口径。
//   · 存货按「累计进货数量 − 累计出货数量」× 最近一次进货单价估值；没有进货价的用加权平均。
//   · 员工借支的「已用/已还」取今天的累计数（loans 表没有历史列），历史月份是近似值。

import { round2Money } from './money.js'

const n = (x) => {
  const v = Number(x)
  return Number.isFinite(v) ? v : 0
}

// 家底三件套：资产合计 / 负债合计 / 净资产。round2Money 与 index.js 的 round2 同一套舍入语义。
export const netWorthOf = (p) => {
  const g = p || {}
  const cash = n(g.cash)
  const ar = n(g.ar)
  const advOut = n(g.adv_out) // 预付账款：先付给供应商的
  const prepaidLeft = n(g.prepaid_left) // 待摊费用余额 + 押金
  const fixedNet = n(g.fixed_net) // 固定资产净值
  const materialValue = n(g.material_value) // 存货
  const loanOpen = n(g.loan_open) // 员工借支未还
  const ap = n(g.ap)
  const debt = n(g.debt)
  const advIn = n(g.adv_in) // 预收账款：客户先付来的
  const assets = round2Money(cash + ar + advOut + prepaidLeft + fixedNet + materialValue + loanOpen)
  const liab = round2Money(ap + debt + advIn)
  const equity = round2Money(assets - liab)
  return {
    assets,
    liab,
    equity,
    parts: {
      cash: round2Money(cash),
      ar: round2Money(ar),
      adv_out: round2Money(advOut),
      prepaid_left: round2Money(prepaidLeft),
      fixed_net: round2Money(fixedNet),
      material_value: round2Money(materialValue),
      loan_open: round2Money(loanOpen),
      ap: round2Money(ap),
      debt: round2Money(debt),
      adv_in: round2Money(advIn)
    }
  }
}

// 老口径（现金 + 应收 − 应付 − 借款 − 预收 + 预付）。留着只是为了让「以前那份报表」还能被对照，
// 页面上不再拿它当家底。谁要显示「手头能周转的家底」，用它。
export const netWorthCashOf = (p) => {
  const g = p || {}
  return round2Money(n(g.cash) + n(g.ar) - n(g.ap) - n(g.debt) - n(g.adv_in) + n(g.adv_out))
}
// ───────────────────────── 四项「非现金资产」的纯算法 ─────────────────────────
// 这里全是纯函数（只吃行对象、不碰数据库），为的是同一套口径能给三个地方用：
//   1. backend/index.js 现算家底（查库 → 传给这里）
//   2. scripts/check-demo-pack.mjs 核对演示账套（读 JSON → 传给这里）
//   3. 以后导出的任何报表
// 以前 check-demo-pack 是自己在脚本里抄一遍折旧公式，抄错了没人发现 —— 现在只有一份。

export const monthsBetweenYM = (m1, m2) => {
  const a = String(m1 || '').slice(0, 7), b = String(m2 || '').slice(0, 7)
  if (!/^\d{4}-\d{2}$/.test(a) || !/^\d{4}-\d{2}$/.test(b)) return 0
  return (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + (Number(b.slice(5, 7)) - Number(a.slice(5, 7)))
}

// 单台设备截至某一天的账面净值。口径与 /assets 页面（assetCalc）一致：
// 月折旧 = (原值 − 残值) / (年限 × 12)，从购入那个月起算，到「那天」为止；
// 已处置的只算到处置那个月（处置当月照提，与页面的「卖掉那天先把当月折旧提足」一致）。
export const netOfAssetAt = (a, ymd) => {
  const cost = n(a && a.cost)
  if (!(cost > 0)) return 0
  const life = Math.max(n(a.life_years) || 5, 0.5)
  const residual = round2Money(cost * (n(a.residual_rate) / 100))
  const monthly = round2Money((cost - residual) / (life * 12))
  const cap = Math.round(life * 12)
  const buyM = String((a && (a.buy_date || a.created_at)) || '').slice(0, 7)
  const dispoM = String((a && a.disposed_at) || '').slice(0, 7)
  let curM = String(ymd || '').slice(0, 7)
  if (dispoM && dispoM < curM) curM = dispoM
  if (!buyM || buyM > curM) return 0
  const used = Math.min(Math.max(monthsBetweenYM(buyM, curM) + 1, 0), cap)
  const acc = round2Money(Math.min(monthly * used, round2Money(cost - residual)))
  return round2Money(Math.max(cost - acc, 0))
}

// 处置设备的损益：卖价 − 处置当天的账面净值。正数是赚（营业外收入），负数是亏。
// 第 75 轮：以前这笔损益只体现在「家底跳变」上 —— 卖一台 1.2 万、账面 1.124 万的旧机器，
// 家底少 6240，可利润表一分没变，于是「Δ家底 ≠ 累计净利」，老板一对账就问哪个是真的。
// 现在把它单独算出来，各家利润公式统一加上（与折旧同一套 netOfAssetAt 口径，不另抄公式）。
// 参数用「日期区间」而不是月份，是为了 /cash-bridge 的窗口口径也能复用。
export const disposeGainBetween = (assetRows, fromIso, toIso) => {
  let g = 0
  const from = String(fromIso || '').slice(0, 10)
  const to = String(toIso || '').slice(0, 10)
  for (const a of (assetRows || [])) {
    const dd = String((a && a.disposed_at) || '').slice(0, 10)
    if (!dd) continue
    if (from && dd < from) continue
    if (to && dd > to) continue
    const book = netOfAssetAt(a, dd)
    g += round2Money(n(a && a.dispose_amount) - book)
  }
  return round2Money(g)
}

export const fixedNetFrom = (assetRows, ymd) => {
  const d = String(ymd || '').slice(0, 10)
  let left = 0
  for (const a of (assetRows || [])) {
    const dispo = String((a && a.disposed_at) || '').slice(0, 10)
    if (dispo && d && dispo <= d) continue
    left += netOfAssetAt(a, d)
  }
  return round2Money(Math.max(left, 0))
}

// 待摊费用余额：按「开始月到该月」摊了几个月，剩下的就是余额；months=0 的（押金）不摊，全额留着。
export const prepaidLeftFrom = (prepaidRows, ymd) => {
  const asM = String(ymd || '').slice(0, 7)
  let left = 0
  for (const p of (prepaidRows || [])) {
    const total = n(p && p.total)
    if (!(total > 0)) continue
    const start = String((p && (p.start_date || p.created_at)) || '').slice(0, 7)
    if (start && asM && start > asM) continue
    const mons = n(p.months)
    if (!mons) { left += total; continue }
    const usedM = Math.min(mons, Math.max(monthsBetweenYM(start, asM) + 1, 0))
    left += Math.max(round2Money(total - round2Money(total / mons) * usedM), 0)
  }
  return round2Money(Math.max(left, 0))
}

// 存货估值：累计进货数量 − 累计出货数量，乘单价。
// 单价优先用「那天之前最近一次进货价」，没有就退回加权平均（进货金额 ÷ 进货数量）。
// 数量算成负数的一律按 0（超卖不该变成负资产）。
export const materialValueFrom = (moveRows, ymd) => {
  const asM = String(ymd || '').slice(0, 7)
  const agg = new Map()
  // 字段名三种都认：date（表列）/ created_at（老数据没 date）/ dt（SQL 里 COALESCE 出来的别名）。
  // 只认前两种的话，调用方一旦用别名查（extraPartsSeries 就是），整张表会被当成「没有日期」而跳过 ——
  // 存货估值静默变 0、家底少算几万，还不报错。第 74 轮踩过一次。
  for (const r of (moveRows || [])) {
    const dm = String((r && (r.date || r.created_at || r.dt)) || '').slice(0, 7)
    if (!dm || (asM && dm > asM)) continue
    const k = String(r.material || '')
    const g = agg.get(k) || { inq: 0, outq: 0, inamt: 0, px: 0, pdate: '' }
    if (String(r.kind) === 'out') g.outq += n(r.qty)
    else {
      g.inq += n(r.qty)
      g.inamt += n(r.amount)
      if (n(r.price) > 0 && dm >= g.pdate) { g.px = n(r.price); g.pdate = dm }
    }
    agg.set(k, g)
  }
  let v = 0
  for (const g of agg.values()) {
    const q = Math.max(g.inq - g.outq, 0)
    if (!q) continue
    const px = g.px || (g.inq > 0 ? g.inamt / g.inq : 0)
    v += q * px
  }
  return round2Money(Math.max(v, 0))
}

// 员工借支未还。注意：loans 表没有「历史」列（used / returned 都是今天的最新值），
// 所以给历史月份算的时候这是个近似 —— 文档里写明了，不装作是精确值。
export const loanOpenFrom = (loanRows, ymd) => {
  const asM = String(ymd || '').slice(0, 7)
  let v = 0
  for (const l of (loanRows || [])) {
    const at = String((l && l.created_at) || '').slice(0, 7)
    if (at && asM && at > asM) continue
    v += Math.max(n(l.amount) - n(l.used) - n(l.returned), 0)
  }
  return round2Money(Math.max(v, 0))
}

// 一次算齐四项（后端与脚本都走这个，避免又出现「两个地方各写一套」）。
export const extraPartsFrom = (src, ymd) => {
  const s = src || {}
  return {
    prepaid_left: prepaidLeftFrom(s.prepaids, ymd),
    fixed_net: fixedNetFrom(s.assets, ymd),
    material_value: materialValueFrom(s.material_moves, ymd),
    loan_open: loanOpenFrom(s.loans, ymd)
  }
}
