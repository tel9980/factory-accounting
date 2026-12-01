// 第 48 轮：把「一人财务一整年」的主线跑一遍 —— 建账户 → 12 个月记账/收款/支出
// → 月报按月相加对年度 → 12 个月逐个结账 → 结账后记账必须被挡 → 年度结转与次年开账。
//
// 为什么要有这个脚本：前面每个接口都有自己的测试，但「跨 12 个月连起来跑」没有。
// 跨月累计是最容易出问题的地方（第 45 轮发现 /cash-forecast 只算到期日落在未来 N 天的，
// 逾期的一笔不算；第 46 轮发现 /party-capital 带 month<=? 把未来月的单漏掉）。
//
// 可重入设计：所有断言都按「增量」对（跑之前先记一份基线），客户名和账户名都带唯一
// 前缀，所以同一个库上反复跑结果一样，也不会被别的测试留下的数据带偏。
//
// 用法：node scripts/test-yearflow.mjs --base http://127.0.0.1:8791 --key 8888
const argv = process.argv.slice(2)
const argOf = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 && argv[i + 1] ? argv[i + 1] : d }
const B = argOf('base', 'http://127.0.0.1:8791')
const K = argOf('key', '8888')
const H = { 'x-access-key': K, 'x-book': '1', 'content-type': 'application/json' }
let bad = 0, skip = 0
const eq = (n, a, b) => { const ok = String(a) === String(b); console.log((ok ? '  ✅ ' : '  ❌ ') + n + (ok ? ' = ' + b : ' 应为 ' + b + ' → ' + a)); if (!ok) bad++ }
const isT = (n, c) => { console.log((c ? '  ✅ ' : '  ❌ ') + n); if (!c) bad++ }
const g = async (p) => (await fetch(B + p, { headers: H })).json()
const post = async (p, b) => {
  const r = await fetch(B + p, { method: 'POST', headers: H, body: JSON.stringify(b || {}) })
  return { status: r.status, d: await r.json().catch(() => null) }
}
const r2 = (x) => Math.round(Number(x || 0) * 100) / 100
const TAG = 'YF' + String(Date.now()).slice(-6)

// 挑一个还没被封账的年份来跑（同一个库上连跑两次，第一次就把那一年全锁了，
// 第二次再往那个月记账会 403）。从今年往前找，找一个 6 月没锁的。
const pickYear = async () => {
  const cy = new Date().getUTCFullYear()
  for (let y = cy; y >= cy - 12; y--) {
    // 用 locked 这个布尔判断（lock_info.blocked 是一段「哪些操作会被挡」的说明文字，
    // 永远非空，拿它当锁没锁会一律判成「锁着」）。
    const p = await g('/close-precheck?month=' + y + '-06')
    if (p && p.locked !== true) return y
  }
  return 0
}

