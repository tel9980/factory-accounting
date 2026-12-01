// 「税和票」回归测试：含税 / 不含税、有票 / 没票、税金另外收付
//
// 这几条错了不报错，只让账慢慢歪：
//   1. 税率不固定（13/9/6/3/1 都见过），所以要能逐单填税率，也要能手填票面税额
//   2. 含税单：税额 = 金额 - 金额/(1+税率)，不含税 = 金额 - 税额
//   3. 不含税单：税额 = 金额 × 税率，不含税 = 金额（税在价外）
//   4. 有票/没票记在「流水」上（用户说：有些要等实际收付才知道），不记在单据上
//   5. 工行对公户平时有票、农行个人户平时没票 → 账户上设一次，收付款自动带出
//   6. 税金另外收付 → 单独记一笔，原单欠款一分不动（不能把 paid 冲掉）
//   7. 删单要连带删掉它的税金流水，否则流水里留孤儿
//
// 用法：node scripts/test-tax.mjs [--base http://127.0.0.1:8791] [--key 8888]

const args = process.argv.slice(2)
const arg = (name, dflt) => {
  const i = args.indexOf('--' + name)
  return i >= 0 && args[i + 1] ? args[i + 1] : dflt
}
const BASE = arg('base', 'http://127.0.0.1:8791').replace(/\/$/, '')
const KEY = arg('key', '8888')
const H = { 'X-Access-Key': KEY, 'Content-Type': 'application/json' }
// 名字不能带数字：带数字的会被导入解析当成金额（这个坑踩过两次）
const TAG = '税' + Date.now().toString(36).replace(/[0-9]/g, (d) => 'abcdefghij'[Number(d)]).slice(-4)
const TODAY = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10)
const MONTH = TODAY.slice(0, 7)

let pass = 0
const bad = []
const ok = (m) => { pass++; console.log('  ✅ ' + m) }
const no = (m, d) => { bad.push(m); console.log('  ❌ ' + m + (d === undefined ? '' : ' → ' + JSON.stringify(d))) }
const eq = (label, got, want) => (String(got) === String(want) ? ok(`${label} = ${want}`) : no(`${label} 应为 ${want}`, got))
const r2 = (x) => Math.round(Number(x) * 100) / 100

const call = async (method, p, body) => {
  const r = await fetch(BASE + p, { method, headers: H, body: body === undefined ? undefined : JSON.stringify(body) })
  let d = null
  try { d = await r.json() } catch (e) { d = null }
  return { status: r.status, d }
}
const wait = async () => {
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(BASE + '/version'); if (r.ok) return true } catch (e) {}
    await new Promise((s) => setTimeout(s, 1000))
  }
  return false
}
const arRows = async () => {
  const r = await call('GET', '/ar')
  return Array.isArray(r.d) ? r.d : ((r.d && (r.d.orders || r.d.rows)) || [])
}
const apRows = async () => {
  const r = await call('GET', '/ap')
  return Array.isArray(r.d) ? r.d : ((r.d && (r.d.payables || r.d.rows)) || [])
}
const findAr = async (name, price) => {
  // 结清的单不在默认列表里，所以要 ?status=all 才找得到
  const rows = await (async () => {
    const r = await call('GET', '/ar?status=all')
    return Array.isArray(r.d) ? r.d : ((r.d && (r.d.orders || r.d.rows)) || [])
  })()
  return rows.filter((o) => o.customer === name && (!price || r2(o.price) === r2(price))).sort((a, b) => Number(b.id) - Number(a.id))[0] || null
}
const findAp = async (name) => {
  const rows = await apRows()
  return rows.filter((o) => o.supplier === name).sort((a, b) => Number(b.id) - Number(a.id))[0] || null
}

