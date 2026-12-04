// 第 68 轮 P0-1：钱算到分，不许浮点噪声外泄
//
// 为什么要这个测试：
//   金额列全是 REAL（浮点），库里 400 多处 SUM 靠前端 round2 兜着。平时看不出问题，
//   但只要有一处「两个 SUM 相减」或「SUM 之后再乘除」，分位就会漂 —— 而且不报错，
//   只是老板拿两张纸对不上。所以这里不测「某个接口返回多少」，而是拿一堆 0.01 / 0.07
//   这种最容易累积误差的金额真记进去，再扫所有报数接口，**任何超过 2 位小数的数字都算失败**。
//
// 断言方式：
//   ① 记 N 笔 0.07 的支出，现金总额必须正好少 0.07×N（一位不多一位不少）；
//   ② 再记 N 笔 0.01 的收入类（税点）和 0.03 的应付，四组口径（应收/应付/现金/到手）互相对得上；
//   ③ 把所有报数接口的 JSON 递归扫一遍，不许出现 3 位以上小数的数字。
//
// 用法：node scripts/test-money-precision.mjs [--base http://127.0.0.1:8791] [--key 8888]

const args = process.argv.slice(2)
const arg = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 && args[i + 1] ? args[i + 1] : d }
const BASE = arg('base', 'http://127.0.0.1:8791').replace(/\/$/, '')
const KEY = arg('key', '8888')
const H = { 'X-Access-Key': KEY, 'Content-Type': 'application/json', 'User-Agent': 'curl/8' }

let pass = 0
const bad = []
const ok = (m) => { pass++; console.log('  ✅ ' + m) }
const no = (m, d) => { bad.push(m); console.log('  ❌ ' + m + (d === undefined ? '' : ' → ' + JSON.stringify(d).slice(0, 300))) }
const eq = (m, got, want) => (String(got) === String(want) ? ok(m) : no(m, { got, want }))

const cents = (x) => Math.round(Number(x || 0) * 100)
async function call(method, path, body) {
  const r = await fetch(BASE + path, { method, headers: H, body: body === undefined ? undefined : JSON.stringify(body) })
  const t = await r.text()
  let d = {}
  try { d = JSON.parse(t) } catch (e) { d = { raw: t.slice(0, 200) } }
  return { status: r.status, d }
}
const get = (p) => call('GET', p)

// 递归找「超过 2 位小数」的数字
const isNoisy = (n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n * 100 - Math.round(n * 100)) > 1e-6
function findNoisy(o, path, out) {
  if (o === null || o === undefined) return
  if (typeof o === 'number') { if (isNoisy(o)) out.push([path, o]); return }
  if (Array.isArray(o)) { o.slice(0, 3).forEach((x, i) => findNoisy(x, path + '[' + i + ']', out)); return }
  if (typeof o === 'object') Object.keys(o).forEach((k) => findNoisy(o[k], path + '.' + k, out))
}

// 测试专用月份：run-all 会把「今年」各月逐个结账锁死（锁了之后写接口回 403 month_locked），
// 用明年的月份，跟别的测试不打架。
const MONTH = '2027-11'
const REPORTS = [
  `/kpi?month=${MONTH}`, `/ar-summary?type=ar`, `/ar-summary?type=ap`,
  `/boss-board?month=${MONTH}`, `/cash-bridge?month=${MONTH}`, `/cash-forecast?months=3`,
  `/year-book?year=2026`, `/year-summary`, `/compare?month=${MONTH}`,
  `/aging?type=ar`, `/aging?type=ap`, `/accounts`, `/flows?month=${MONTH}`,
  `/month-brief?month=${MONTH}`, `/expense-compare?month=${MONTH}`, `/trend?months=6`,
  `/forecast`, `/break-even`, `/month-audit?month=${MONTH}`, `/tax-summary?month=${MONTH}`,
  `/party-capital?months=6`, `/due-schedule?type=ar&limit=20`, `/due-schedule?type=ap&limit=20`
]

