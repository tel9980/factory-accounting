#!/usr/bin/env node
// 客户欠款排行（/party-capital）与月度作业卡（/month-todo）的回归测试。
//
// 这两块都只做「已有数据的重排」，所以最怕的不是算不出来，是**算错还很好看**：
//   1) 集中度算错 → 老板以为风险分散，其实压在 3 家；
//   2) 未收把「已核销坏账」算进去 → 欠款虚高，天天催已经一笔勾销的客户；
//   3) 回款变慢用错基期 → 把「本来就没做这家」误报成「回款变差」；
//   4) 作业卡把没做的事标成做完了 → 月底直接结账，问题带进下个月。
//
// 用法：
//   node scripts/test-capital.mjs --base http://127.0.0.1:8791 --key 8888
//   node scripts/test-capital.mjs --base ... --key 8888 --data /tmp/fa_x   # 带库造样本
import process from 'node:process'
import fs from 'node:fs'
import path from 'node:path'

const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : d }
const BASE = arg('base', 'http://127.0.0.1:8791').replace(/\/$/, '')
const KEY = arg('key', '8888')
const DATA = arg('data', '')
const TAG = '钱压测'
const M = arg('month', new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 7))

let bad = 0
const ok = (m) => console.log('  ✅ ' + m)
const no = (m, x) => { bad++; console.log('  ❌ ' + m + (x !== undefined ? ' ' + JSON.stringify(x) : '')) }
const yes = (m, c, x) => (c ? ok(m) : no(m, x))
const eq = (m, got, want) => (got === want ? ok(`${m} = ${want}`) : no(`${m} 应为 ${want} → ${got}`))

async function call(method, p, body, keyHeaders) {
  const h = Object.assign({ 'x-access-key': KEY }, keyHeaders || {})
  const o = { method, headers: h }
  if (body !== undefined) { h['content-type'] = 'application/json'; o.body = JSON.stringify(body) }
  const r = await fetch(BASE + p, o)
  const t = await r.text()
  let d = t
  try { d = JSON.parse(t) } catch (e) { /* 非 JSON */ }
  return { s: r.status, d }
}
const get = (p) => call('GET', p)

let _D = null
async function openDb() {
  if (!DATA) return null
  const f = path.join(DATA, 'book1.db')
  if (!fs.existsSync(f)) return null
  if (!_D) { try { _D = (await import('node:sqlite')).DatabaseSync } catch (e) { return null } }
  return new _D(f)
}

// 样本设计（全部围绕「算错还很好看」）：
//   甲  12 万对账 / 收 12 万        —— 正常、已收清，不该出现在欠款榜
//   乙  40 万对账 / 收 10 万        —— 欠 30 万，最大一家
//   丙  20 万对账 / 收  5 万        —— 欠 15 万
//   丁  10 万对账 / 收  0           —— 欠 10 万，且拖了 200 天
//   戊   5 万对账 / 收  5 万，但核销 2 万 —— 已核销的不许算进未收
function seed(Db) {
  const d = new Db(path.join(DATA, 'book1.db'))
  d.exec("DELETE FROM orders WHERE operator='" + TAG + "'")
  const ins = d.prepare('INSERT INTO orders (customer,item_name,price,status,paid,written_off,created_at,month,operator) VALUES (?,?,?,?,?,?,?,?,?)')
  const day = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10) + ' 09:00:00'
  ins.run('钱压甲', '月度对账', 120000, 0, 120000, 0, day(20), M, TAG)
  ins.run('钱压乙', '月度对账', 400000, 0, 100000, 0, day(40), M, TAG)
  ins.run('钱压丙', '月度对账', 200000, 0, 50000, 0, day(60), M, TAG)
  ins.run('钱压丁', '月度对账', 100000, 0, 0, 0, day(200), M, TAG)
  ins.run('钱压戊', '月度对账', 50000, 0, 50000, 20000, day(30), M, TAG)
  d.close()
}

