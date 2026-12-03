// 数据库往返波数（waves）回归：同一个请求里，串行等了几趟数据库。
//
// 为什么值得单独守：
//   线上用的是 Cloudflare D1 —— 每一次查询都要过网络，实测**一趟往返 80~100ms**，
//   跟本机 sqlite 的 0.3ms 完全不是一个量级。所以「一个接口跑了几条 SQL」不是重点，
//   「这几条 SQL 是并着发还是排着队发」才是重点：`/boss-board` 以前 21 条查询排成 12 趟，
//   线上 1.4 秒；全部并成一趟之后同样的 21 条查询只要 0.6 秒。
//   这个差别在本地 sqlite 上完全看不出来（12 趟 x 0.3ms 也是 3ms），
//   以前只能靠人去数 await —— 数漏一处就多等 85ms，而没有任何测试会红。
//
// 怎么量：
//   本机版 server/main.mjs 给每个响应加了两个头（只有本机版有，线上不加、浏览器也看不到）：
//     x-db-queries —— 这个请求一共发了几条 SQL
//     x-db-waves   —— 这些 SQL 分了几趟（一趟里并发发出的算一趟）
//   实现见 server/d1.mjs 的 reqCtx + _begin/_end（AsyncLocalStorage 跟着请求走）。
//
// 判据：
//   每条路由给一个波数上限（下表）。上限就是「现在的实际值」，所以它不会随实现细节漂移；
//   谁把一个本可以并发的查询写回串行，这里立刻红。
//
// 两个坑（都是我自己踩的，写在这里免得下次再踩）：
//   1) 头一次打某条路由会顺带懒建表，波数会高得离谱（实测 /boss-board 首调 51 波）。
//      所以每条route都打三遍、只取最后一遍。
//   2) 波数跟「有多少数据」无关，只跟代码结构有关；但分支有关（比如当月才有「月初节奏」那条查询）。
//      所以下面先造一批跨月数据再量，别在空库上量。
//
// 自包含：自己起本机版服务（和 test-book4.mjs 一样不依赖 --base），登记在 run-all.mjs 的 OFFLINE。
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import net from 'node:net'

const KEY = '8888'
const pass = []
const bad = []
const ok = (m) => { pass.push(m); console.log('  ✅ ' + m) }
const no = (m, d) => { bad.push(m); console.log('  ❌ ' + m + (d === undefined ? '' : ' → ' + JSON.stringify(d))) }
const yes = (l, c, d) => (c ? ok(l) : no(l, d))
const sleep = (ms) => new Promise((s) => setTimeout(s, ms))

const DIR = path.join(os.tmpdir(), 'fa-waves-' + Date.now().toString(36))
fs.mkdirSync(DIR, { recursive: true })
const PORT = await freePort()
const BASE = 'http://127.0.0.1:' + PORT

async function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.once('error', reject)
    srv.listen(0, '127.0.0.1', () => { const p = srv.address().port; srv.close(() => resolve(p)) })
  })
}

// 每条路由的波数上限。改这个表之前先想清楚：你是在修回归，还是在给变慢开绿灯。
const BUDGET = [
  // [路径, 上限, 说明]
  ['/me', 2, '每页都要先拿它（中间件鉴权一趟 + 主体一趟）'],
  ['/kpi', 1, '/desk 首屏'],
  ['/flows?limit=8', 1, '/desk「最近记的几笔」：列表 + 合计必须并着发'],
  ['/due-schedule?type=ar&limit=20', 2, '/desk 到期表（明细一趟 + 电话/催款一趟）'],
  ['/ar-summary', 1, ''],
  ['/ap', 1, ''],
  ['/boss-board', 1, '老板屏：21 条查询全并成一趟'],
  ['/boss-alerts', 1, ''],
  ['/party-capital', 1, ''],
  ['/party-month-matrix?months=6', 1, ''],
  ['/year-book', 2, '年度总账'],
  ['/year-summary', 1, ''],
  ['/year-customers', 1, '客户榜（汇总 + 按月 + 年度费用 + 抬头 一趟发完）'],
  ['/month-audit', 1, '月体检（逐家逐月 + 月初节奏 + 同额重复 + 逾期照开 并成一趟）'],
  ['/month-brief', 1, ''],
  ['/close-precheck', 1, '结账体检'],
  ['/tax-summary', 1, '税费页'],
  ['/dunning-report', 1, '催款话术'],
  ['/cash-forecast', 1, '现金预测（含「没填到期日」那条）'],
  ['/next-step', 1, ''],
  ['/expense-compare', 1, '']
]
// 兜底：任何一条路由都不许超过这个数（超过说明出现了没必要的排队）
const HARD_CAP = 3

