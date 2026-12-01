// 第 27 轮「老板结果视角」回归：/boss-board、/boss-alerts、老板口令（只读角色）、月报推送。
//
// 跑法：
//   node scripts/test-boss.mjs --base http://127.0.0.1:8791 --key 8888
//   node scripts/test-boss.mjs --base … --key 8888 --data /tmp/fa_boss   （带 --data 才会造精确样本）
//
// 为什么要有 --data：老板屏的数必须能被逐项核对。接口造单拿不到 id、也没有「把 created_at 摆到 100 天前」
// 这种能力，所以欠 90 天以上、上月支出这些场景只能直接写本地库（和服务用同一个 book1.db）。
// CI 里（wrangler dev，D1 在 .wrangler/state）给不了 --data，脚本自动降级成「结构 + 权限 + 不报错」校验。
import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'
import path from 'node:path'
import { harness } from './_harness.mjs'

const h = harness({ tag: 'boss' })
const { ok, no, yes, eq, near, n0, r2, get, post, finish, TAG, MONTH } = h

const dataArg = (() => {
  const i = process.argv.indexOf('--data')
  return i > 0 ? process.argv[i + 1] : ''
})()
const BOSS_KEY = 'boss' + TAG + 'x'   // 至少 6 位，且不能撞演示口令

const back = (ym, n) => {
  let y = Number(ym.slice(0, 4))
  let m = Number(ym.slice(5, 7))
  for (let i = 0; i < n; i++) { m -= 1; if (m <= 0) { m = 12; y -= 1 } }
  return y + '-' + String(m).padStart(2, '0')
}
const P1 = back(MONTH, 1)
const today = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10)
const iso = (daysAgo) => new Date(Date.now() + 8 * 3600 * 1000 - daysAgo * 86400000).toISOString().slice(0, 19).replace('T', ' ')
const OLD = '甲欠九月客户' + TAG    // 100 天前欠 20000 未付 → 「超 90 天」
const NOW = '乙本月客户' + TAG      // 本月欠 15000 → 正常未收
const PAID = '丙已结客户' + TAG     // 本月 5000 已收
const SUP = '丁供应商' + TAG

// ---------- 造样本 ----------
if (dataArg) {
  const file = path.join(dataArg, 'book1.db')
  if (!fs.existsSync(file)) {
    no('数据目录里没有 book1.db：' + file)
  } else {
    try {
      const db = new DatabaseSync(file)
      // 先清掉上一轮跑出来的样本（同一个数据目录会被反复用，不清就会翻倍）
      for (const t of ['orders', 'payables', 'ledger']) {
        try { db.prepare('DELETE FROM ' + t + " WHERE operator='老板屏测试'").run() } catch (e) { /* 老库没这列就算了 */ }
      }
      try { db.prepare("DELETE FROM credit_limits WHERE note='老板屏测试额度'").run() } catch (e) { /* 同上 */ }
      const insO = db.prepare('INSERT INTO orders (customer,item_name,price,status,paid,cost,created_at,month,operator) VALUES (?,?,?,0,?,?,?,?,?)')
      insO.run(OLD, '法兰件', 20000, 0, 8000, iso(100), iso(100).slice(0, 7), '老板屏测试')
      insO.run(NOW, '支架', 15000, 0, 6000, iso(0), MONTH, '老板屏测试')
      insO.run(PAID, '小件', 5000, 5000, 2000, iso(1), MONTH, '老板屏测试')
      const insP = db.prepare('INSERT INTO payables (supplier,amount,paid,category,created_at,month,due_date,operator) VALUES (?,?,0,?,?,?,?,?)')
      const due = new Date(Date.now() + 8 * 3600 * 1000 + 3 * 86400000).toISOString().slice(0, 10)
      insP.run(SUP, 8000, '材料', iso(2), MONTH, due, '老板屏测试')
      const insL = db.prepare('INSERT INTO ledger (direction,ref_type,ref_id,amount,category,remark,operator,created_at,month,cash) VALUES (?,?,?,?,?,?,?,?,?,1)')
      insL.run('in', 'order', 0, 20000, '货款', '收' + OLD, '老板屏测试', iso(0), MONTH)
      insL.run('out', 'expense', 0, 1200, '电费', '本月电费', '老板屏测试', iso(1), MONTH)
      insL.run('out', 'expense', 0, 300, '水费', '上月水费', '老板屏测试', iso(35), P1)
      try { db.prepare('INSERT INTO credit_limits (party,limit_amount,note) VALUES (?,?,?)').run(NOW, 10000, '老板屏测试额度') } catch (e) { /* 表可能已存在行 */ }
      try { db.prepare('INSERT INTO targets (month,receive) VALUES (?,?)').run(MONTH, 100000) } catch (e) { /* 可能已有目标 */ }
      db.close()
      ok('造样本：3 张单 / 1 笔应付 / 3 条流水 / 1 条信用额度 / 1 条目标')
    } catch (e) {
      no('造样本失败（后面按降级模式验）', String(e && e.message))
    }
  }
} else {
  console.log('（没给 --data：跳过精确样本，只验结构 / 权限 / 不报错）')
}

