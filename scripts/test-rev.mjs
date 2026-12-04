// 第 68 轮 P0-3 回归：改单必须带乐观锁
//
// 为什么要这个测试：
//   10 个 PATCH 里只有 3 个（/orders、/payables、/orders/:id/progress）带 rev，
//   另外 7 个是「读出来 → 改 → 写回去」，中间没有任何闸门。两个窗口同时打开同一笔，
//   后保存的把前一个的改动整个盖掉，两边都提示「保存成功」—— 谁改的丢了都不知道。
//   更常见的是：老板在电脑上改了借款本金，会计在手机上同时标「已停摊」，两个人都以为成了。
//
// 断言方式：
//   1) 详情/列表里必须回 rev（前端要把它带回去）；
//   2) 带对的 rev 改 → 200；
//   3) 拿着「上一版的 rev」再改一次 → 409 + code=conflict（这才是真闸门）；
//   4) 不传 rev → 仍然 200（老客户端 / 脚本不能因为加了这个就改不动）；
//   5) 支出流水没有 rev 列，用 expect_amount 值级锁：拿旧金额保存 → 409。
//
// 用法：node scripts/test-rev.mjs [--base http://127.0.0.1:8791] [--key 8888]

const args = process.argv.slice(2)
const arg = (name, dflt) => {
  const i = args.indexOf('--' + name)
  return i >= 0 && args[i + 1] ? args[i + 1] : dflt
}
const BASE = arg('base', 'http://127.0.0.1:8791').replace(/\/$/, '')
const KEY = arg('key', '8888')
const H = { 'X-Access-Key': KEY, 'Content-Type': 'application/json', 'User-Agent': 'curl/8' }
const TAG = 'REV' + Date.now().toString(36).slice(-4)
// 测试专用月份：run-all 会把「今年」的各月逐个结账锁死（结账后写接口回 403 month_locked），
// 所以这里用一个明年往后的月份，跟别的测试不打架。
const LM = '2027-' + String(3 + (Date.now() % 6)).padStart(2, '0')

let pass = 0
const bad = []
const ok = (m) => { pass++; console.log('  ✅ ' + m) }
const no = (m, d) => { bad.push(m); console.log('  ❌ ' + m + (d === undefined ? '' : ' → ' + JSON.stringify(d).slice(0, 300))) }
const eq = (m, got, want) => (String(got) === String(want) ? ok(m) : no(m, { got, want }))
const hasRev = (m, o) => (o && o.rev !== undefined && o.rev !== null ? ok(m) : no(m, o))

async function call(method, path, body) {
  const r = await fetch(BASE + path, { method, headers: H, body: body === undefined ? undefined : JSON.stringify(body) })
  const text = await r.text()
  let d = {}
  try { d = JSON.parse(text) } catch (e) { d = { raw: text.slice(0, 200) } }
  return { status: r.status, d }
}
const get = (p) => call('GET', p)
const post = (p, b) => call('POST', p, b)
const patch = (p, b) => call('PATCH', p, b)