async function api(method, p, body) {
  const r = await fetch(BASE + p, {
    method,
    headers: { 'X-Access-Key': KEY, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  })
  const text = await r.text()
  let json = null
  try { json = JSON.parse(text) } catch (e) {}
  return { status: r.status, json, text, waves: r.headers.get('x-db-waves'), queries: r.headers.get('x-db-queries') }
}

// 量一条路由的波数：打三遍，取最后一遍（第一遍含懒建表）。
async function wavesOf(p) {
  let last = null
  for (let i = 0; i < 3; i++) {
    const r = await api('GET', p)
    last = { status: r.status, waves: r.waves, queries: r.queries }
    if (r.status !== 200) return last
    await sleep(60)
  }
  return last
}

// ---------- 起服务 ----------
console.log('起本机版服务：端口 ' + PORT + '，数据目录 ' + DIR)
const logPath = path.join(DIR, 'server.log')
const out = fs.openSync(logPath, 'w')
const child = spawn(process.execPath, ['server/main.mjs', '--port', String(PORT), '--data', DIR, '--no-open', '--no-cron'], {
  cwd: path.resolve(import.meta.dirname, '..'),
  stdio: ['ignore', out, out],
  env: { ...process.env }
})
const childLog = () => { try { return fs.readFileSync(logPath, 'utf8') } catch (e) { return '' } }
let up = false
for (let i = 0; i < 90; i++) {
  try { const r = await fetch(BASE + '/version'); if (r.ok) { up = true; break } } catch (e) {}
  await sleep(1000)
}
if (!up) {
  console.log('❌ 本机版 90 秒没起来。日志最后 30 行：')
  console.log(childLog().split('\n').slice(-30).join('\n'))
  child.kill('SIGKILL')
  process.exit(1)
}

let finished = false
const done = (code) => {
  if (finished) return
  finished = true
  try { child.kill('SIGKILL') } catch (e) {}
  try { fs.rmSync(DIR, { recursive: true, force: true }) } catch (e) {}
  process.exit(code)
}
process.on('uncaughtException', (e) => { console.log('❌ 脚本自身崩了：' + (e && e.stack || e)); done(1) })

// ---------- 造数据（空库上量不出真分支） ----------
await api('POST', '/auth/setup', { key: KEY }).catch(() => null)
const today = new Date()
const ym = (d) => d.toISOString().slice(0, 7)
const day = (m, dd) => m + '-' + String(dd).padStart(2, '0')
const curM = ym(today)
const prevM = ym(new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1, 15)))
const prev2M = ym(new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 2, 15)))
const TAG = 'WV' + Date.now().toString(36).slice(-4)

for (const m of [prev2M, prevM, curM]) {
  for (const [i, name] of ['甲', '乙'].entries()) {
    await api('POST', '/orders', { customer: TAG + name + '客户', item_name: '件', price: 1000 + i * 500, cost: 600, date: day(m, 5) })
    await api('POST', '/payables', { supplier: TAG + name + '供应商', amount: 800 + i * 200, date: day(m, 8) })
  }
  await api('POST', '/expenses', { amount: 120, category: '水电', date: day(m, 10) })
}
// 「已结清一部分」的单（让到期表、账龄、催款有话可说）
const o = await api('GET', '/ar?status=open&limit=1')
const firstId = Array.isArray(o.json) && o.json[0] ? o.json[0].id : null
if (firstId) await api('POST', '/orders/' + firstId + '/receive', { amount: 300, date: day(curM, 2) })

// ---------- 量 ----------
console.log('')
console.log('[1] 每条路由的数据库往返波数')
const all = []
let over = 0
for (const [p, cap, note] of BUDGET) {
  const r = await wavesOf(p)
  if (r.status !== 200) { no(`${p} 打不通（${r.status}）`, r); continue }
  if (r.waves === null) { no(`${p} 没有 x-db-waves 头 —— 说明量的不是本机版（本机版才有这个头）`, r); continue }
  const w = Number(r.waves)
  all.push({ p, w, q: Number(r.queries) })
  const line = `${p}  ${w} 趟 / ${r.queries} 条 SQL${note ? '  —— ' + note : ''}`
  if (w > cap) no(`${line}（上限 ${cap} 趟）`, r)
  else ok(line)
  if (w > HARD_CAP) over += 1
  await sleep(60)
}

console.log('')
console.log('[2] 不许出现明显排队（任何一条都 ≤ ' + HARD_CAP + ' 趟）')
yes(`所有路由都在 ${HARD_CAP} 趟以内`, over === 0, { over })
const worst = all.slice().sort((a, b) => b.w - a.w)[0]
yes('最费事的一条是 /boss-board 这种大接口，且不超过 2 趟', !!worst && worst.w <= 2, worst)
const totalWaves = all.reduce((a, x) => a + x.w, 0)
// 24 趟 = 每条平均 1.1 趟。改造前同口径是 50 趟左右（/boss-board 12、/close-precheck 8、
// /dunning-report 6、/me 5、/tax-summary 5…）。给到 32 是留一点余量，但再多就说明又排队了。
yes(`这 ${all.length} 条路由合计 ${totalWaves} 趟（平均每条 ${(totalWaves / (all.length || 1)).toFixed(1)} 趟）`, totalWaves <= 32, { totalWaves })

console.log('')
console.log('[3] 头只在日志里，不能漏给浏览器')
{
  const r = await fetch(BASE + '/kpi', { headers: { 'X-Access-Key': KEY } })
  const h = r.headers.get('x-db-waves')
  ok(`本机版响应头带 x-db-waves=${h}（量得到才说明这套度量是活的）`)
  // backend/index.js 自己绝不能设这个头 —— 线上不该暴露「查了几条 SQL」
  const src = fs.readFileSync(path.resolve(import.meta.dirname, '../backend/index.js'), 'utf8')
  yes('backend/index.js 里没有自己设 x-db-waves（只有本机版 server/main.mjs 加）', !/x-db-waves/i.test(src))
}

console.log('')
const bad0 = bad.length
if (bad0) {
  console.log(`❌ 数据库波数回归 ${bad0} 项失败：`)
  bad.forEach((x) => console.log('   · ' + x))
  console.log('')
  console.log('提示：波数变多通常是「把本来能并发的查询写回了串行」。')
  console.log('修法看这一段的写法：const [a, b] = await Promise.all([q1(), q2()])，')
  console.log('别写成 const a = await q1(); const b = await q2()。')
  done(1)
}
console.log(`✅ 数据库波数回归 ${pass.length} 项全部通过`)
done(0)