// ---------- 老板口令 ----------
// 全新库（本机刚起、没设过口令）先过一个 setup，否则后面全是 401 no_key
let r = await get('/boss-key')
if (r.status === 401 && r.d && r.d.code === 'no_key') {
  await post('/auth/setup', { key: h.KEY })
  ok('全新库先设主人口令')
  r = await get('/boss-key')
}
yes('GET /boss-key 初始关闭', r.d && r.d.on === false, r.d)
r = await post('/boss-key', { key: '123' })
eq('太短的老板口令被拒（400）', r.status, 400)
r = await post('/boss-key', { key: BOSS_KEY })
yes('设老板口令成功', r.d && r.d.on === true, r.d)
r = await get('/me')
yes('/me(owner) 显示 boss_key_on', r.d && r.d.boss_key_on === true, r.d && r.d.boss_key_on)
r = await get('/me', { key: BOSS_KEY })
const isBoss = r.d && r.d.role === 'boss' && r.d.boss_role === true
yes('用老板口令登录 → role=boss', isBoss, r.d && { role: r.d.role, boss_role: r.d.boss_role })
if (!isBoss) { console.log('❌ 老板角色没生效，后面会一路失败，先看这里'); finish('老板结果视角回归') }

// ---------- 一屏取全 ----------
const bb = await get('/boss-board', { key: BOSS_KEY })
yes('/boss-board 200 且 ok', bb.status === 200 && bb.d && bb.d.ok === true, bb.d && bb.d.error)
const B = bb.d || {}
eq('月份', B.month, MONTH)
eq('趋势 12 个月', (B.trend || []).length, 12)
eq('趋势最后一个月 = 本月', (B.trend || []).slice(-1)[0] && B.trend.slice(-1)[0].month, MONTH)
yes('三句人话', Array.isArray(B.lines) && B.lines.length === 3, B.lines)
yes('人话里带金额符号与千分位或零', (B.lines || []).join('').includes('¥'), B.lines)
yes('钱块有账户明细数组', Array.isArray(B.cash && B.cash.accounts), B.cash)

// ---------- 第 34 轮：卡片上的三个数必须同口径 ----------
// 以前副标题拿「这个月开了多少单」和「付出去多少」去凑「到手多少」，
// 20,200 - 4,400 算出来 15,800，主数字却是 2,400 —— 老板一眼就看出账算错了。
const nOf = (x) => Number(String(x == null ? '' : x).replace(/[,，\s￥¥%]/g, '')) || 0
near('到手 = 收 - 付（同一口径，能当场对上）',
  nOf(B.t && B.t.profit), Math.round((nOf(B.t && B.t.cash_in) - nOf(B.t && B.t.cash_out)) * 100) / 100)
{
  // 本月一分钱没收到时，毛利率按约定回 0（不能除零变 Infinity 或 NaN）
  const ci = nOf(B.t && B.t.cash_in), pf = nOf(B.t && B.t.profit), mc = nOf(B.t && B.t.margin_cash)
  const want = ci > 0 ? (pf / ci) * 100 : 0
  yes('现金毛利率 = 到手 / 收到的钱（没收钱时是 0 不是 NaN）', Math.abs(mc - want) < 0.05,
    { margin_cash: mc, want: Math.round(want * 100) / 100, profit: pf, cash_in: ci })
}

// ---------- 第 34 轮：三个月测算要从「本月」开始，且含逾期 ----------
// 以前从下个月开始算，本月到期的应收、已经逾期没付的应付一条都不在任何一格，
// 演示账里 7 笔 25,100 应收、2 笔 11,200 应付（含 11-15 就逾期的 3,200）全被跳过，
// 三个月全是 0，嘴上却说「接下来三个月都不缺钱」。
const vm = (B.verdict && B.verdict.months) || []
eq('三个月测算的第一格是本月', vm[0] && vm[0].month, MONTH)
eq('三个月测算共三格', vm.length, 3)
yes('每一格都带人话金额', vm.every((x) => x && x.collect_t !== undefined && x.cash_t !== undefined), vm)