async function main() {
  await post('/auth/setup', { key: KEY })

  // ── ① 借款 ──
  {
    const p = await post('/debts', { lender: TAG + '银行', principal: 10000, start_date: LM + '-05' })
    eq('① 建借款 200', p.status, 200)
    const d = ((await get('/debts')).d.debts || []).find((x) => x.lender === TAG + '银行')
    hasRev('① 借款列表回 rev', d)
    if (d) {
      const r1 = Number(d.rev)
      eq('① 带对 rev 改本金 → 200', (await patch('/debts/' + d.id, { principal: 9000, rev: r1 })).status, 200)
      const r2 = await patch('/debts/' + d.id, { principal: 8000, rev: r1 })
      eq('① 拿旧 rev 再改 → 409', r2.status, 409)
      eq('① 409 带 code=conflict', r2.d.code, 'conflict')
      eq('① 不传 rev 仍能改（老客户端）', (await patch('/debts/' + d.id, { principal: 7000 })).status, 200)
    }
  }

  // ── ② 预付 ──
  {
    const p = await post('/prepaids', { name: TAG + '房租', total: 12000, months: 12, start_date: LM + '-01' })
    eq('② 建预付 200', p.status, 200)
    const d = ((await get('/prepaids')).d.prepaids || []).find((x) => x.name === TAG + '房租')
    hasRev('② 预付列表回 rev', d)
    if (d) {
      eq('② 带对 rev 改 → 200', (await patch('/prepaids/' + d.id, { active: 0, rev: Number(d.rev) })).status, 200)
      const r2 = await patch('/prepaids/' + d.id, { active: 0, rev: Number(d.rev) })
      eq('② 旧 rev → 409', r2.status, 409)
      eq('② 409 带 code=conflict', r2.d.code, 'conflict')
    }
  }

  // ── ③ 账户 ──
  {
    const a = ((await get('/accounts')).d.accounts || [])[0]
    hasRev('③ 账户列表回 rev', a)
    if (a) {
      eq('③ 带对 rev 改名 → 200', (await patch('/accounts/' + a.id, { name: a.name, rev: Number(a.rev) })).status, 200)
      const r2 = await patch('/accounts/' + a.id, { name: a.name, rev: Number(a.rev) })
      eq('③ 旧 rev → 409', r2.status, 409)
      eq('③ 409 带 code=conflict', r2.d.code, 'conflict')
    }
  }

  // ── ④ 报价 ──
  {
    const p = await post('/quotes', { party: TAG + '客户', item: '支架', qty: 10, price: 500, cost: 300 })
    eq('④ 建报价 200', p.status, 200)
    const d = ((await get('/quotes')).d.rows || []).find((x) => x.party === TAG + '客户')
    hasRev('④ 报价列表回 rev', d)
    if (d) {
      eq('④ 带对 rev 改价 → 200', (await patch('/quotes/' + d.id, { price: 520, rev: Number(d.rev) })).status, 200)
      const r2 = await patch('/quotes/' + d.id, { price: 530, rev: Number(d.rev) })
      eq('④ 旧 rev → 409', r2.status, 409)
      eq('④ 409 带 code=conflict', r2.d.code, 'conflict')
    }
  }

  // ── ⑤ 发票 ──
  {
    const p = await post('/invoices', { type: 'out', party: TAG + '客户', amount: 1000, tax: 115, date: LM + '-10' })
    eq('⑤ 建发票 200', p.status, 200)
    const d = ((await get('/invoices')).d.rows || []).find((x) => x.party === TAG + '客户')
    hasRev('⑤ 发票列表回 rev', d)
    if (d) {
      eq('⑤ 带对 rev 改额度 → 200', (await patch('/invoices/' + d.id, { amount: 1200, rev: Number(d.rev) })).status, 200)
      const r2 = await patch('/invoices/' + d.id, { amount: 1300, rev: Number(d.rev) })
      eq('⑤ 旧 rev → 409', r2.status, 409)
      eq('⑤ 409 带 code=conflict', r2.d.code, 'conflict')
    }
  }

  // ── ⑥ 对账记录 ──
  {
    const rows = ((await get('/recon-log')).d.rows || [])
    const d = rows[0]
    if (d) {
      hasRev('⑥ 对账记录回 rev', d)
      const r = await patch('/recon-log/' + d.id, { done: 1, rev: Number(d.rev) })
      eq('⑥ 带对 rev 标完成 → 200', r.status, 200)
      const r2 = await patch('/recon-log/' + d.id, { done: 0, rev: Number(d.rev) })
      eq('⑥ 旧 rev → 409', r2.status, 409)
      eq('⑥ 409 带 code=conflict', r2.d.code, 'conflict')
    } else {
      ok('⑥ 没有对账记录，跳过（不算失败）')
    }
  }

  // ── ⑦ 支出流水（值级乐观锁，没有 rev 列）──
  {
    const amt = 88 + Math.floor(Math.random() * 900)
    const p = await post('/expenses', { amount: amt, category: '水电', date: LM + '-11', remark: TAG + '支出', confirm_dup: true })
    eq('⑦ 建支出 200', p.status, 200)
    const list = await get('/expenses?month=' + LM)
    const arr = Array.isArray(list.d) ? list.d : (list.d.rows || list.d.expenses || [])
    const ex = arr.find((x) => Number(x.amount) === amt && String(x.remark || '') === TAG + '支出')
    if (ex) {
      ok('⑦ 支出能查到')
      eq('⑦ 改金额 → 200', (await patch('/ledger/' + ex.id, { amount: amt + 11 })).status, 200)
      const r2 = await patch('/ledger/' + ex.id, { amount: amt + 22, expect_amount: amt })
      eq('⑦ 拿旧金额保存 → 409', r2.status, 409)
      eq('⑦ 409 带 code=conflict', r2.d.code, 'conflict')
      eq('⑦ 拿当前金额保存 → 200', (await patch('/ledger/' + ex.id, { amount: amt + 22, expect_amount: amt + 11 })).status, 200)
    } else {
      no('⑦ 支出没查到', arr.slice(0, 3))
    }
  }

  console.log(`\n=== 改单乐观锁：${pass} 项通过${bad.length ? '，❌ ' + bad.length + ' 项没过' : '，✅ 全过'} ===`)
  if (bad.length) { console.log('失败项：'); bad.forEach((x) => console.log('  · ' + x)); process.exitCode = 1 }
}

main().catch((e) => { console.error('跑崩了：', e); process.exitCode = 1 })
