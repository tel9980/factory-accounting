// 输入健壮性回归：把「接口回 200/500，账却错了」这一类入口问题钉住。
//
// 第 72 轮「能不能稳定、准确使用」验收时实测出来的三类问题，共同点是静态检查看不出来，
// 只能真打接口：
//   1. body 是 JSON 字面量 null → 19 条无参写路由直接 500（/orders /incomes /seal /batch /auth/* …）。
//      根因是 await c.req.json().catch(() => ({})) 只兜「解析抛错」，JSON.parse('null') 是成功返回 null。
//   2. 收 account_id 的写路由不校验账户是否存在 → 记出一条挂在已删账户上的现金流：
//      钱不进任何账户（/accounts 合计 ≠ /kpi 现金），/selfcheck 报「有 N 条现金流水挂的账户已经删了」。
//   3. 枚举/数值字段写错被静默归一（kind:'zzz' 当进货、direction:'zzz' 当预收、months:'x' 当 0 不摊销、
//      rate:'x' 当 0、期初 -100 亿照收），接口回 ok，账上凭空多/少一笔，事后查不出来。
//
// 用法：node scripts/test-robust.mjs [--base http://127.0.0.1:8791] [--key 8888]

const args = process.argv.slice(2)
const arg = (name, dflt) => {
  const i = args.indexOf('--' + name)
  return i >= 0 && args[i + 1] ? args[i + 1] : dflt
}
const BASE = arg('base', 'http://127.0.0.1:8791').replace(/\/$/, '')
const KEY = arg('key', '8888')
const H = { 'X-Access-Key': KEY, 'Content-Type': 'application/json' }
const TODAY = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10)

let pass = 0
const bad = []
const ok = (m) => { pass++; console.log('  ✅ ' + m) }
const no = (m, d) => { bad.push(m); console.log('  ❌ ' + m + (d === undefined ? '' : ' → ' + JSON.stringify(d))) }
const eq = (label, got, want) => (String(got) === String(want) ? ok(`${label} = ${want}`) : no(`${label} 应为 ${want}`, got))
const num0 = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0 }

// raw：直接把字符串当请求体发（模拟 JSON 字面量 null / [] / "abc"）
const send = async (method, p, raw) => {
  const r = await fetch(BASE + p, { method, headers: H, body: raw })
  let d = null
  try { d = await r.json() } catch (e) { d = null }
  return { status: r.status, d, headers: r.headers }
}
const call = (method, p, body) => send(method, p, body === undefined ? undefined : JSON.stringify(body))

// 这些是「没有任何必填字段也该回 4xx、绝不能 500」的无参写路由
const NULL_BODY_PATHS = [
  '/orders', '/incomes', '/expenses', '/advances', '/accounts', '/material-moves',
  '/prepaids', '/assets', '/debts', '/payables', '/transfers', '/fixed',
  '/seal', '/unseal', '/batch', '/track-ack', '/quote-ack'
]

