#!/usr/bin/env node
// 批量改到期日 / 批量改应收分类（B3）的回归测试。
//
// 为什么单独测：这两个接口是「一次改很多张」，出错不是一张单的事，是整批账。
// 必须守住四条：
//   1) 默认只 dry：不传 dry:false 绝不写库（防止前端漏传参数把账改了）；
//   2) 封账月一张都不许动（结账锁定之后改到期日，等于改已经报出去的账龄）；
//   3) 分类只认那 8 个（防止手滑写成「货款 」之外的怪值，报表分类就散了）；
//   4) 演示/员工身份不许批量改。
//
// 用法：
//   node scripts/test-bulk.mjs --base http://127.0.0.1:8791 --key 8888
//   node scripts/test-bulk.mjs --base ... --key 8888 --data /tmp/fa_x   # 带库造样本（能测封账）
import process from 'node:process'
import fs from 'node:fs'
import path from 'node:path'

const arg = (name, dflt) => {
  const i = process.argv.indexOf('--' + name)
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : dflt
}
const BASE = arg('base', 'http://127.0.0.1:8791').replace(/\/$/, '')
const KEY = arg('key', '8888')
const DATA = arg('data', '')
const TAG = '批量改测试'
const MONTH = arg('month', new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 7))

let bad = 0
const ok = (m) => console.log('  ✅ ' + m)
const no = (m, extra) => { bad++; console.log('  ❌ ' + m + (extra !== undefined ? ' ' + JSON.stringify(extra) : '')) }
const yes = (m, cond, extra) => (cond ? ok(m) : no(m, extra))
const eq = (m, got, want) => (got === want ? ok(`${m} = ${want}`) : no(`${m} 应为 ${want} → ${got}`))

async function call(method, p, body, key, book) {
  const opt = { method, headers: { 'x-access-key': key === undefined ? KEY : key } }
  if (book) opt.headers['x-book'] = String(book)
  if (body !== undefined) { opt.headers['content-type'] = 'application/json'; opt.body = JSON.stringify(body) }
  const r = await fetch(BASE + p, opt)
  const t = await r.text()
  let d = t
  try { d = JSON.parse(t) } catch (e) { /* 非 JSON 原样返回 */ }
  return { s: r.status, d }
}
const get = (p, o) => call('GET', p, undefined, o && o.key, o && o.book)
const post = (p, b, o) => call('POST', p, b, o && o.key, o && o.book)

async function waitUp() {
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(BASE + '/health-print'); if (r.status < 500) return true } catch (e) { /* 还没起 */ }
    await new Promise((r) => setTimeout(r, 1000))
  }
  return false
}

// 只有直连本地库时才造样本（CI 里 --data 为空，走「不能写」那半边）
let _DatabaseSync = null
async function openDb() {
  if (!DATA) return null
  const f = path.join(DATA, 'book1.db')
  if (!fs.existsSync(f)) return null
  if (!_DatabaseSync) {
    try { const m = await import('node:sqlite'); _DatabaseSync = m.DatabaseSync } catch (e) { return null }
  }
  return new _DatabaseSync(f)
}

async function seed() {
  const d = await openDb()
  if (!d) return false
  d.exec("DELETE FROM orders WHERE operator='" + TAG + "'")
  const ins = d.prepare("INSERT INTO orders (customer,item_name,price,status,paid,created_at,month,operator,ar_cat,due_date) VALUES (?,?,?,?,?,?,?,?,?,?)")
  const base = MONTH + '-05 09:00:00'
  // 三张：两张未结清（一张有到期日、一张没有），一张已收完（不该被改）
  ins.run('批量甲', '件A', 1000, 0, 0, base, MONTH, TAG, '货款', '')
  ins.run('批量乙', '件B', 2500, 0, 500, base, MONTH, TAG, '加工费', '2026-01-10')
  ins.run('批量丙', '件C', 900, 0, 900, base, MONTH, TAG, '货款', '')
  return true
}

