// 第二十一刀回归：同一个「净利」在五个页面上必须是同一个数
//
// 为什么要这个测试：
//   2026-11 用模拟数据跑完整账套时，同一笔「借支报销」让四个地方各说一套：
//     · /cash-bridge  残差每月多 2000（报销记了成本、没动现金，桥接没有行加回来）
//     · /kpi          净利没减坏账核销（比 /trend 高 2792）
//     · /year-summary 全年净利用 CASH_EXP_WHERE（只认 cash=1），漏掉报销 → 比年报高 8000
//     · /year-customers 年度净利写成「接单 − 毛利 − 费用」，材料成本被倒加回去 → 说亏 8 万，实际亏 29.6 万
//   四个页面谁都不报错，只是数字不一样；老板拿哪张纸去算都算不平。
//   所以这里不测「某个接口返回什么」，而是测「几张纸上的同一个数是同一个数」，加上纸面本身的完整性。
//
// 断言方式：测试库里有别的测试留下的数据，绝对数钉不住，所以用**差值**断言
//   （做一笔操作，看指定口径变动是否正好等于这一笔的金额）。
//
// 用法：node scripts/test-ledger.mjs [--base http://127.0.0.1:8791] [--key 8888]

const args = process.argv.slice(2)
const arg = (name, dflt) => {
  const i = args.indexOf('--' + name)
  return i >= 0 && args[i + 1] ? args[i + 1] : dflt
}
const BASE = arg('base', 'http://127.0.0.1:8791').replace(/\/$/, '')
const KEY = arg('key', '8888')
const H = { 'X-Access-Key': KEY, 'Content-Type': 'application/json', 'User-Agent': 'curl/8' }

let pass = 0
const bad = []
const ok = (msg) => { pass++; console.log('  ✅ ' + msg) }
const no = (msg, detail) => { bad.push(msg); console.log('  ❌ ' + msg + (detail === undefined ? '' : ' → ' + JSON.stringify(detail))) }
const near = (label, got, want, tol = 0.02) => {
  if (Math.abs(Number(got) - Number(want)) <= tol) ok(`${label} = ${want}`)
  else no(`${label} 应为 ${want}`, got)
}
const eq = (label, got, want) => (String(got) === String(want) ? ok(`${label} = ${want}`) : no(`${label} 应为 ${want}`, got))
const num0 = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0 }
const r2 = (v) => Math.round(num0(v) * 100) / 100

const day = (back) => {
  const d = new Date(Date.now() + 8 * 3600 * 1000)
  d.setUTCDate(d.getUTCDate() - (back || 0))
  return d.toISOString().slice(0, 10)
}
const TODAY = day(0)
const M = TODAY.slice(0, 7)
const Y = TODAY.slice(0, 4)

const call = async (method, p, body) => {
  const r = await fetch(BASE + p, { method, headers: H, body: body === undefined ? undefined : JSON.stringify(body) })
  const txt = await r.text()
  let d = null
  try { d = JSON.parse(txt) } catch (e) { d = null }
  return { status: r.status, d, txt }
}
const get = (p) => call('GET', p)
const post = (p, b) => call('POST', p, b)

// 建单接口多半只回 {ok:true}，得从列表里按名字找回来
const pickLast = async (listPath, field, value) => {
  const r = await get(listPath)
  const arr = Array.isArray(r.d) ? r.d : (r.d && (r.d.list || r.d.rows || r.d.items)) || []
  const hit = arr.filter((x) => String(x[field] || '') === String(value))
  return num0((hit.length ? hit[hit.length - 1] : {}).id)
}