async function main() {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(BASE + '/me'); if (r.status < 500) break } catch (e) { /* 等 */ }
    await new Promise((r) => setTimeout(r, 1000))
  }
  console.log('客户欠款排行 / 月度作业卡：' + BASE)
  let r = await get('/me')
  if (r.s === 401) {
    r = await call('POST', '/auth/setup', { key: KEY })
    if (!r.d || !r.d.ok) { console.log('❌ 设口令失败 ' + JSON.stringify(r.d)); process.exit(1) }
    ok('新建库设好口令')
  }

  // ---------- 结构（CI 也能跑） ----------
  r = await get('/party-capital')
  eq('/party-capital 通', r.s, 200)
  yes('…带一句人话结论', r.d && typeof r.d.line === 'string' && r.d.line.length > 5, r.d && r.d.line)
  yes('…带集中度三个数', r.d && typeof r.d.top5_pct === 'number' && typeof r.d.total_open === 'number', r.d && [r.d.total_open, r.d.top5, r.d.top5_pct])
  r = await get('/party-capital?months=3')
  eq('可以只看 3 个月', r.d && r.d.months, 3)
  r = await get('/party-capital?months=999')
  eq('月份数封顶 24（防止一次算十年拖死）', r.d && r.d.months, 24)

  r = await get('/month-todo')
  eq('/month-todo 通', r.s, 200)
  const items = (r.d && r.d.items) || []
  yes('作业卡每项都有 key/名称/是否完成/去哪做', items.length >= 8 && items.every((x) => x.key && x.name && typeof x.done === 'boolean' && x.hint), items.length)
  yes('…还有「还剩几件」那句话', r.d && typeof r.d.line === 'string' && r.d.remain === items.filter((x) => !x.done).length, r.d && [r.d.remain, r.d.line])
  yes('…不允许出现「无法判定却算完成」的项', items.every((x) => x.key !== 'check'), items.map((x) => x.key))

  if (!DATA) {
    console.log('  ⏭ 没有 --data：只验了结构与口径（CI 里就是这样跑）')
    console.log(bad ? `\n❌ ${bad} 项没过` : '\n✅ 客户欠款排行 / 月度作业卡：结构全通过')
    process.exit(bad ? 1 : 0)
  }
  if (!fs.existsSync(path.join(DATA, 'book1.db'))) {
    console.log('  ⏭ 数据目录里没有 book1.db，跳过造样本')
    console.log(bad ? `\n❌ ${bad} 项没过` : '\n✅ 结构全通过')
    process.exit(bad ? 1 : 0)
  }

  const Db = (await import('node:sqlite')).DatabaseSync
  seed(Db)

  r = await get('/party-capital?month=' + M + '&months=12')
  const rows = (r.d && r.d.rows) || []
  const by = {}
  for (const x of rows) by[x.party] = x
  eq('未收总额 = 30万+15万+10万（戊已核销的那 2 万不算）', r.d.total_open, 550000)
  eq('乙 欠 30 万', by['钱压乙'] && by['钱压乙'].unpaid, 300000)
  eq('丙 欠 15 万', by['钱压丙'] && by['钱压丙'].unpaid, 150000)
  eq('戊 已收满+核销 2 万 → 未收 0', by['钱压戊'] && by['钱压戊'].unpaid, 0)
  eq('甲 已收清 → 未收 0', by['钱压甲'] && by['钱压甲'].unpaid, 0)
  yes('欠款榜按金额降序（乙 30 万排第一）', r.d.top && r.d.top[0] && r.d.top[0].party === '钱压乙', r.d.top && r.d.top[0] && r.d.top[0].party)
  eq('集中度：前 5 家 / 未收总额 = 100%（只有 3 家欠钱）', r.d.top5_pct, 100)
  yes('丁 拖了 200 天，天数要算出来', by['钱压丁'] && by['钱压丁'].days >= 199, by['钱压丁'] && by['钱压丁'].days)
  yes('已收清的不出现在「最该催」里', (r.d.top || []).every((x) => x.unpaid > 0), (r.d.top || []).map((x) => x.party))

  // 年度同比基期：去年没单 → 不该报「回款变慢」
  yes('去年没单的客户不算「回款变慢」（基期为空不误报）', Array.isArray(r.d.slower) && r.d.slower.every((x) => x.last_amt > 0), r.d.slower)

  // ---------- 作业卡：真的从数据里判 ----------
  r = await get('/month-todo?month=' + M)
  const m = {}
  for (const x of r.d.items) m[x.key] = x
  yes('本月有单 → 「单据录进来」自动打勾', m.input && m.input.done === true, m.input && m.input.detail)
  yes('没备份 → 「备份一次」不打勾', m.backup && m.backup.done === false, m.backup && m.backup.detail)
  yes('没锁账 → 「结账锁定」不打勾，并且把未结清金额带出来', m.lock && m.lock.done === false && /未结清/.test(m.lock.detail), m.lock && m.lock.detail)
  yes('没说「都做完了」（本月确实还有没做的）', r.d.remain > 0, r.d.remain)

  // 备份一次，看它是否自动变绿
  // 走云端备份（POST /cloud-backup）：GET /backup 只导出不落库，作业卡判的是「有没有备份过」
  const bk = await call('POST', '/cloud-backup', {})
  yes('云端备份能落库', bk.s === 200 && bk.d && (bk.d.ok || bk.d.id), [bk.s, bk.d && (bk.d.ok || bk.d.error)])
  r = await get('/month-todo?month=' + M)
  const b2 = (r.d.items || []).find((x) => x.key === 'backup')
  yes('备份之后「备份一次」自动变绿', b2 && b2.done === true, b2 && b2.detail)

  const dd = new Db(path.join(DATA, 'book1.db'))
  dd.exec("DELETE FROM orders WHERE operator='" + TAG + "'")
  dd.close()
  console.log(bad ? `\n❌ 客户欠款排行 / 月度作业卡：${bad} 项没过` : '\n✅ 客户欠款排行 / 月度作业卡：全部通过')
  process.exit(bad ? 1 : 0)
}

main().catch((e) => { console.log('❌ ' + (e && e.message)); process.exit(1) })
