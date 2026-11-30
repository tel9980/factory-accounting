// ---------------- 老板结果视角（第 27 轮：老板只关心结果） ----------------
// 老板要的是「赚没赚 / 钱在不在 / 谁欠我 / 我欠谁 / 下月够不够」，不是凭证、分类、核销这些过程。
// 这一屏只读：老板口令（settings.boss_key）走「白名单 + 默认拒绝」，漏配的后果是「看不到」，
// 而不是「看到不该看的」。老板要改账，走员工账号或 edit_requests 申请流。
const BOSS_KEY_SETTING = 'boss_key'
async function bossKeyOn(db) {
  try {
    const r = await db.prepare('SELECT value FROM settings WHERE key=?').bind(BOSS_KEY_SETTING).first()
    return !!(r && String(r.value || ''))
  } catch (e) { return false }
}
const bmStr = (y, m) => String(y) + '-' + (num(m) < 10 ? '0' + num(m) : String(num(m)))
function bmPrev(m) {
  const y = num(String(m || '').slice(0, 4))
  const mo = num(String(m || '').slice(5, 7)) || 1
  return mo <= 1 ? bmStr(y - 1, 12) : bmStr(y, mo - 1)
}
function bmList12(m) {
  const out = []
  let cur = m
  for (let i = 0; i < 12; i++) { out.unshift(cur); cur = bmPrev(cur) }
  return out
}
// 老板能读的接口：白名单（默认拒绝）。只放 GET；/batch 是内部转 GET 的只读批量取数，单独放行。
const BOSS_READ_OK = [/^\/(boss-board|boss-alerts|me|modules|accounts|dashboard|month-brief|aging|cash-forecast|dunning-report|party-month-matrix|party-groups|month-report|year-report|margin-by|targets|profit-compare|cash-bridge|report-print|report-link|statement|statement-link|weekly-text|invoices|bank-flows|assets|prepaids|loans|debts)$/]
// 未结清口径，全站统一：金额 − 已收/付 − 已核销
const BOSS_AR_OPEN = 'COALESCE(paid,0)+COALESCE(written_off,0) < price'
const BOSS_AP_OPEN = 'COALESCE(paid,0)+COALESCE(written_off,0) < amount'
// 金额显示：老板屏全是钱，必须有千分位（¥20,000 比 ¥20000 好数一个数量级）
const bossFm = (x) => {
  const v = round2(num(x))
  const a = Math.abs(v)
  const s = Math.abs(a - Math.round(a)) < 0.005 ? String(Math.round(a)) : a.toFixed(2)
  return (v < 0 ? '-' : '') + s.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}