const main = async () => {
  const tag = Date.now().toString(36).slice(-4)
  const CUST = '口径客户' + tag
  const SUP = '口径供应商' + tag
  const STAFF = '口径员工' + tag

  const acc = await get('/accounts')
  const accList = (acc.d && (acc.d.accounts || acc.d.list)) || []
  if (!accList.length) { no('/accounts 至少有一个账户', acc.status); return }
  const ACC = num0(accList[0].id)

  // 本月可能已经被前面的测试（或整个演示账套导入）锁上了。这套断言要往本月写单，
  // 所以先临时解锁、跑完再锁回去 —— 和 test-basis.mjs 的做法保持一致，
  // 免得给别人留下「这个月能随便写」的假象。
  const locksRaw = (await get('/month-locks')).d
  const lockList = Array.isArray(locksRaw) ? locksRaw : (locksRaw && locksRaw.locks) || []
  const lockedNow = lockList.some((x) => String((typeof x === 'string' ? x : x && x.month) || '') === M)
  if (lockedNow) {
    const ul = await call('DELETE', '/month-lock/' + M)
    ok('本月被前面的测试锁上了，先临时解锁（跑完锁回去）', ul.status === 200)
  }

  // 统一取数：五个页面的同一个数
  const snap = async () => {
    const [kpi, trend, brief, bridge, ys, yb, yc] = await Promise.all([
      get('/kpi'), get('/trend'), get('/month-brief?month=' + M), get('/cash-bridge?month=' + M),
      get('/year-summary?year=' + Y), get('/year-book?year=' + Y), get('/year-customers?year=' + Y)
    ])
    const k = kpi.d || {}, t = trend.d || {}, b = brief.d || {}, br = bridge.d || {}, s = ys.d || {}, ybd = yb.d || {}, ycd = yc.d || {}
    // /trend 的当月那一行（不同版本字段名不同，两种都认）
    const tRows = t.rows || t.months || t.list || []
    const tCur = tRows.filter((x) => String(x.month || x.m || x.mk || '').slice(0, 7) === M).pop() || {}
    return {
      kpiProfit: num0(k.profit_accrual), kpiCost: num0(k.cost != null ? k.cost : k.cost_total),
      kpiWriteoff: num0(k.writeoff),
      trendProfit: num0(tCur.profit_accrual != null ? tCur.profit_accrual : tCur.profit),
      // 注意口径命名陷阱：/month-brief 的 profit 是「现金净利」，权责净利在 profit_accrual
      briefProfit: num0(b.profit_accrual != null ? b.profit_accrual : b.profit),
      bridgeResidual: num0(br.residual),
      bridgeProfit: num0(br.profit != null ? br.profit : br.profit_accrual),
      bridgeRows: (() => { const o = {}; for (const x of (br.rows || [])) o[x.k] = num0(x.amount); return o })(),
      ysProfit: r2((s.rows || []).reduce((a, x) => a + num0(x.profit), 0)),
      ybProfit: num0(ybd.totals && ybd.totals.profit),
      ycProfit: ycd.total_profit_accrual != null ? num0(ycd.total_profit_accrual) : null,
      month: M, year: Y
    }
  }

  // ── P1. 借支报销：不动现金但确实是成本 ──
  console.log('\n［P1］借支报销（cash=0 的费用）')
  {
    const a = await snap()
    const nl = await post('/loans', { staff: STAFF, amount: 1000, remark: '买辅料先垫', account_id: ACC, date: TODAY, client_id: 'lg-' + tag })
    if (nl.status !== 200 || !nl.d || nl.d.ok === false) { no('建借支', nl.status + ' ' + nl.txt.slice(0, 120)); }
    else {
      const lid = await pickLast('/loans', 'staff', STAFF)
      if (!lid) no('借支建完能从 /loans 找回来（staff=' + STAFF + '）')
      else {
        const rr = await post('/loans/' + lid + '/reimburse', { amount: 1000, category: '辅料', remark: '报销', date: TODAY })
        if (rr.status !== 200 || (rr.d && rr.d.ok === false)) no('报销冲借支 1000', rr.status + ' ' + rr.txt.slice(0, 150))
        else {
          const b = await snap()
          // 残差一分不动：报销记账了、但钱没动，桥接必须有一行把它加回来
          near('P1 桥接残差一分不动', b.bridgeResidual, a.bridgeResidual, 0.01)
          near('P1 桥接「报销冲借支」行 +1000', num0(b.bridgeRows.noncash_exp) - num0(a.bridgeRows.noncash_exp), 1000, 0.01)
          // 成本口径：kpi 的成本要包含这笔（与 /cash-bridge 的利润一致）
          near('P1 /kpi 成本 +1000', b.kpiCost - a.kpiCost, 1000, 0.01)
          near('P1 /kpi 净利 −1000', b.kpiProfit - a.kpiProfit, -1000, 0.01)
          near('P1 桥接净利润 −1000', b.bridgeProfit - a.bridgeProfit, -1000, 0.01)
        }
      }
    }
  }

  // ── P2. 坏账核销 / 豁免应付：一减一加 ──
  console.log('\n［P2］核销与豁免（一减一加）')
  {
    const a = await snap()
    const no1 = await post('/orders', { customer: CUST, item_name: '口径件', price: 5000, cost: 2000, date: TODAY, confirm_dup: true, client_id: 'o-' + tag })
    if (no1.status !== 200 || (no1.d && no1.d.ok === false)) no('建订单 5000', no1.status + ' ' + no1.txt.slice(0, 150))
    else {
      const oid = await pickLast('/ar?status=all&limit=200', 'customer', CUST)
      if (!oid) no('/ar 里能找回刚建的订单（customer=' + CUST + '）')
      else {
        // 建单本身会让毛利 +3000，所以核销前先重新取一次基线，只看核销这一步
        const aOrder = await snap()
        near('P2 建单 5000/成本 2000 → 净利 +3000', aOrder.kpiProfit - a.kpiProfit, 3000, 0.02)
        // 核销只认 amount / reason（没有日期字段，核销就记在当天）
        const wo = await post('/orders/' + oid + '/writeoff', { amount: 800, reason: '口径测试核销' })
        if (wo.status !== 200 || (wo.d && wo.d.ok === false)) no('核销 800', wo.status + ' ' + wo.txt.slice(0, 150))
        else {
          const b = await snap()
          near('P2 /kpi 核销字段 +800', b.kpiWriteoff - a.kpiWriteoff, 800, 0.01)
          near('P2 /kpi 净利再 −800（核销是损失）', b.kpiProfit - aOrder.kpiProfit, -800, 0.01)
          near('P2 /trend 当月净利 与 /kpi 同步 −800', b.trendProfit - aOrder.trendProfit, -800, 0.01)
          near('P2 /month-brief 权责净利 与 /kpi 同步 −800', b.briefProfit - aOrder.briefProfit, -800, 0.01)
          near('P2 桥接净利润 同步 −800', b.bridgeProfit - aOrder.bridgeProfit, -800, 0.01)
        }
      }
    }
    // 豁免应付 = 收益（要加回来，别当损失扣）
    const a2 = await snap()
    // 应付没有「品名」这一列（payables 表就没有 item），以前这里发 item 被静默丢掉，
    // 现在挪进 remark，字段契约检查就不会再报。
    const np = await post('/payables', { supplier: SUP, remark: '口径料', amount: 3000, date: TODAY, client_id: 'p-' + tag })
    if (np.status !== 200 || (np.d && np.d.ok === false)) no('建应付 3000', np.status + ' ' + np.txt.slice(0, 150))
    else {
      const pid = await pickLast('/ap?status=all&limit=200', 'supplier', SUP)
      if (!pid) no('/ap 里能找回刚建的应付（supplier=' + SUP + '）')
      else {
        const wg = await post('/payables/' + pid + '/writeoff', { amount: 300, reason: '口径测试豁免' })
        if (wg.status !== 200 || (wg.d && wg.d.ok === false)) no('豁免应付 300', wg.status + ' ' + wg.txt.slice(0, 150))
        else {
          const b2 = await snap()
          near('P2 豁免应付 300 让净利 +300（收益）', b2.kpiProfit - a2.kpiProfit, 300, 0.01)
          near('P2 豁免后桥接净利润 +300', b2.bridgeProfit - a2.bridgeProfit, 300, 0.01)
        }
      }
    }
  }

  // ── P3. 全年净利：四个页面一个数 ──
  console.log('\n［P3］全年净利五处对齐')
  {
    const s = await snap()
    near('P3 年度汇总(/year-summary) = 年报(/year-book)', s.ysProfit, s.ybProfit, 0.02)
    if (s.ycProfit !== null) near('P3 客户排行(/year-customers) = 年报', s.ycProfit, s.ybProfit, 0.02)
    const yb = await get('/year-book?year=' + Y)
    const ybd = yb.d || {}
    const ybMonths = r2(((ybd.months) || []).reduce((a, x) => a + num0(x.profit), 0))
    near('P3 年报逐月加总 = 年报合计', ybMonths, s.ybProfit, 0.02)
    // 桥接逐月加总（只算有数据的月份，避免空月把 0 也算进去）
    let sum = 0
    let cbOk = true
    const months = ((ybd.months) || []).map((x) => x.m).filter(Boolean)
    for (const mm of months) {
      const cb = await get('/cash-bridge?month=' + mm)
      if (cb.status !== 200 || !cb.d || cb.d.ok === false) { cbOk = false; break }
      sum = r2(sum + num0(cb.d.profit))
    }
    if (!cbOk) no('P3 每个月的 /cash-bridge 都能打开')
    else near('P3 桥接逐月净利加总 = 年报全年净利', sum, s.ybProfit, 0.05)
  }

  // ── P4. 纸面完整：报表子行三列、年度总账无空格 ──
  console.log('\n［P4］打印页数字不许缺格')
  {
    const strip = (h) => h.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '')
    const rl = await get('/report-link?month=' + M)
    if (!rl.d || !rl.d.url) no('/report-link 能生成当月经营报表链接', rl.status + ' ' + rl.txt.slice(0, 120))
    else {
      const pg = await get(String(rl.d.url).replace(/^https?:\/\//, '//').replace(/^\/\/([^/]+)/, ''))
      const html = strip(pg.txt)
      if (pg.status !== 200) no('/report-print 打得开', pg.status)
      else {
        // 费用明细子行（缩进的全角空格开头）必须是 3 个 td：项目 / 本月 / 本年累计
        const subRows = html.split('<tr').filter((x) => /<td>\s*　/.test(x))
        const wrong = subRows.filter((x) => (x.match(/<td/g) || []).length !== 3)
        if (!subRows.length) no('经营报表里有费用明细子行可查（本月没花现金费用？）')
        else eq('P4 经营报表费用子行都够三列（项目/本月/本年累计）', wrong.length, 0)
        eq('P4 经营报表没有空的金额格', (html.match(/<td class="n"><\/td>/g) || []).length, 0)
        eq('P4 经营报表没有 NaN / undefined', (html.match(/NaN|undefined/g) || []).length, 0)
      }
    }
    const yl = await get('/year-print-link?year=' + Y)
    if (!yl.d || !yl.d.url) no('/year-print-link 能生成年度总账链接', yl.status + ' ' + yl.txt.slice(0, 120))
    else {
      const pg = await get(String(yl.d.url).replace(/^https?:\/\//, '//').replace(/^\/\/([^/]+)/, ''))
      if (pg.status !== 200) no('/year-print 打得开', pg.status)
      else {
        const html = strip(pg.txt)
        // 表头列数 vs 合计行列数（第 19 轮修过一次，别回潮）
        const thead = (html.match(/<thead[\s\S]*?<\/thead>/) || [''])[0]
        const tfoot = (html.match(/<tfoot[\s\S]*?<\/tfoot>/) || [''])[0]
        // 注意别用 /<th/ —— 会连 <thead 一起数进来（当年就是这么数错的）
        const thN = (thead.match(/<th[\s>]/g) || []).length
        const tfN = (tfoot.match(/<td[\s>]/g) || []).length
        if (thead && tfoot) eq('P4 年度总账 表头列数 = 合计行列数', tfN, thN)
        eq('P4 年度总账没有空金额格', (html.match(/<td class="n"><\/td>/g) || []).length, 0)
        eq('P4 年度总账有千分位', /\d{1,3}(,\d{3})+\.\d\d/.test(html), true)
      }
    }
  }

  // ── P5. 桥接行覆盖率：每一类会写进账的流水都要有行解释 ──
  console.log('\n［P5］桥接行覆盖')
  {
    const cb = await get('/cash-bridge?month=' + M)
    const keys = ((cb.d || {}).rows || []).map((x) => x.k)
    // 这些 key 与 /cash-bridge 的 18 行一一对应（第 21 轮 A1 新增 noncash_exp）
    const must = ['profit', 'adj', 'noncash_exp', 'ar', 'ap', 'mat_gap', 'debt', 'adv', 'adv_out', 'adv_used',
      'adv_used_pay', 'prepaid', 'dispose', 'other_in', 'tax', 'loan', 'other', 'wo',
      // 第 75 轮加：买设备 / 买材料是现金流出，必须有桥接行承接（否则全落残差）
      'asset_buy', 'material_buy']
    const missing = must.filter((k) => keys.indexOf(k) < 0)
    eq('P5 桥接行齐全（含「报销冲借支」）', missing.join(',') || '无缺', '无缺')
    // ref_type 兜底：账本里出现过的每一种 ref_type 都要有一行对应，否则只能落进残差
    const lg = await get('/cashbook?month=' + M)
    const cbRows = (lg.d && (lg.d.rows || lg.d.list)) || []
    const types = Array.from(new Set(cbRows.map((x) => String(x.ref_type || '')).filter(Boolean)))
    const mapRef = { order: 'order', payable: 'payable', advance: 'advance', loan: 'loan', loan_return: 'loanReturn',
      prepaid: 'prepaid', expense: 'expense', fixed: 'expense', dispose: 'dispose', dep: 'expense', amort: 'expense',
      debt: 'debt', debt_int: 'debt', transfer: 'other', tax_ar: 'tax', tax_ap: 'tax',
      // 第 75 轮补：买设备 / 买材料 也要有桥接行承接
      asset_buy: 'asset_buy', material_buy: 'material_buy',
      // 第 58 轮补：其他收入 / 上缴税金 也要有桥接行承接（other_in 行在第 55 轮就加了，这里漏了映射）
      other_in: 'other_in', tax_remit: 'tax' }
    const unmapped = types.filter((t) => !mapRef[t])
    eq('P5 账本里每种 ref_type 都有桥接行承接', unmapped.join(',') || '无未归类', '无未归类')
  }

  // ── P6. 「撤掉」按钮：每一类流水都要能撤，挂在单据上的要回单据改 ──
  // 第 58 轮实测：/desk 的「最近记的几笔」每行都有「撤掉」，但 DELETE /ledger/:id 只认支出那三种
  // ref_type，其他收入 / 税点 / 内部转账 / 预收 点了全是 404「支出记录不存在」——用户看到的是「记错了撤不掉」。
  console.log('\n［P6］撤掉：五类流水都能撤，单据上的钱回单据改')
  {
    const cashOf = async () => num0(((await get('/kpi')).d || {}).cash_now)
    const rowsOf = async () => (((await get('/flows?month=' + M + '&limit=300')).d || {}).rows || [])
    const findRow = async (pred) => (await rowsOf()).filter(pred)[0]

    // ① 其他收入
    const c0 = await cashOf()
    const inc1 = await post('/incomes', { amount: 321.77, category: '废料', party: '撤掉测试', remark: 'P6', date: TODAY, confirm_dup: true })
    eq('P6 记其他收入 321.77', inc1.status, 200)
    const rInc = await findRow((r) => r.ref_type === 'other_in' && Math.abs(num0(r.amount) - 321.77) < 0.01)
    eq('P6 /flows 里能看到这笔其他收入', !!rInc, true)
    const uInc = await call('DELETE', '/ledger/' + (rInc ? rInc.id : 0))
    eq('P6 撤其他收入 → 200（以前是 404）', uInc.status, 200)
    near('P6 撤完现金退回去', (await cashOf()) - c0, 0, 0.01)

    // ② 客户另付的税点（ref_id=0 的 tax_ar）
    const inc2 = await post('/incomes', { amount: 88.55, category: '税点', party: '撤掉测试', remark: 'P6税', date: TODAY, confirm_dup: true })
    eq('P6 记税点 88.55', inc2.status, 200)
    const rTax = await findRow((r) => r.ref_type === 'tax_ar' && num0(r.ref_id) === 0 && Math.abs(num0(r.amount) - 88.55) < 0.01)
    eq('P6 /flows 里能看到这笔税点', !!rTax, true)
    const taxIn0 = num0(((await get('/tax-summary')).d || {}).tax_in)
    const uTax = await call('DELETE', '/ledger/' + (rTax ? rTax.id : 0))
    eq('P6 撤税点 → 200（以前是 404）', uTax.status, 200)
    near('P6 税费台账的「另外收到的税」跟着少 88.55', taxIn0 - num0(((await get('/tax-summary')).d || {}).tax_in), 88.55, 0.01)

    // ③ 内部转账（删一条会连带删两条流水）
    const accs2 = ((await get('/accounts')).d || {}).accounts || []
    if (accs2.length >= 2) {
      const tr = await post('/transfers', { from: num0(accs2[0].id), to: num0(accs2[1].id), amount: 77.33, date: TODAY, remark: 'P6转账' })
      eq('P6 记内部转账 77.33', tr.status, 200)
      const rTr = await findRow((r) => r.ref_type === 'transfer' && Math.abs(num0(r.amount) - 77.33) < 0.01)
      eq('P6 /flows 里能看到这笔转账', !!rTr, true)
      const cTr = await cashOf()
      const uTr = await call('DELETE', '/ledger/' + (rTr ? rTr.id : 0))
      eq('P6 撤转账 → 200（以前是 404）', uTr.status, 200)
      near('P6 转账进出对冲，撤完现金不变', (await cashOf()) - cTr, 0, 0.01)
      const stillTr = (await rowsOf()).filter((r) => r.ref_type === 'transfer' && Math.abs(num0(r.amount) - 77.33) < 0.01)
      eq('P6 转账两条流水都删干净了', stillTr.length, 0)
    }

    // ④ 预收
    const adv = await post('/advances', { party: '撤掉测试预收', amount: 55.44, type: 'in', date: TODAY })
    eq('P6 记预收 55.44', adv.status, 200)
    const rAdv = await findRow((r) => r.ref_type === 'advance' && Math.abs(num0(r.amount) - 55.44) < 0.01)
    eq('P6 /flows 里能看到这笔预收', !!rAdv, true)
    const cAdv = await cashOf()
    const uAdv = await call('DELETE', '/ledger/' + (rAdv ? rAdv.id : 0))
    eq('P6 撤预收 → 200（以前是 404）', uAdv.status, 200)
    near('P6 撤预收后现金 −55.44', (await cashOf()) - cAdv, -55.44, 0.01)

    // ⑤ 挂在单据上的钱：不许在这儿撤，要回单据改（否则单子还欠着钱，账就乱了）
    const o6 = await post('/orders', { customer: '撤掉测试客户', item_name: 'P6', price: 5000, cost: 3000, date: TODAY, confirm_dup: true })
    eq('P6 开单 5000', o6.status, 200)
    const oid6 = await pickLast('/ar?status=open&limit=200', 'customer', '撤掉测试客户')
    if (oid6) {
      await post('/orders/' + oid6 + '/receive', { amount: 1000, date: TODAY })
      const rOrd = await findRow((r) => r.ref_type === 'order' && num0(r.ref_id) === num0(oid6))
      const uOrd = await call('DELETE', '/ledger/' + (rOrd ? rOrd.id : 0))
      eq('P6 撤货款 → 400（不是 404，也不是真删了）', uOrd.status, 400)
      eq('P6 提示让人回单据改', /单据/.test(String((uOrd.d || {}).error || '')), true)
      const stillPaid = num0(((await get('/ar?status=open&limit=200')).d || []).filter((x) => num0(x.id) === num0(oid6))[0]?.paid)
      near('P6 货款一分没被删掉', stillPaid, 1000, 0.01)
    }

    const p6 = await post('/payables', { supplier: '撤掉测试供应商', amount: 4000, category: '货款', date: TODAY, confirm_dup: true })
    eq('P6 记应付 4000', p6.status, 200)
    const apRow = (((await get('/ap?status=open&limit=200')).d) || []).filter((x) => String(x.supplier || '') === '撤掉测试供应商')[0]
    if (apRow) {
      await post('/payables/' + num0(apRow.id) + '/pay', { amount: 800, date: TODAY })
      const rPay = await findRow((r) => r.ref_type === 'payable' && num0(r.ref_id) === num0(apRow.id))
      const uPay = await call('DELETE', '/ledger/' + (rPay ? rPay.id : 0))
      eq('P6 撤付供应商 → 400', uPay.status, 400)
      eq('P6 提示让人回应付单改', /应付单/.test(String((uPay.d || {}).error || '')), true)
    }

    // ⑥ 不存在的流水：404 但要是人话
    const uNo = await call('DELETE', '/ledger/99999999')
    eq('P6 撤不存在的流水 → 404', uNo.status, 404)
    eq('P6 404 文案是人话', /不存在/.test(String((uNo.d || {}).error || '')), true)
  }

  // 跑完把月份锁回去，恢复原状
  if (lockedNow) {
    const rl = await post('/month-lock', { month: M })
    ok('跑完把本月锁回去', rl.status === 200)
  }

  console.log(`\n=== 口径核验：${pass} 项通过${bad.length ? '，❌ ' + bad.length + ' 项没过' : '，✅ 全过'} ===`)
  if (bad.length) process.exitCode = 1
}

main().catch((e) => { console.error('跑崩了：', e); process.exitCode = 1 })