const run = async () => {
  // ── 1. body 是 JSON 字面量 null ──
  // 第 73 轮补强：以前这里只断言「不 5xx」，结果 /seal、/batch 这类「没有必填字段」的路由
  // 收 body=null 照样回 200（参数一个都没收到，调用方以为生效了）—— 断言形同虚设。
  // 现在必须 4xx：要么路由自己判的（缺字段），要么中间件顶成 400 bad_body。
  console.log('\n[1] body = null（JSON 字面量，不是空串）必须 4xx，不能 200 也不能 500')
  const nullBad = []
  for (const p of NULL_BODY_PATHS) {
    const r = await send('POST', p, 'null')
    if (r.status < 400 || r.status >= 500) nullBad.push(`${p} → ${r.status}`)
  }
  eq(`${NULL_BODY_PATHS.length} 条无参写路由 body=null 的「非 4xx」条数`, nullBad.length, 0)
  if (nullBad.length) for (const b of nullBad) no('  ' + b)

  // 没有必填字段的路由（本来会 200）必须由中间件顶成 400 bad_body，且带上收尾头
  for (const p of ['/seal', '/batch']) {
    const r = await send('POST', p, 'null')
    eq(`${p} body=null → 400 bad_body`, [r.status, r.d && r.d.code], [400, 'bad_body'])
    eq(`${p} body=null 仍然走完中间件（有 Server-Timing）`, !!r.headers.get('server-timing'), true)
  }

  // /seal 没有任何必填字段，body=null 会真的把账本封存（这是它的正常行为，不是 bug），
  // 但这之后的写接口全部 423，后面的用例就没法跑了 —— 先解封。
  const un = await call('POST', '/unseal', { confirm: true })
  eq('body=null 之后解封（避免后面用例被 423 带偏）', un.status, 200)

  // 其他非对象字面量同样不能 500（以前只有 null 中招，这里一并守住）
  for (const raw of ['[]', '"abc"', '123', 'true', '']) {
    const r = await send('POST', '/orders', raw)
    const isOk = r.status < 500
    if (isOk) ok(`body=${JSON.stringify(raw)} 不 500（回 ${r.status}）`)
    else no(`body=${JSON.stringify(raw)} 打出了 ${r.status}`)
  }

  // ── 2. account_id 不存在必须 400，且不许留孤儿流水 ──
  console.log('\n[2] account_id 不存在 → 400 bad_account，不留孤儿流水')
  const o = await call('POST', '/orders', { customer: '健壮测试甲', item_name: '件', price: 1000, cost: 600, date: TODAY })
  eq('建单', o.status, 200)
  const ar = await call('GET', '/ar?status=all&limit=50')
  const rows = Array.isArray(ar.d) ? ar.d : []
  const oid = (rows.find((x) => x.customer === '健壮测试甲') || {}).id

  const badAcc = [
    ['/orders/:id/receive', `/orders/${oid}/receive`, { amount: 100, account_id: 99999, date: TODAY }],
    ['/incomes', '/incomes', { amount: 100, account_id: 99999, date: TODAY }],
    ['/expenses', '/expenses', { amount: 50, note: '健壮', account_id: 99998, date: TODAY }],
    ['/advances', '/advances', { party: '健壮测试乙', amount: 10, type: 'in', account_id: 99997, date: TODAY }],
    ['/transfers', '/transfers', { from_id: 99996, to_id: 99995, amount: 10, date: TODAY }]
  ]
  for (const [label, p, body] of badAcc) {
    const r = await call('POST', p, body)
    const code = r.d && r.d.code
    if (r.status >= 400 && r.status < 500) ok(`${label} 不存在的账户被拦（${r.status} ${code || ''}）`)
    else no(`${label} 应该被拦，实际 ${r.status}`, r.d)
  }
  const sc = await call('GET', '/selfcheck')
  eq('灌完坏账户后自检 account_orphan', num0(sc.d && sc.d.account_orphan), 0)
  eq('灌完坏账户后自检 bad', num0(sc.d && sc.d.bad), 0)

  // 合法账户仍要能记账（别把正常路堵死）
  const accs = await call('GET', '/accounts')
  const aid = ((accs.d && accs.d.accounts) || [])[0]
  if (aid) {
    const good = await call('POST', '/orders/' + oid + '/receive', { amount: 100, account_id: aid.id, date: TODAY })
    eq('合法账户收款照常成功', good.status, 200)
    const kpi = await call('GET', '/kpi')
    const acc2 = await call('GET', '/accounts')
    eq('kpi 现金 = 账户合计（没有挂在账户外的钱）',
      Math.round(num0(kpi.d && kpi.d.cash_now) * 100),
      Math.round(num0(acc2.d && acc2.d.total_balance) * 100))
  } else no('没查到默认账户，后面的合法收款没测')

  // ── 3. 枚举 / 数值字段写错必须 400，不许静默归一 ──
  console.log('\n[3] 枚举/数值写错 → 400，不许静默当成某个默认值')
  const enumCases = [
    ['材料出入库 kind=zzz', '/material-moves', { material: '健壮钢板', qty: 5, kind: 'zzz', date: TODAY }, 'bad_enum'],
    ['预收预付 direction=zzz', '/advances', { party: '健壮测试丙', amount: 300, direction: 'zzz', date: TODAY }, 'bad_enum'],
    ['预付摊销月数 months=x', '/prepaids', { name: '健壮租金', total: 1200, months: 'x', start_date: TODAY }, 'bad_amount'],
    ['借款年利率 rate=x', '/debts', { lender: '健壮银行', principal: 100000, rate: 'x', start_date: TODAY }, 'bad_amount'],
    ['账户类型 kind=zzz', '/accounts', { name: '健壮户', kind: 'zzz' }, 'bad_enum'],
    ['账户期初 -100 亿', '/accounts', { name: '健壮户2', opening: -10000000000 }, 'bad_amount'],
    // 第 73 轮 P1-2：这些以前「不是 A 就当 B」，拼错就静默记成默认那一类
    ['返工类型 kind=rwrok', '/rework', { party: '健壮丙', cost: 100, kind: 'rwrok', date: TODAY }, 'bad_enum'],
    ['返工责任 fault=xx', '/rework', { party: '健壮丙', cost: 100, fault: 'xx', date: TODAY }, 'bad_enum'],
    ['借款种类 kind=bankk', '/debts', { lender: '健壮钱庄', principal: 50000, kind: 'bankk', start_date: TODAY }, 'bad_enum'],
    ['还款方式 pay_kind=xx', '/debts', { lender: '健壮钱庄', principal: 50000, pay_kind: 'xx', start_date: TODAY }, 'bad_enum'],
    ['税种 kind=vatx', '/tax-remit', { amount: 100, kind: 'vatx', date: TODAY }, 'bad_enum'],
    ['发票 type=inn 拼错成销项', '/invoices', { type: 'inn', party: '健壮客户', amount: 1000, date: TODAY }, 'bad_enum'],
    ['收支分类 type=inn', '/categories', { type: 'inn', name: '健壮分类' }, 'bad_enum'],
    ['对账差异方式 mode=addd', '/recon-fix', { type: 'ar', party: '健壮客户', month: TODAY.slice(0, 7), mode: 'addd', amount: 100 }, 'bad_enum'],
    ['对账 type=apx（拼错方向）', '/reconcile', { type: 'apx', text: '' }, 'bad_enum'],
    ['批量导入 type=zzz', '/import-rows', { type: 'zzz', text: '甲,100' }, 'bad_enum'],
    ['银行认领 target_type=xxx', '/bank-flows/1/match', { target_type: 'xxx', target_id: 1 }, 'bad_enum'],
    ['银行认领 account_id=99993', '/bank-flows/1/match', { target_type: 'order', target_id: 1, account_id: 99993 }, 'bad_account']
  ]
  for (const [label, p, body, wantCode] of enumCases) {
    const r = await call('POST', p, body)
    const code = r.d && r.d.code
    // 已经存在的（同名等）当 400 也算被拦住，但优先看 code
    if (r.status === 400 && (!wantCode || code === wantCode)) ok(`${label} → 400 ${code || ''}`)
    else if (r.status === 400) no(`${label} 回了 400 但 code 不是 ${wantCode}`, code)
    else no(`${label} 应该 400，实际 ${r.status}`, r.d)
  }

  // 写对的值必须照常进去（防止过渡收紧把正常业务挡住）
  console.log('\n[4] 写对的值必须照常成功')
  const goodCases = [
    ['材料进货 kind=in', '/material-moves', { material: '健壮钢板', qty: 5, kind: 'in', price: 10, date: TODAY }],
    ['预收 direction=out', '/advances', { party: '健壮测试丁', amount: 300, direction: 'out', date: TODAY }],
    ['预收 type=out（老字段名）', '/advances', { party: '健壮测试戊', amount: 200, type: 'out', date: TODAY }],
    ['预付 12 个月', '/prepaids', { name: '健壮租金2', total: 1200, months: 12, start_date: TODAY }],
    ['借款利率填 4.35%', '/debts', { lender: '健壮银行2', principal: 100000, rate: '4.35%', term_months: 12, start_date: TODAY }],
    ['账户正常开', '/accounts', { name: '健壮户3', kind: 'cash', opening: 5000 }],
    // 第 73 轮 P1-2：枚举「不传」必须仍按默认值走（收紧不能把默认用法挡住）
    ['返工不传 kind（默认返工）', '/rework', { party: '健壮丁', cost: 50, date: TODAY }],
    ['借款不传 kind/pay_kind（默认银行/按期付息）', '/debts', { lender: '健壮银行3', principal: 20000, start_date: TODAY }],
    ['税种不传（默认其他税）', '/tax-remit', { amount: 50, date: TODAY }],
    ['发票不传 type（默认销项）', '/invoices', { party: '健壮客户2', amount: 800, date: TODAY }]
  ]
  for (const [label, p, body] of goodCases) {
    const r = await call('POST', p, body)
    eq(label, r.status, 200)
  }

  // 预收/预付不能记反
  // GET /advances 默认只列「预收」（type=in），要查预付得带 ?type=out
  const advList = await call('GET', '/advances?type=out')
  const advRows = Array.isArray(advList.d) ? advList.d : ((advList.d && advList.d.rows) || [])
  const din = advRows.find((x) => x.party === '健壮测试丁')
  const wu = advRows.find((x) => x.party === '健壮测试戊')
  if (din) eq('direction=out 记成「付出」（type=out）', String(din.type), 'out')
  else no('没查到 direction=out 那条预收预付')
  if (wu) eq('type=out 老写法也记成「付出」', String(wu.type), 'out')
  else no('没查到 type=out 那条预收预付')

  const sc2 = await call('GET', '/selfcheck')
  eq('全部跑完自检 bad', num0(sc2.d && sc2.d.bad), 0)

  console.log('')
  if (bad.length) {
    console.log(`❌ 输入健壮性测试失败：${bad.length} 项`)
    for (const b of bad.slice(0, 20)) console.log('   · ' + b)
    process.exit(1)
  }
  console.log(`✅ 输入健壮性测试全部通过（${pass} 项）`)
}

run().catch((e) => { console.error('测试脚本自己崩了：', e); process.exit(1) })