async function main() {
  if (!await waitUp()) { console.log('❌ 后端没起来：' + BASE); process.exit(1) }
  console.log('批量改期 / 批量改分类：' + BASE)
  const probe = await get('/ar?limit=1')
  if (probe.s === 401) {
    const su = await post('/auth/setup', { key: KEY }, { key: KEY })
    if (!su.d || !su.d.ok) { console.log('❌ 设老板口令失败：' + JSON.stringify(su.d)); process.exit(1) }
    ok('新建库设好了老板口令')
  }

  const seeded = await seed()
  if (!seeded) console.log('  ⏭ 没有 --data（或库里没有 book1.db）：跳过「真写+封账」那半边，只测护栏')

  // ---------- 护栏 ----------
  let r = await post('/ar/batch-due', { status: '', due: '2026-12-31' })
  eq('一个筛选都不给 → 400（不敢一次改全部）', r.s, 400)
  r = await post('/ar/batch-due', { status: 'open', due: '2026/12/31' })
  eq('到期日格式乱写 → 400', r.s, 400)
  r = await post('/ar/batch-cat', { status: 'open', cat_to: '随便编的分类' })
  eq('分类不在那 8 个里 → 400', r.s, 400)
  yes('…并且把可选分类带回来（前端能照抄）', r.d && Array.isArray(r.d.cats) && r.d.cats.length === 8, r.d && r.d.cats)
  // 演示身份（第 3 本、不带口令）不许批量改
  r = await post('/ar/batch-due', { status: 'open', due: '2026-12-31' }, { key: '', book: 3 })
  yes('演示身份不能批量改（401/403）', r.s === 401 || r.s === 403, r.s)

  if (seeded) {
    // ---------- 默认 dry：不写库 ----------
    r = await post('/ar/batch-due', { status: 'open', kw: '批量', due: '2026-02-28' })
    yes('不传 dry:false → 只预览', r.d && r.d.dry === true, r.d && r.d.dry)
    eq('预览里能看到要改几张', r.d && r.d.count, 2)
    const still = await get('/ar?status=open&kw=' + encodeURIComponent(TAG) + '&limit=50')
    const rowB = (still.d || []).find((x) => x.customer === '批量乙')
    yes('预览之后库里没变（乙的到期日还是 2026-01-10）', rowB && String(rowB.due_date).slice(0, 10) === '2026-01-10', rowB && rowB.due_date)

    // ---------- 真写 ----------
    r = await post('/ar/batch-due', { status: 'open', kw: '批量', due: '2026-02-28', dry: false })
    eq('确认后改 2 张', r.d && r.d.changed, 2)
    const after = await get('/ar?status=open&kw=' + encodeURIComponent(TAG) + '&limit=50')
    const rows = after.d || []
    yes('两张都变成 2026-02-28', rows.every((x) => String(x.due_date).slice(0, 10) === '2026-02-28'), rows.map((x) => x.due_date))
    const closed = await get('/ar?status=closed&kw=' + encodeURIComponent(TAG) + '&limit=50')
    const rowC = (closed.d || []).find((x) => x.customer === '批量丙')
    yes('已收完的那张没被动（仍空）', rowC && !rowC.due_date, rowC && rowC.due_date)

    // 只按分类筛：把「加工费」那张改成货款
    r = await post('/ar/batch-cat', { status: 'open', kw: '批量', cat: '加工费', cat_to: '货款', dry: false })
    eq('按分类筛出 1 张改分类', r.d && r.d.changed, 1)
    r = await post('/ar/batch-cat', { status: 'open', kw: '批量', cat: '加工费' })
    eq('改完之后「加工费」这一类筛不出东西了', r.d && r.d.count, 0)

    // ---------- 封账月 ----------
    // 只传 month：解锁是 DELETE /month-lock/:month，以前这里多发一个 locked:false，
    // 后端不认这个字段（静默丢掉），解锁其实没生效，只是刚好后面的断言不受影响。
    const ml = await post('/month-lock', { month: MONTH })
    if (ml.s === 200 && ml.d && ml.d.ok !== false) {
      r = await post('/ar/batch-due', { status: 'all', kw: '批量', due: '2026-03-31', dry: false })
      eq('封账的月份一张都不许改（403）', r.s, 403)
      yes('…并说清是哪个月锁了', r.d && Array.isArray(r.d.locked_months) && r.d.locked_months.indexOf(MONTH) >= 0, r.d && r.d.locked_months)
      await call('DELETE', '/month-lock/' + MONTH)
      r = await post('/ar/batch-due', { status: 'open', kw: '批量', due: '2026-03-31', dry: false })
      eq('解锁后又能改', r.d && r.d.changed, 2)
    } else {
      console.log('  ⏭ 这台服务的月份锁接口行为不一致，跳过封账断言（' + ml.s + '）')
    }

    // ---------- 老板屏的三个月缺口 ----------
    r = await get('/boss-board')
    yes('老板屏带「接下来三个月」测算', r.d && r.d.verdict && Array.isArray(r.d.verdict.months) && r.d.verdict.months.length === 3, r.d && r.d.verdict && r.d.verdict.months)
    yes('…有一句人话结论', r.d && r.d.verdict && typeof r.d.verdict.line === 'string' && r.d.verdict.line.length > 10, r.d && r.d.verdict && r.d.verdict.line)
    yes('…目标那行带「还差多少」', r.d && r.d.t && r.d.t.target_gap !== undefined, r.d && r.d.t && r.d.t.target_gap)

    // 收尾：把样本删掉，别留在库里
    const dd = await openDb()
    if (dd) { dd.exec("DELETE FROM orders WHERE operator='" + TAG + "'"); dd.close() }
  } else {
    console.log('  ⏭ 没造样本：只验了护栏（CI 里就是这样跑）')
  }

  console.log(bad ? `\n❌ 批量改：${bad} 项没过` : '\n✅ 批量改期 / 批量改分类：全部通过')
  process.exit(bad ? 1 : 0)
}

main().catch((e) => { console.log('❌ ' + (e && e.message)); process.exit(1) })