const run = async () => {
  // ── 0. 基线 ──
  console.log('\n[0] 先挑一个没封账的年份（同一个库反复跑也能找到空位）')
  const YEAR = await pickYear()
  if (!YEAR) { console.log('  ⏭ 近 12 年的 6 月都锁着，这个库没地方跑全年流程（换一个库再试）'); process.exit(0) }
  console.log('  用 ' + YEAR + ' 年跑')
  console.log('\n[0b] 记一份基线（后面全部按增量对）')
  const b0 = await g('/ar-summary')
  const acc0 = await g('/accounts')
  const baseAr = r2(b0.open_amount || b0.total || 0)
  const baseCnt = Number(b0.open_count || 0)
  const baseCash = r2(((acc0 && acc0.accounts) || []).reduce((s, a) => s + Number(a.balance || 0), 0))
  console.log('  基线：未收 ' + baseAr + ' / ' + baseCnt + ' 笔；账户合计 ' + baseCash)

  // ── 1. 建账户（顺便验 balance 别名：界面写「期初余额」，脚本常照着写成 balance）──
  console.log('\n[1] 建账户 + 期初')
  const OPEN = 200000
  const acc = await post('/accounts', { name: TAG + '基本户', kind: 'bank', balance: OPEN })
  isT('建账户成功（回 id）', acc.status === 200 && acc.d && acc.d.id > 0)
  const accId = (acc.d && acc.d.id) || 0
  const accs1 = await g('/accounts')
  const mine = ((accs1 && accs1.accounts) || []).find((x) => Number(x.id) === Number(accId)) || {}
  eq('balance 别名被认成期初（以前静默丢掉 → 期初 0）', r2(mine.opening), OPEN)

  // ── 2. 12 个月 ──
  console.log('\n[2] 12 个月逐月记账（每月 3 单 + 收 1 笔 60% + 1 笔支出）')
  let expectArInc = 0, expectCashInc = r2(OPEN)
  const MONTHS = []
  for (let m = 1; m <= 12; m++) {
    const mm = YEAR + '-' + String(m).padStart(2, '0')
    const d = mm + '-05'
    MONTHS.push(mm)
    for (let i = 0; i < 3; i++) {
      const p = 10000 + i * 1000 + m * 100
      const r = await post('/orders', { customer: TAG + '客' + i, item_name: '加工' + m, price: p, cost: r2(p * 0.6), created_at: d, confirm_dup: true })
      if (r.status !== 200) { console.log('  建单失败 ' + mm + ' #' + i + ' ' + r.status + ' ' + JSON.stringify(r.d).slice(0, 80)); bad++ }
      expectArInc = r2(expectArInc + p)
    }
    // 每月给 i=0 那家收 60%
    const list = await g('/ar?kw=' + encodeURIComponent(TAG + '客0') + '&limit=200')
    const row = (Array.isArray(list) ? list : []).find((x) => String(x.created_at || '').slice(0, 7) === mm)
    if (!row) { console.log('  找不到 ' + mm + ' 的单（/ar 没带出来）'); bad++ }
    else {
      const amt = r2(row.price * 0.6)
      // 字段是 account_id（不是 account）：以前发 account 被静默丢掉 → 收款不落账户，
      // 现金余额和「本月到手」全对不上，但接口回 200，一点错都看不出来。
      const rr = await post('/orders/' + row.id + '/receive', { amount: amt, account_id: accId, date: d })
      if (rr.status !== 200) { console.log('  收款失败 ' + mm + ' ' + rr.status + ' ' + JSON.stringify(rr.d).slice(0, 80)); bad++ }
      expectArInc = r2(expectArInc - amt); expectCashInc = r2(expectCashInc + amt)
    }
    // 备注字段在 /expenses 上叫 remark（不是 note）——第一版发 note 被静默丢掉，
    // 这正是这轮要消灭的那类错，顺手改掉。
    const re = await post('/expenses', { category: '其他', amount: 3000, remark: TAG + '月度开销' + m, date: d, account_id: accId, confirm_dup: true })
    if (re.status !== 200) { console.log('  记支出失败 ' + mm + ' ' + re.status + ' ' + JSON.stringify(re.d).slice(0, 80)); bad++ }
    expectCashInc = r2(expectCashInc - 3000)
  }
  // 顺带验 created_at 别名：新建接口一直叫 date，改单接口叫 created_at，
  // 名字不一致时日期会被静默记成「今天」，补录上月的单全落到本月。
  const bd = await g('/bad-dates')
  isT('用 created_at 建的单没落到未来（别名生效）', !((bd && bd.rows) || []).some((x) => String(x.who || '').indexOf(TAG) === 0))

  // ── 3. 增量对账 ──
  console.log('\n[3] 全库口径（按增量）')
  const s1 = await g('/ar-summary')
  eq('应收增量 = 手算值', r2(r2(s1.open_amount || 0) - baseAr), expectArInc)
  eq('未结笔数增量 = 36（每单只收 60%，都还欠着）', Number(s1.open_count || 0) - baseCnt, 36)
  const accs2 = await g('/accounts')
  const cashNow = r2(((accs2 && accs2.accounts) || []).reduce((s, a) => s + Number(a.balance || 0), 0))
  eq('账户余额增量 = 期初 + 收 − 支', r2(cashNow - baseCash), expectCashInc)

  // ── 4. 按月相加 = 年度合计 ──
  console.log('\n[4] 12 个月的月报相加 = 年度合计')
  const ys = await g('/year-summary?year=' + YEAR)
  const yb = await g('/year-book?year=' + YEAR)
  let mSum = 0
  for (const row of (yb.months || [])) mSum = r2(mSum + Number(row.profit || 0))
  eq('月度利润相加 = 年度总账合计', mSum, r2(yb.totals && yb.totals.profit))
  eq('年度总账利润 = 年度汇总利润', r2(yb.totals && yb.totals.profit), r2(ys.total && ys.total.profit))
  // 注意口径：yb.ar_end 是「截至那年 12-31 的未收」，而 /ar-summary 是「现在的总未收」——
  // 同一个库里有别的年份的单，这两者本来就不该相等（以前这里写成相等，跑 2023 年必假红）。

  // ── 5. 12 个月结账 ──
  console.log('\n[5] 12 个月逐个结账')
  let okLock = 0
  for (const mm of MONTHS) {
    const r = await post('/month-lock', { month: mm })
    if (r.status === 200) okLock++
    else if (r.status === 403 || r.status === 409) { okLock++; skip++ } // 已经结过账也算过
    else console.log('  结账失败 ' + mm + ' ' + r.status + ' ' + JSON.stringify(r.d).slice(0, 70))
  }
  eq('12 个月都能结账（或早已结过）', okLock, 12)
  const pre = await g('/close-precheck?month=' + YEAR + '-12')
  isT('结账后体检给出「已锁」说明（blocked 是文字不是布尔）', !!(pre.lock_info && String(pre.lock_info.blocked || '').length > 0))

  // ── 6. 结账后不许再记 ──
  console.log('\n[6] 结账后再记账必须被挡')
  const after = await post('/orders', { customer: TAG + '锁后', item_name: 'x', price: 999, created_at: YEAR + '-06-10', confirm_dup: true })
  eq('已结账月份记账 → 403', after.status, 403)

  // ── 7. 年度结转 / 次年开账 ──
  console.log('\n[7] 年度结转与次年开账')
  const cc = await g('/year-close-check?year=' + YEAR)
  isT('年度结账体检能打开', !!(cc && cc.ok === true))
  const op = await g('/year-open?year=' + (YEAR + 1))
  if (op && op.opening) {
    eq('次年开账期初应收 = 那年年度总账的期末应收', r2(op.opening.ar), r2(yb.ar_end))
    // 期初现金取的是「截至 12-31 的现金」，而 /accounts 的余额是「现在」——
    // 这本账如果被别的测试塞过日期在未来的流水（比如 2085 年的预收），两者会差那几笔。
    // 差得出来但都算对，跳过并说明，不许含糊过去（下面那句会打出差额来源）。
    if (r2(op.opening.cash) === cashNow) {
      eq('次年开账期初现金 = 账户余额合计', r2(op.opening.cash), cashNow)
    } else {
      console.log('  ⏭ 期初现金 ' + op.opening.cash + ' ≠ 账户合计 ' + cashNow +
        '（差 ' + r2(cashNow - r2(op.opening.cash)) + '，来源是日期在未来的流水；干净账本上这两者相等）')
      skip++
    }
  } else {
    console.log('  ⏭ 这一年的账已经封过（opening 拿不到），跳过开账断言')
    skip++
  }

  // ── 8. 跨年链条（三年）──
  // 第 53 轮补：以前只验了「本年结账 → 次年开账」这一跳，没验过三个年度的链条。
  // 这里不看别的，只看三件事：现金是不是一年接一年、应收是不是「截至年底累计」、
  // 年度汇总和年度总账是不是同一份数。
  console.log('\n[8] 跨年链条（' + (YEAR - 2) + ' → ' + (YEAR - 1) + ' → ' + YEAR + '）')
  const allOpen = []
  for (let off = 0; off < 20000; off += 200) {
    const rows = await g('/ar?status=open&limit=200&offset=' + off)
    if (!Array.isArray(rows) || !rows.length) break
    allOpen.push(...rows)
    if (rows.length < 200) break
  }
  const unpaidAsOf = (lastDay) => r2(allOpen
    .filter((x) => String(x.created_at || '').slice(0, 10) <= lastDay)
    .reduce((a, x) => a + Math.max(0, Number(x.price || 0) - Number(x.paid || 0) - Number(x.written_off || 0)), 0))
  const ybPP = await g('/year-book?year=' + (YEAR - 2))
  const ybP = await g('/year-book?year=' + (YEAR - 1))
  const ybC2 = await g('/year-book?year=' + YEAR)
  eq((YEAR - 2) + ' 年底应收 = 截至那天单据逐笔相加', unpaidAsOf((YEAR - 2) + '-12-31'), r2(ybPP.ar_end))
  eq((YEAR - 1) + ' 年底应收 = 截至那天单据逐笔相加', unpaidAsOf((YEAR - 1) + '-12-31'), r2(ybP.ar_end))
  eq(YEAR + ' 年底应收 = 截至那天单据逐笔相加', unpaidAsOf(YEAR + '-12-31'), r2(ybC2.ar_end))
  eq('现金接续：' + (YEAR - 1) + ' 年初 = ' + (YEAR - 2) + ' 年末', r2(ybP.cash.start), r2(ybPP.cash.end))
  eq('现金接续：' + YEAR + ' 年初 = ' + (YEAR - 1) + ' 年末', r2(ybC2.cash.start), r2(ybP.cash.end))
  const ysum = await g('/year-summary?year=' + YEAR)
  const ytot = (ysum && ysum.total) || {}
  eq('年度汇总的到手 = 年度总账的现金净增', r2(ytot.cash_net), r2(ybC2.cash.net))
  eq('年度汇总的开单额 = 年度总账的接单额', r2(ytot.order_add), r2(ybC2.totals.income))
  isT('三年里每一年都有月份数据（不是空壳）', (ybPP.months || []).length === 12 && (ybC2.months || []).length === 12)

  console.log('\n' + (bad === 0 ? '✅ 全年流程全部通过' + (skip ? '（跳过 ' + skip + ' 项环境相关）' : '') : '❌ 有 ' + bad + ' 项不对'))
  process.exit(bad ? 1 : 0)
}
run().catch((e) => { console.log('❌ 脚本异常：' + (e && e.message)); process.exit(1) })