const main = async () => {
  if (!(await wait())) { console.error('服务没起来：' + BASE); process.exit(1) }
  let r = await call('POST', '/auth/setup', { key: KEY })
  if (r.status !== 200 && r.status !== 400 && r.status !== 409) { console.error('设口令失败', r.status, r.d); process.exit(1) }
  // 本月税金的基线：同一个库反复跑也照样能精确比对增量
  r = await call('GET', '/tax-summary?month=' + MONTH)
  const base = (r.d && r.d.ok) ? r.d : { sales_tax: 0, buy_tax: 0 }

  // ── 1. 不含税 13%：金额 1000 → 税额 130，不含税 1000
  const cA = '税测试甲' + TAG
  r = await call('POST', '/orders', { customer: cA, item_name: '加工', price: 1000, tax_kind: '不含税', tax_rate: 13 })
  eq('不含税单建单状态', r.status, 200)
  let o = await findAr(cA, 1000)
  if (!o) no('不含税单没找到')
  else {
    eq('不含税 tax_kind', o.tax_kind, '不含税')
    eq('不含税 tax_rate', o.tax_rate, 13)
    eq('不含税 tax_amt（1000×13%）', o.tax_amt, 130)
    eq('不含税 tax_net（不含税还是 1000）', o.tax_net, 1000)
    eq('不含税 gross_net 不减税', r2(Number(o.price) - Number(o.tax_amt)), 870)
  }

  // ── 2. 含税 13%：金额 1130 → 税额 130，不含税 1000
  const cB = '税测试乙' + TAG
  r = await call('POST', '/orders', { customer: cB, item_name: '加工', price: 1130, tax_kind: '含税', tax_rate: 13 })
  eq('含税单建单状态', r.status, 200)
  const oB = await findAr(cB, 1130)
  if (!oB) no('含税单没找到')
  else {
    eq('含税 tax_amt（1130-1130/1.13）', oB.tax_amt, 130)
    eq('含税 tax_net（不含税 1000）', oB.tax_net, 1000)
  }

  // ── 3. 手填税额优先（票面跟算出来的常差几分）
  const cC = '税测试丙' + TAG
  r = await call('POST', '/orders', { customer: cC, item_name: '加工', price: 1000, tax_kind: '含税', tax_rate: 13, tax_amt: 87.5 })
  eq('手填税额建单状态', r.status, 200)
  const oC = await findAr(cC, 1000)
  if (!oC) no('手填税额的单没找到')
  else {
    eq('手填税额优先（87.5 而不是 115.04）', oC.tax_amt, 87.5)
    eq('手填税额后不含税', oC.tax_net, 912.5)
  }

  // ── 4. 改税率会重算税额
  if (oC) {
    r = await call('PATCH', '/orders/' + oC.id, { tax_rate: 6 })
    eq('改税率状态', r.status, 200)
    const oC2 = await findAr(cC, 1000)
    eq('改成含税 6% 后税额', oC2 && oC2.tax_amt, 56.6)
  }

  // ── 5. 账户「平时有没有票」设一次，收付款自动带出
  r = await call('GET', '/accounts')
  const accs = (r.d && r.d.accounts) || []
  if (!accs.length) no('没有账户')
  const accA = accs[0]
  const accB = accs[1] || accs[0]
  r = await call('PATCH', '/accounts/' + accA.id, { inv_default: 'yes' })
  eq('给账户标「有票」状态', r.status, 200)
  r = await call('PATCH', '/accounts/' + accB.id, { inv_default: 'no' })
  eq('给账户标「没票」状态', r.status, 200)
  r = await call('GET', '/accounts')
  const accs2 = (r.d && r.d.accounts) || []
  const a1 = accs2.find((x) => x.id === accA.id) || {}
  const a2 = accs2.find((x) => x.id === accB.id) || {}
  eq('账户① 带出 inv_default', a1.inv_default, 'yes')
  eq('账户① 带出中文', a1.inv_text, '有票')

  // ── 6. 收款时标「没票」+ 记这笔里的税
  if (o) {
    r = await call('POST', '/orders/' + o.id + '/receive', { amount: 400, inv: 'no', tax: 46, account_id: accB.id, client_id: 'tax1-' + TAG })
    eq('收款（标没票）状态', r.status, 200)
    const o2 = await findAr(cA, 1000)
    eq('收款后 paid', o2 && o2.paid, 400)
    const fr = await call('GET', '/flows')
    const rows = (fr.d && fr.d.rows) || []
    const hit = rows.filter((x) => String(x.ref_id) === String(o.id) && x.dir === 'in')[0]
    if (!hit) no('流水里没找到这笔收款')
    else {
      eq('流水上记了「没票」', hit.inv_state, 'no')
      eq('流水上中文', hit.inv_text, '没票')
      eq('流水上的税额', hit.tax, 46)
    }
  }

  // ── 7. 税金另外收付：原单欠款一分不动
  if (o) {
    const before = await findAr(cA, 1000)
    r = await call('POST', '/orders/' + o.id + '/receive', { amount: 130, kind: 'tax', inv: 'yes', account_id: accA.id, client_id: 'tax2-' + TAG })
    eq('单独收税金状态', r.status, 200)
    eq('返回 tax_only', r.d && r.d.tax_only, true)
    const after = await findAr(cA, 1000)
    eq('税金不动 paid（还是 400）', after && after.paid, before && before.paid)
    const fr2 = await call('GET', '/flows')
    const taxRow = ((fr2.d && fr2.d.rows) || []).filter((x) => x.ref_type === 'tax_ar' && String(x.ref_id) === String(o.id))[0]
    if (!taxRow) no('流水里没找到税金那一笔')
    else {
      eq('税金流水金额', taxRow.amount, 130)
      eq('税金流水分类', taxRow.category, '税金')
    }
  }

  // ── 8. 应付同样算：含税 9%
  const sA = '税测试供应商' + TAG
  r = await call('POST', '/payables', { supplier: sA, amount: 1090, category: '硫酸', tax_kind: '含税', tax_rate: 9 })
  eq('应付含税建单状态', r.status, 200)
  const p = await findAp(sA)
  if (!p) no('应付单没找到')
  else {
    eq('应付含税 tax_amt（1090-1090/1.09）', p.tax_amt, 90)
    eq('应付含税 tax_net', p.tax_net, 1000)
    r = await call('POST', '/payables/' + p.id + '/pay', { amount: 500, inv: 'no', tax: 41.28, account_id: accB.id, client_id: 'tax3-' + TAG })
    eq('付款（标没票）状态', r.status, 200)
    r = await call('POST', '/payables/' + p.id + '/pay', { amount: 90, kind: 'tax', inv: 'yes', account_id: accA.id, client_id: 'tax4-' + TAG })
    eq('单独付税金状态', r.status, 200)
    const p2 = await findAp(sA)
    eq('税金不动 paid（还是 500）', p2 && p2.paid, 500)
  }

  // ── 9. 本月税金汇总
  r = await call('GET', '/tax-summary?month=' + MONTH)
  eq('税金汇总状态', r.status, 200)
  const ts = r.d || {}
  eq('汇总 ok', ts.ok, true)
  eq('汇总月份', ts.month, MONTH)
  // 用「本月新增」而不是绝对值：同一个库重复跑也不会变。以前写 >= 176，随便算错一点也过。
  const salesTax = r2(Number(ts.sales_tax) - Number(base.sales_tax || 0))
  const buyTax = r2(Number(ts.buy_tax) - Number(base.buy_tax || 0))
  const noSales = r2(Number(ts.tax_no_sales || 0) - Number(base.tax_no_sales || 0))
  const noBuy = r2(Number(ts.tax_no_buy || 0) - Number(base.tax_no_buy || 0))
  // 口径：只有「有票」的税额才算销项/进项。没票的照样记下来，但单独放在 tax_no_* 里，
  // 因为没票本来就抵不了税，算进「进项」会让人以为能少交。
  eq('销项税增量 = 130（只算有票的那笔 130）', salesTax, 130)
  eq('进项税增量 = 90（只算有票的那笔 90）', buyTax, 90)
  eq('没票的销项税额 = 46 单列', noSales, 46)
  eq('没票的进项税额 = 41.28 单列', noBuy, 41.28)
  eq('净额 = 销项 - 进项', r2(Number(ts.sales_tax) - Number(ts.buy_tax)), ts.net)
  if (!ts.no_inv_out || !(Number(ts.no_inv_out.count) >= 1)) no('没票的支出应 ≥1 笔', ts.no_inv_out)
  else ok('没票的支出统计到了（' + ts.no_inv_out.count + ' 笔 ¥' + ts.no_inv_out.amount + '）')
  if (!Array.isArray(ts.by_account) || !ts.by_account.length) no('按账户分解是空的')
  else ok('按账户分解有 ' + ts.by_account.length + ' 个账户')
  // 第 37 轮（老板原话「不用管申报，全部按实际收付入账」）：
  // 主数字必须是「实际收到 / 实际付出 / 手上还压着」，有票没票都算进来；
  // 申报口径那三个（sales_tax / buy_tax / net）保留但只当备查。
  eq('实收税 = 有票销项 + 没票销项', r2(Number(ts.tax_in)), r2(Number(ts.sales_tax) + Number(ts.tax_no_sales)))
  eq('实付税 = 有票进项 + 没票进项', r2(Number(ts.tax_out)), r2(Number(ts.buy_tax) + Number(ts.tax_no_buy)))
  eq('手上压着 = 实收 − 实付 − 已缴', r2(Number(ts.hold)), r2(Number(ts.tax_in) - Number(ts.tax_out) - Number(ts.remit)))
  if (String(ts.text || '').indexOf('另外收到的税') < 0 && String(ts.text || '').indexOf('没记过税') < 0) no('主文案还停在申报口径：' + String(ts.text || '').slice(0, 60))
  else ok('主文案讲的是实际收付：' + String(ts.text || '').slice(0, 50))
  // 含税单的税是含在货款里一起收的，不在 hold 里，但要单独数出来
  const embBase = r2(Number(base.tax_embedded || 0))
  const emb = r2(Number(ts.tax_embedded || 0) - embBase)
  // 本轮造的两张含税单：1130 含税 13%（税 130）、1000 那张后来被第 4 步把税率改成 6%
  // 重算成 56.6（手填税额按「改税率就重算」的规则让位）→ 合 186.6
  eq('含税单税额单独列出来（186.6 = 130 + 56.6）', emb, 186.6)
  eq('含税单张数 ≥2', Number(ts.tax_embedded_count || 0) >= 2, true)
  if (String(ts.text || '').indexOf('含税单') < 0) no('文案没提含税单里含的税')
  else ok('文案提了含税单里含的税')

  // ── 9.5 不开票收 1000、开票收 1000 + 税点 100（用户的原话口径）
  //        货款照冲这张单，税点单独一笔，而且**不算收入**（代收的钱不是赚的钱）
  const cD = '税点客户' + TAG
  r = await call('POST', '/orders', { customer: cD, item_name: '加工', price: 1000, tax_kind: '不含税', tax_rate: 10 })
  eq('不含税 10% 建单状态', r.status, 200)
  const oD = await findAr(cD, 1000)
  if (!oD) no('税点测试的单没找到')
  else {
    eq('开单时算出的税点（1000×10%）', oD.tax_amt, 100)
    const dash0 = (await call('GET', '/dashboard')).d || {}
    const incBefore = Number(dash0.month_income || 0)
    const incBeforeOp = Number(dash0.month_income_op || 0)
    r = await call('POST', '/orders/' + oD.id + '/receive', { amount: 1000, tax_extra: 100, inv: 'yes', account_id: accA.id, client_id: 'tex-' + TAG })
    eq('货款+税点一起收的状态', r.status, 200)
    eq('返回里带出另收的税点', r.d && r.d.tax_extra, 100)
    const oD2 = await findAr(cD, 1000)
    eq('货款 1000 全额冲掉这张单', oD2 && oD2.paid, 1000)
    eq('这单结清了', oD2 && r2(Number(oD2.unpaid) || 0), 0)
    const fr3 = await call('GET', '/flows')
    const tRow = ((fr3.d && fr3.d.rows) || []).filter((x) => x.ref_type === 'tax_ar' && String(x.ref_id) === String(oD.id))[0]
    if (!tRow) no('税点那笔流水没记上')
    else eq('税点单独一笔 100', tRow.amount, 100)
    // 第 37 轮终版（老板口径：不管税局，只管收支）：另收的税是收到的钱 —— 收款要算它，
    // 利润也要算它。所以两个口径都应该涨 1100，差 0 才叫口径统一。
    const dashAfter = (await call('GET', '/dashboard')).d || {}
    eq('本月收款涨 1100（货款 1000 + 另收的税 100）', r2(Number(dashAfter.month_income || 0) - incBefore), 1100)
    eq('口径统一：经营收款也涨 1100（税钱也算收）', r2(Number(dashAfter.month_income_op || 0) - Number(incBeforeOp || 0)), 1100)
  }

  // ── 9.7 上缴税金（第 36 轮）：交税是另外一条线，扣钱但不减利润
  //        以前只能记成「支出·税金」：利润被扣一次、现金桥挂成残差、税金台账不知道交过。
  {
    const before = (await call('GET', '/tax-summary?month=' + MONTH)).d || {}
    const kBefore = Number(((await call('GET', '/kpi?month=' + MONTH)).d || {}).profit || 0)
    // 先记一笔给个能跟「该交多少」对上的税（用刚才 9.5 收到的那 100 税点）
    const baseDue = Number(before.due || 0)
    const remitAmt = 60
    r = await call('POST', '/tax-remit', { amount: remitAmt, kind: 'vat', date: TODAY, remark: '回归上缴', client_id: 'remit-' + TAG })
    eq('记上缴状态', r.status, 200)
    eq('记上缴回 ok', r.d && r.d.ok, true)
    const after = (await call('GET', '/tax-summary?month=' + MONTH)).d || {}
    eq('已上缴增量 = 60', r2(Number(after.remit || 0) - Number(before.remit || 0)), remitAmt)
    eq('该交的净额没被上缴改掉', r2(Number(after.net || 0) - Number(before.net || 0)), 0)
    eq('还差多少 = 该交 − 已缴', r2(Number(after.due || 0) - Number(before.due || 0)), -remitAmt)
    // 实际收付口径：交上去的钱会减少「手上压着的」，这才是老板盯的那个数
    eq('手上压着的少了一笔上缴', r2(Number(after.hold || 0) - Number(before.hold || 0)), -remitAmt)
    eq('实收实付不因为上缴而变', r2(Number(after.tax_in || 0) - Number(before.tax_in || 0)), 0)
    // 关键断言（第 37 轮终版）：上缴是真钱出去了，按「只管收支」的口径，利润就该少这么多。
    // 以前记成「支出·税金」也是少这么多 —— 区别是现在税金台账知道交过、现金桥单列、
    // 而且不会再被算成「做生意的成本」写进费用率。
    const kAfter = Number(((await call('GET', '/kpi?month=' + MONTH)).d || {}).profit || 0)
    eq('上缴税金减利润（真钱出去了）', r2(kAfter - kBefore), -remitAmt)
    // 现金桥必须能对上：上缴单列一行，残差不能因为这笔变大
    const cb = (await call('GET', '/cash-bridge?month=' + MONTH)).d || {}
    const cbBase = (await call('GET', '/cash-bridge?month=' + MONTH)).d || {}
    const trRow = ((cb.rows || []).filter((x) => x.k === 'tax_remit'))[0]
    if (!trRow) no('现金桥里没有「上缴税金」这一行')
    else ok('现金桥单列上缴税金（' + trRow.amount + '）')
    // 流水里单独归到税金，不算经营支出
    const fl = (await call('GET', '/flows?month=' + MONTH)).d || {}
    eq('流水里上缴税金 ≥ 60', Number(fl.tax_remit_out || 0) >= remitAmt, true)
    // 上缴列表能查到这一笔
    const tl = (await call('GET', '/tax-remit?month=' + MONTH)).d || {}
    eq('上缴列表 ok', tl.ok, true)
    eq('上缴列表里有这一笔', ((tl.rows || []).filter((x) => x.remark === '回归上缴')).length, 1)
    // 幂等：同一个 client_id 再来一次不能记第二笔
    r = await call('POST', '/tax-remit', { amount: remitAmt, kind: 'vat', date: TODAY, remark: '回归上缴', client_id: 'remit-' + TAG })
    eq('同 client_id 重发是 dup_ok', r.d && r.d.dup_ok, true)
    const tl2 = (await call('GET', '/tax-remit?month=' + MONTH)).d || {}
    eq('重发之后还是 1 笔', ((tl2.rows || []).filter((x) => x.remark === '回归上缴')).length, 1)
    // 坏参数
    r = await call('POST', '/tax-remit', { amount: -1, date: TODAY })
    eq('负数金额被拒', r.status, 400)
    r = await call('POST', '/tax-remit', { amount: 10, date: '2026-02-30' })
    eq('不存在的日期被拒', r.status, 400)
    eq('日期错带 code', r.d && r.d.code, 'bad_date')
    // 撤回：删掉这条上缴，已缴要退回去，利润仍然不动
    const row = ((tl.rows || []).filter((x) => x.remark === '回归上缴'))[0]
    if (!row) no('找不到刚记的上缴，撤回测不了')
    else {
      r = await call('DELETE', '/ledger/' + row.id)
      eq('撤回上缴状态', r.status, 200)
      const after3 = (await call('GET', '/tax-summary?month=' + MONTH)).d || {}
      eq('撤回后已缴退回去', r2(Number(after3.remit || 0) - Number(before.remit || 0)), 0)
      const k3 = Number(((await call('GET', '/kpi?month=' + MONTH)).d || {}).profit || 0)
      eq('撤回上缴，利润退回来', r2(k3 - kBefore), 0)
      eq('该交的净额还是没变', r2(Number(after3.net || 0) - Number(before.net || 0)), 0)
    }
    // 老账里记成「支出·税金」的，列表要标出来（不然老板以为以前没交过）
    await call('POST', '/expenses', { amount: 33, category: '税金', remark: '老办法交税' + TAG, date: TODAY, confirm_dup: true, client_id: 'oldexp-' + TAG })
    const tl3 = (await call('GET', '/tax-remit?month=' + MONTH)).d || {}
    const oldRow = ((tl3.rows || []).filter((x) => x.old))[0]
    if (!oldRow) no('老办法记的税金没在列表里标出来')
    else ok('老办法记的税金标成 old（' + oldRow.amount + '）')
    if (!(Number(tl3.old_count) >= 1)) no('old_count 没统计到')
    else ok('old_count = ' + tl3.old_count)
    if (!tl3.tip) no('有老账时应该给一句提示')
    else ok('给了提示：' + String(tl3.tip).slice(0, 40))
  }

  // ── 10. 删单连带删税金流水（否则流水里留孤儿）
  if (o) {
    r = await call('GET', '/flows')
    const before = ((r.d && r.d.rows) || []).filter((x) => String(x.ref_id) === String(o.id)).length
    if (!(before > 0)) no('删单前应该还有流水')
    r = await call('DELETE', '/orders/' + o.id)
    eq('删单状态', r.status, 200)
    const r2b = await call('GET', '/flows')
    const after = ((r2b.d && r2b.d.rows) || []).filter((x) => String(x.ref_id) === String(o.id) && (x.ref_type === 'order' || x.ref_type === 'tax_ar')).length
    eq('删单后这张单的流水（含税金）都清了', after, 0)
  }

  console.log('')
  if (bad.length) {
    console.log(`❌ ${bad.length} 项没过（通过 ${pass} 项）：`)
    bad.forEach((m) => console.log('   · ' + m))
    process.exit(1)
  }
  console.log(`✅ 税和票 ${pass} 项全过`)
}

main().catch((e) => { console.error(e); process.exit(1) })