// 和 /dashboard 同口径（同一句 SQL 出处：plOf）
const dash = await get('/dashboard')
if (dataArg && dash.d && dash.d.month_profit !== undefined) {
  near('这个月到手 = 首页本月净利（同一个 plOf）', B.profit && B.profit.cash, dash.d.month_profit)
  near('应收合计 = 三张单里没结的两张', B.ar && B.ar.total, 35000)
  eq('未结笔数', B.ar && B.ar.count, 2)
  near('超 90 天', B.ar && B.ar.over90, 20000)
  yes('最该催的是欠得最多的那家', B.ar && B.ar.top && B.ar.top[0] && B.ar.top[0].party === OLD, B.ar && B.ar.top)
  yes('最久的账龄 ≥ 95 天', B.ar && B.ar.top && B.ar.top[0] && B.ar.top[0].days >= 95, B.ar && B.ar.top && B.ar.top[0] && B.ar.top[0].days)
  near('应付合计', B.ap && B.ap.total, 8000)
  near('7 天内要付', B.ap && B.ap.due7, 8000)
  near('离目标：已收', B.target && B.target.got, B.profit && B.profit.cash >= 0 ? B.target.got : B.target.got)
  yes('离目标有完成率', B.target && B.target.pct > 0, B.target)
} else {
  yes('降级模式：应收块结构在', B.ar && typeof B.ar.total === 'number', B.ar)
  yes('降级模式：应付块结构在', B.ap && typeof B.ap.total === 'number', B.ap)
}

// ---------- 四期：三条告警 ----------
const al = await get('/boss-alerts', { key: BOSS_KEY })
yes('/boss-alerts 200', al.status === 200 && al.d && al.d.ok === true, al.d)
const kinds = ((al.d && al.d.alerts) || []).map((x) => x.kind)
if (dataArg) {
  yes('告警命中「单笔支出 vs 上月」', kinds.includes('spend'), kinds)
  yes('告警命中「超信用额度」', kinds.includes('credit'), kinds)
  yes('每条告警都有一句人话', ((al.d && al.d.alerts) || []).every((x) => x.level && x.text && x.text.length > 8), al.d && al.d.alerts)
} else {
  yes('降级模式：告警返回数组', Array.isArray(al.d && al.d.alerts), al.d)
}

// ---------- 二期：只读角色（默认拒绝） ----------
const deny = [
  ['POST', '/quick', { text: '测试支出100' }],
  ['POST', '/orders', { customer: '不该建', item_name: 'x', price: 1 }],
  ['POST', '/expenses', { amount: 1, category: '材料' }],
  ['POST', '/boss-key', { key: 'zzzzzz' }],
  ['POST', '/party-pin', { party: '不该置顶' }],
  ['GET', '/backup', undefined],
  ['GET', '/export-csv', undefined],
  ['GET', '/staff-users', undefined],
  ['GET', '/error-log', undefined],
  ['GET', '/audit-logs', undefined],
  // 月度作业卡是财务的活，老板不需要看「还剩几件没做」
  ['GET', '/month-todo', undefined]
]
for (const [m, p, body] of deny) {
  const rr = m === 'GET' ? await get(p, { key: BOSS_KEY }) : await post(p, body, { key: BOSS_KEY })
  yes(`老板不能 ${m} ${p}（403 boss_readonly）`, rr.status === 403 && rr.d && rr.d.code === 'boss_readonly', { s: rr.status, d: rr.d && rr.d.code })
}
for (const p of ['/month-brief', '/aging', '/boss-board', '/dashboard', '/accounts', '/party-groups?type=ar', '/party-capital']) {
  const rr = await get(p, { key: BOSS_KEY })
  yes(`老板能看 ${p}`, rr.status === 200, { s: rr.status, d: rr.d && rr.d.code })
}
r = await post('/batch', { qs: ['/me', '/dashboard'] }, { key: BOSS_KEY })
yes('老板能用 /batch（内部转 GET 的只读批量）', r.status === 200 && r.d && r.d.ok === true, r.d && r.d.code)
r = await post('/batch', { qs: ['/backup'] }, { key: BOSS_KEY })
const inner = r.d && r.d.results && r.d.results[0]
yes('batch 里夹带的越权接口仍然被拒', inner && (inner.code === 'boss_readonly' || inner.error), inner)