const bossDaysOf = (iso) => {
  const t = Date.parse(String(iso || ''))
  return isNaN(t) ? 0 : Math.max(0, Math.floor((Date.now() + TZ_MS - t) / 86400000))
}
// 外面欠我：合计 / 超 90 天 / 最该催的三个（欠得最多、欠得最久）
async function bossArOpen(db) {
  const [agg, over, top] = await Promise.all([
    db.prepare(`SELECT COUNT(*) n, ${SUM_MONEY('price - COALESCE(paid,0) - COALESCE(written_off,0)')} t FROM orders WHERE ${BOSS_AR_OPEN}`).first().catch(() => null),
    db.prepare(`SELECT COUNT(*) n, ${SUM_MONEY('price - COALESCE(paid,0) - COALESCE(written_off,0)')} t FROM orders WHERE ${BOSS_AR_OPEN} AND created_at <= ?`).bind(new Date(Date.now() + TZ_MS - 90 * 86400000).toISOString()).first().catch(() => null),
    db.prepare(`SELECT customer AS party, ${SUM_MONEY('price - COALESCE(paid,0) - COALESCE(written_off,0)')} AS unpaid, MIN(created_at) AS first_at FROM orders WHERE ${BOSS_AR_OPEN} GROUP BY customer ORDER BY unpaid DESC LIMIT 3`).all().catch(() => ({ results: [] }))
  ])
  const list = ((top && top.results) || []).map((r) => ({ party: String(r.party || ''), unpaid: round2(num(r.unpaid)), days: bossDaysOf(r.first_at) }))
  return { count: num(agg && agg.n), total: round2(num(agg && agg.t)), over90: round2(num(over && over.t)), over90_count: num(over && over.n), top: list }
}
// 我欠别人：合计 / 7 天内要付 / 最急的三个
async function bossApOpen(db) {
  const today = now().slice(0, 10)
  const soon = new Date(Date.now() + TZ_MS + 7 * 86400000).toISOString().slice(0, 10)
  const [agg, due7, top] = await Promise.all([
    db.prepare(`SELECT COUNT(*) n, ${SUM_MONEY('amount - COALESCE(paid,0) - COALESCE(written_off,0)')} t FROM payables WHERE ${BOSS_AP_OPEN}`).first().catch(() => null),
    db.prepare(`SELECT COUNT(*) n, ${SUM_MONEY('amount - COALESCE(paid,0) - COALESCE(written_off,0)')} t FROM payables WHERE ${BOSS_AP_OPEN} AND substr(COALESCE(due_date,''),1,10) BETWEEN ? AND ?`).bind(today, soon).first().catch(() => null),
    db.prepare(`SELECT supplier AS party, ${SUM_MONEY('amount - COALESCE(paid,0) - COALESCE(written_off,0)')} AS unpaid, MIN(COALESCE(due_date,'')) AS due FROM payables WHERE ${BOSS_AP_OPEN} GROUP BY supplier ORDER BY unpaid DESC LIMIT 3`).all().catch(() => ({ results: [] }))
  ])
  const list = ((top && top.results) || []).map((r) => ({ party: String(r.party || ''), unpaid: round2(num(r.unpaid)), due: String(r.due || '').slice(0, 10) }))
  return { count: num(agg && agg.n), total: round2(num(agg && agg.t)), due7: round2(num(due7 && due7.t)), due7_count: num(due7 && due7.n), top: list }
}
// 三条异常告警（四期）：只看「会影响钱」的三种，不堆指标
async function bossAlerts(db, month, pl, plPre) {
  const out = []
  const lineMargin = round2(num(await getSetting(db, 'boss_alert_margin')) || 15)
  const spendX = num(await getSetting(db, 'boss_alert_spend_x')) || 3
  try {
    const [big, prevOut, limits] = await Promise.all([
      db.prepare(`SELECT category AS cat, ${SUM_MONEY('amount')} AS t FROM ledger WHERE direction='out' AND cash=1 AND month=? GROUP BY category ORDER BY t DESC LIMIT 1`).bind(month).first().catch(() => null),
      db.prepare(`SELECT ${SUM_MONEY('amount')} AS t FROM ledger WHERE direction='out' AND cash=1 AND ${CASH_EXCLUDE} AND month=?`).bind(bmPrev(month)).first().catch(() => null),
      db.prepare(`SELECT c.party AS party, c.limit_amount AS lim, ${SUM_MONEY('o.price - COALESCE(o.paid,0) - COALESCE(o.written_off,0)')} AS unpaid FROM credit_limits c JOIN orders o ON o.customer = c.party WHERE COALESCE(o.paid,0)+COALESCE(o.written_off,0) < o.price GROUP BY c.party, c.limit_amount ORDER BY unpaid DESC LIMIT 5`).all().catch(() => ({ results: [] }))
    ])
    const bigAmt = round2(num(big && big.t))
    const prevAmt = round2(num(prevOut && prevOut.t))
    if (bigAmt > 0 && prevAmt > 0 && bigAmt > prevAmt * spendX) {
      out.push({ level: 'bad', kind: 'spend', text: `「${String((big && big.cat) || '某分类')}」这个月花了 ¥${bossFm(bigAmt)}，是上月全部支出（¥${bossFm(prevAmt)}）的 ${Math.round(bigAmt / prevAmt * 10) / 10} 倍 —— 是不是记错了，或者一次付了好几个月的？` })
    }
    for (const r of ((limits && limits.results) || [])) {
      const unpaid = round2(num(r.unpaid))
      const lim = round2(num(r.lim))
      if (lim > 0 && unpaid > lim) out.push({ level: 'bad', kind: 'credit', text: `${String(r.party)} 欠 ¥${bossFm(unpaid)}，已超过信用额度 ¥${bossFm(lim)} —— 再下单前先问一句什么时候能结。` })
    }
    if (pl && pl.income > 0) {
      const drop = round2(num(plPre && plPre.margin) - num(pl.margin))
      if (num(pl.margin) < lineMargin || drop >= 5) {
        out.push({ level: drop >= 5 ? 'bad' : 'warn', kind: 'margin', text: `这个月毛利率 ${pl.margin}%（上月 ${round2(num(plPre && plPre.margin))}%）—— ${drop >= 5 ? '跌了 ' + drop + ' 个点，先看看是不是成本记多了、或者单价被压了' : '低于你自己定的 ' + lineMargin + '% 这条线'}。` })
      }
    }
  } catch (e) {
    await noteFailDb(db, e, '老板告警')
  }
  return out
}
app.get('/boss-board', async (c) => {
  const db = c.env.DB
  const want = String(c.req.query('month') || '').trim()
  const month = /^\d{4}-\d{2}$/.test(want) ? want : now().slice(0, 7)
  try {
    const months = bmList12(month)
    const [pl, plPre, accs, ar, ap, tgt, incRows, cashRows] = await Promise.all([
      plOf(db, month, { includeWriteoff: true, includeAccrual: true }),
      plOf(db, bmPrev(month), { includeWriteoff: true, includeAccrual: true }),
      accountBalances(db),
      bossArOpen(db),
      bossApOpen(db),
      db.prepare('SELECT receive FROM targets WHERE month=?').bind(month).first().catch(() => null),
      db.prepare(`SELECT month AS mk, ${SUM_MONEY('price')} AS v FROM orders WHERE month>=? AND month<=? GROUP BY month`).bind(months[0], month).all().catch(() => ({ results: [] })),
      db.prepare(`SELECT month AS mk, ${SUM_MONEY("CASE WHEN direction='in' THEN amount ELSE 0 END")} AS i, ${SUM_MONEY("CASE WHEN direction='out' THEN amount ELSE 0 END")} AS o FROM ledger WHERE cash=1 AND ${CASH_EXCLUDE} AND month>=? AND month<=? GROUP BY month`).bind(months[0], month).all().catch(() => ({ results: [] }))
    ])
    const incMap = {}
    for (const r of ((incRows && incRows.results) || [])) incMap[String(r.mk)] = round2(num(r.v))
    const cashMap = {}
    for (const r of ((cashRows && cashRows.results) || [])) cashMap[String(r.mk)] = { i: round2(num(r.i)), o: round2(num(r.o)) }
    const trend = months.map((m) => {
      const ci = round2(num((cashMap[m] || {}).i)), co = round2(num((cashMap[m] || {}).o))
      const net = round2(ci - co)
      return { month: m, income: incMap[m] || 0, cash_in: ci, cash_out: co, net, net_t: bossFm(net), income_t: bossFm(incMap[m] || 0) }
    })
    const bal = round2(accs.reduce((s, a) => s + num(a.balance), 0))
    // 按最近三个月的花法，这笔钱还能撑几个月（花得比这快就撑得短）
    const out3 = round2(trend.slice(-3).reduce((s, x) => s + x.cash_out, 0) / 3)
    const monthsLeft = out3 > 0 && bal > 0 ? Math.round((bal / out3) * 10) / 10 : 0
    const gap30 = round2(bal - out3)
    const deltaProfit = round2(num(pl.profit_cash) - num(plPre.profit_cash))
    const tgtR = round2(num(tgt && tgt.receive))
    const alerts = await bossAlerts(db, month, pl, plPre)
    const lines = []
    lines.push(pl.profit_cash >= 0
      ? `${month} 这个月到手 ¥${bossFm(pl.profit_cash)}（收 ¥${bossFm(pl.cash_in)} − 付 ¥${bossFm(pl.cash_out)}），比上月${deltaProfit >= 0 ? '多' : '少'} ¥${bossFm(Math.abs(deltaProfit))}。`
      : `${month} 这个月倒贴 ¥${bossFm(-pl.profit_cash)}（收 ¥${bossFm(pl.cash_in)} − 付 ¥${bossFm(pl.cash_out)}），比上月${deltaProfit >= 0 ? '多' : '少'} ¥${bossFm(Math.abs(deltaProfit))}。`)
    lines.push(bal >= 0
      ? `账上还有 ¥${bossFm(bal)}，按最近三个月的花法（每月约 ¥${bossFm(out3)}）${monthsLeft >= 1 ? '够撑 ' + monthsLeft + ' 个月' : '撑不满一个月，得先催钱'}。`
      : `账上还差 ¥${bossFm(-bal)} —— 要么「资金账户」的期初余额没填，要么真垫进去了；填上期初这一屏才准。`)
    const arLine = ar.total > 0
      ? `外面还欠你 ¥${bossFm(ar.total)}（${ar.count} 笔）${ar.over90 > 0 ? '，其中 ¥' + bossFm(ar.over90) + ' 已经超 90 天' : ''}${ar.top[0] ? '，最该催 ' + ar.top[0].party + '（¥' + bossFm(ar.top[0].unpaid) + '，' + ar.top[0].days + ' 天）' : ''}。`
      : '外面没有欠款，这个月收得干净。'
    lines.push(arLine)
    const pct = tgtR > 0 ? Math.round((pl.cash_in / tgtR) * 1000) / 10 : 0
    // 展示串统一在后端拼：前端不自己 round/加逗号，免得「同一个月两个地方金额不一样」
    const t = {
      profit: bossFm(pl.profit_cash), income: bossFm(pl.income), cost: bossFm(pl.cost_cash), margin: String(pl.margin),
      delta: bossFm(Math.abs(deltaProfit)), up: deltaProfit >= 0,
      cash: bossFm(bal), avg_out: bossFm(out3), months_left: String(monthsLeft),
      ar: bossFm(ar.total), ar_over90: bossFm(ar.over90), ar_count: String(ar.count),
      ap: bossFm(ap.total), ap_due7: bossFm(ap.due7), ap_count: String(ap.count),
      target_got: bossFm(pl.cash_in), target_receive: bossFm(tgtR), pct: String(pct)
    }
    return c.json({
      ok: true, month, basis: 'cash', t,
      profit: { cash: pl.profit_cash, income: pl.income, cost: pl.cost_cash, margin: pl.margin, delta: deltaProfit },
      cash: { total: bal, accounts: accs.map((a) => ({ name: a.name, balance: a.balance })), avg_out_3m: out3, months_left: monthsLeft, gap_30d: gap30 },
      ar, ap,
      target: { receive: tgtR, got: pl.cash_in, pct },
      trend, alerts, lines
    })
  } catch (e) {
    await noteFailDb(db, e, '老板看板')
    return c.json({ ok: false, code: 'boss_failed', error: '这一屏没算出来：' + String((e && e.message) || e).slice(0, 120) }, 500)
  }
})
app.get('/boss-alerts', async (c) => {
  const db = c.env.DB
  const want = String(c.req.query('month') || '').trim()
  const month = /^\d{4}-\d{2}$/.test(want) ? want : now().slice(0, 7)
  try {
    const [pl, plPre] = await Promise.all([
      plOf(db, month, { includeWriteoff: true, includeAccrual: true }),
      plOf(db, bmPrev(month), { includeWriteoff: true, includeAccrual: true })
    ])
    const list = await bossAlerts(db, month, pl, plPre)
    return c.json({ ok: true, month, count: list.length, alerts: list })
  } catch (e) {
    return c.json({ ok: false, code: 'boss_alerts_failed', error: String((e && e.message) || e).slice(0, 120) }, 500)
  }
})
app.get('/boss-key', async (c) => {
  if ((c.get('role') || '') !== 'owner') return c.json({ ok: false, code: 'owner_only', error: '只有老板自己（主人口令）才能管老板口令' }, 403)
  const mainDb = (c.env.ENV_ALL && c.env.ENV_ALL.DB) || c.env.DB
  return c.json({ ok: true, on: await bossKeyOn(mainDb) })
})
app.post('/boss-key', async (c) => {
  if ((c.get('role') || '') !== 'owner') return c.json({ ok: false, code: 'owner_only', error: '只有老板自己（主人口令）才能管老板口令' }, 403)
  const mainDb = (c.env.ENV_ALL && c.env.ENV_ALL.DB) || c.env.DB
  const b = await c.req.json().catch(() => ({}))
  if (b.off) {
    await mainDb.prepare('DELETE FROM settings WHERE key=?').bind(BOSS_KEY_SETTING).run()
    invalidateKey(mainDb)
    await logAudit(mainDb, '停用老板口令', '设置', '老板只读口令已停用')
    return c.json({ ok: true, on: false })
  }
  const k = String(b.key || '').trim()
  if (k.length < 6) return c.json({ ok: false, error: '老板口令至少 6 位（这个口令能看全账，短了不安全）' }, 400)
  if (k === DEMO_KEY) return c.json({ ok: false, error: '不能和演示口令一样' }, 400)
  await mainDb.prepare('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').bind(BOSS_KEY_SETTING, await makeKeyRecord(k)).run()
  invalidateKey(mainDb)
  await logAudit(mainDb, '设置老板口令', '设置', '老板只读口令已更新（只能看结果，不能改账）')
  return c.json({ ok: true, on: true })
})
// 每月 1 号：把上个月的结果推一条给订阅的人（推成功就不再发「报表已生成」，一个月一条就够）
// 返回 {pushed, reason}：cron 那边靠它决定要不要退回老的「报表已生成」文案，别一个月发两条。
async function runBossMonthly(db, mm, force) {
  try {
    const m = mm || bmPrev(now().slice(0, 7))
    const sentRow = await db.prepare("SELECT value FROM settings WHERE key='boss_month_sent'").first().catch(() => null)
    if (String((sentRow && sentRow.value) || '') === m && !force) return { pushed: false, reason: 'duplicate' }
    const [pl, plPre, ar, accs] = await Promise.all([
      plOf(db, m, { includeWriteoff: true, includeAccrual: true }),
      plOf(db, bmPrev(m), { includeWriteoff: true, includeAccrual: true }),
      bossArOpen(db),
      accountBalances(db)
    ])
    const bal = round2(accs.reduce((s, a) => s + num(a.balance), 0))
    const d = round2(num(pl.profit_cash) - num(plPre.profit_cash))
    const title = m.slice(5) + '月：到手 ' + pl.profit_cash
    const note = (d >= 0 ? '比上月多 ' : '比上月少 ') + Math.abs(d) + '｜账上 ' + bal + '｜欠我 ' + ar.total + (ar.over90 > 0 ? '（超90天 ' + ar.over90 + '）' : '')
    await wxPush(db, { title: title, time: m, note: note })
    await putSetting(db, 'boss_month_sent', m)
    return { pushed: true, reason: 'ok' }
  } catch (e) {
    const msg = String((e && e.message) || e)
    // 「没配微信 / 没人授权」是正常状态（老板还没开提醒），不该刷错误日志 ——
    // 和 pushTargetSummary / pushMonthPack 的处理一致：静默跳过，把原因交回给调用方。
    if (!/还没配置完整|还没有人授权/.test(msg)) await noteFailDb(db, e, '老板月报')
    return { pushed: false, reason: msg.slice(0, 120) }
  }
}
app.post('/boss-monthly', async (c) => {
  if ((c.get('role') || '') !== 'owner') return c.json({ ok: false, code: 'owner_only', error: '只有老板自己能让月报马上发' }, 403)
  const b = await c.req.json().catch(() => ({}))
  const m = /^\d{4}-\d{2}$/.test(String(b.month || '')) ? String(b.month) : bmPrev(now().slice(0, 7))
  const r = await runBossMonthly(c.env.DB, m, true)
  return c.json({ ok: true, month: m, sent: r.pushed, reason: r.reason, note: r.pushed ? '已推给所有授权接收提醒的人' : '没推出去：' + r.reason + '（多半是微信提醒还没配好，或没人授权接收）' })
})