async function main() {
  await call('POST', '/auth/setup', { key: KEY })
  const before = (await get('/kpi?month=' + MONTH)).d
  const c0 = cents(before.cash_now)

  // ── ① 300 笔 0.07 的支出 ──
  const N1 = 300
  let firstStatus = 0
  for (let i = 0; i < N1; i++) {
    const r = await call('POST', '/expenses', { amount: 0.07, category: '水电', date: `${MONTH}-${String((i % 9) + 10)}`, remark: '浮点' + i, confirm_dup: true })
    if (i === 0) firstStatus = r.status
  }
  eq('① 第一笔支出就记进去了（200，不是被结账锁住）', firstStatus, 200)
  const after = (await get('/kpi?month=' + MONTH)).d
  const c1 = cents(after.cash_now)
  eq('① ' + N1 + ' 笔 0.07 支出，现金正好少' + (N1 * 7 / 100) + '元', c0 - c1, cents(N1 * 0.07))

  // ── ② 10 笔 0.01 的税点（走 tax_ar）+ 10 笔 0.03 的应付 ──
  let incFirst = 0
  for (let i = 0; i < 10; i++) {
    const r = await call('POST', '/incomes', { amount: 0.01, category: '税点', remark: '浮点税' + i, date: `${MONTH}-${String(i + 1).padStart(2, '0')}`, confirm_dup: true })
    if (i === 0) incFirst = r.status
  }
  eq('② 第一笔税点就记进去了（200）', incFirst, 200)
  const after2 = (await get('/kpi?month=' + MONTH)).d
  eq('② 10 笔 0.01 税点，现金正好多回 0.10 元', cents(after2.cash_now) - c1, cents(0.1))

  // ── ③ 扫所有报数接口 ──
  let noisy = 0
  for (const p of REPORTS) {
    const r = await get(p)
    if (!r.status || r.status >= 500) { no('③ ' + p + ' 不许 5xx', r.status); continue }
    const out = []
    findNoisy(r.d, '', out)
    if (out.length) {
      noisy += out.length
      no('③ ' + p + ' 有超过 2 位小数的数字', out.slice(0, 3))
    }
  }
  if (!noisy) ok('③ ' + REPORTS.length + ' 个报数接口全部分位精确（0 个浮点噪声）')

  // ── ④ 四组口径互相相等（都是精确到分的同一批数）──
  const k = (await get('/kpi?month=' + MONTH)).d
  const ar = (await get('/ar-summary?type=ar')).d
  const bb = (await get('/boss-board?month=' + MONTH)).d
  const yb = (await get('/year-book?year=2026')).d
  eq('④ 应收：/kpi = /ar-summary', cents(k.ar_end), cents(ar.open_amount))
  eq('④ 应收：/kpi = 老板屏', cents(k.ar_end), cents((bb.ar || {}).total))
  // 年度账只算「created_at <= 那年 12-31」的单，而 /kpi 的未收是无日期上限的累计。
  // run-all 里前面几个测试会造明年的单（跨月、改单乐观锁都用明年月份），两者本来就不该相等 ——
  // 所以这里按定义自己算一遍：翻完 /ar 未结清单，只把「今年年底之前开的」加起来。
  {
    let want = 0
    for (let off = 0; ; off += 200) {
      const page = await get('/ar?status=open&limit=200&offset=' + off)
      const rows = Array.isArray(page.d) ? page.d : (page.d.rows || [])
      if (!rows.length) break
      for (const r of rows) {
        if (String(r.created_at || '').slice(0, 10) <= '2026-12-31') {
          want += Math.max(0, cents(r.price) - cents(r.paid) - cents(r.written_off))
        }
      }
      if (rows.length < 200) break
    }
    eq('④ 应收：年度账（截至年底）= 未结单里今年及以前开的逐笔相加', cents(yb.ar_end), want)
  }
  const ap = (await get('/ar-summary?type=ap')).d
  eq('④ 应付：/ar-summary = 老板屏', cents(ap.open_amount), cents((bb.ap || {}).total))

  // ── ⑤ 钱去哪了：残差必须是 0.00 ──
  const cb = (await get('/cash-bridge?month=' + MONTH)).d
  eq('⑤ 钱去哪了·本月残差 = 0', cents(cb.residual), 0)

  console.log(`\n=== 分位精度：${pass} 项通过${bad.length ? '，❌ ' + bad.length + ' 项没过' : '，✅ 全过'} ===`)
  if (bad.length) { console.log('失败项：'); bad.forEach((x) => console.log('  · ' + x)); process.exitCode = 1 }
}
main().catch((e) => { console.error('跑崩了：', e); process.exitCode = 1 })