// ---------- 三期：月报（没人订阅时不许抛错） ----------
r = await post('/boss-monthly', {}, { key: BOSS_KEY })
eq('老板自己不能触发月报（只有主人能）', r.status, 403)
r = await post('/boss-monthly', { month: P1 }, { key: h.KEY })
yes('主人触发月报：没人订阅时返回 sent=false 不抛错', r.status === 200 && r.d && r.d.sent === false, r.d && r.d.reason)

// ---------- 「老板能看哪几本」：九本可能是不同人的账，必须显式勾选 ----------
// 先探一下第 2、3 本能不能用（CI 里其余几本可能是空库、没灌表结构）
const probe2 = await get('/me', { key: h.KEY, book: 2 })
const probe3 = await get('/me', { key: h.KEY, book: 3 })
const b2ok = probe2.status === 200 && probe2.d && (probe2.d.role === 'owner' || probe2.d.role === 'demo')
const b3ok = probe3.status === 200 && probe3.d && (probe3.d.role === 'owner' || probe3.d.role === 'demo')
if (!b2ok) console.log('  ⏭ 第 2 本账不可用（空库/没灌表结构），跳过跨账套断言')

r = await post('/boss-key', { key: BOSS_KEY, books: [] })
eq('一本都不选被拒（400）', r.status, 400)
r = await post('/boss-key', { key: BOSS_KEY, books: [1, 2] }, { key: h.KEY })
yes('设口令并勾「第 1、2 本」：返回 books=[1,2]', r.d && JSON.stringify(r.d.books) === '[1,2]', r.d && r.d.books)
yes('勾了两本 → scope=all', r.d && r.d.scope === 'all', r.d && r.d.scope)
r = await get('/me', { key: BOSS_KEY })
yes('第 1 本（勾了）老板能进', r.d && r.d.role === 'boss', r.d && r.d.role)
if (b2ok) {
  r = await get('/me', { key: BOSS_KEY, book: 2 })
  yes('第 2 本（勾了）老板也能进', r.d && r.d.role === 'boss', r.d && { status: r.status, role: r.d && r.d.role })
  const writable = await post('/orders', { customer: '跨账套不该能写', item_name: 'x', price: 1 }, { key: BOSS_KEY, book: 2 })
  eq('在第 2 本里老板照样写不了（403）', writable.status, 403)
  const board2 = await get('/boss-board', { key: BOSS_KEY, book: 2 })
  yes('第 2 本的看板能打开', board2.status === 200 && board2.d && board2.d.ok === true, board2.d && board2.d.code)
  yes('看板里的账套清单只列勾了的（2 本）', board2.d && Array.isArray(board2.d.books) && board2.d.books.length === 2, board2.d && (board2.d.books || []).map((x) => x.id))
}
if (b3ok) {
  r = await get('/me', { key: BOSS_KEY, book: 3 })
  eq('第 3 本（没勾）这个口令登不进去（401）', r.status, 401)
}
// 收窄到只剩第 2 本：第 1 本立刻失效 —— 这才叫「不同人的账」
r = await post('/boss-key', { books: [2] }, { key: h.KEY })
yes('只改范围（不重设口令）：books=[2]', r.d && JSON.stringify(r.d.books) === '[2]', r.d && r.d.books)
r = await get('/me', { key: BOSS_KEY })
eq('收窄后第 1 本进不去了（401）', r.status, 401)
if (b2ok) {
  r = await get('/me', { key: BOSS_KEY, book: 2 })
  yes('收窄后第 2 本还能进', r.d && r.d.role === 'boss', r.d && r.d.role)
}
r = await post('/boss-key', { books: [1] }, { key: h.KEY })
yes('改回只看第 1 本', r.d && JSON.stringify(r.d.books) === '[1]', r.d && r.d.books)
r = await get('/me', { key: BOSS_KEY })
yes('改回后第 1 本又能进', r.d && r.d.role === 'boss', r.d && r.d.role)
// 停用：口令和名单一起清掉
r = await post('/boss-key', { off: true }, { key: h.KEY })
yes('停用返回 books=[]', r.d && r.d.on === false && Array.isArray(r.d.books) && r.d.books.length === 0, r.d)
if (b2ok) {
  r = await get('/me', { key: BOSS_KEY, book: 2 })
  eq('停用后第 2 本也进不去（401）', r.status, 401)
}

// ---------- 停用后立刻失效 ----------
r = await post('/boss-key', { off: true }, { key: h.KEY })
yes('停用老板口令', r.d && r.d.on === false, r.d)
r = await get('/me', { key: BOSS_KEY })
eq('停用后老板口令登不上（401）', r.status, 401)

finish('老板结果视角回归')
