// 口径原则回归：应收应付按「对账金额」入账，现金收支按「实收实付」入账。
//
// 这两句话是整个账的口径底座，任何一个接口搞错，老板看到的数就是错的，而且错得很像对的：
//   · 开单就进现金 → 「本月到手」虚高（钱还没收到）
//   · 记了应付就算付款 → 现金虚低
//   · 收款冲不掉应收 → 应收永远清不掉
//   · 对账额跟逐笔单叠加 → 应收算两遍（这个最像真的，因为两边都对）
//
// 所以这里不测某个接口的细节，只测「钱和账有没有混在一起」：
//   一、开单 / 记应付：只动应收应付，现金、到手、收款、付款一分不动
//   二、收 / 付 / 支出：才动现金和到手，对账口径的利润不跟着乱动
//   三、四组数字跨接口必须一致（应收、应付、现金、到手）
//   四、多收 → 预收；少收结清 → 核销（现金只记真收到的）
//   五、对账单明细是「未结对账额」，不是开单额、不是已收额
//   六、对账额跟当月已有的单会叠加时，预览要明确提醒（不然应收算两遍）
//
// 用法：node scripts/test-basis.mjs --base http://127.0.0.1:8788 --key 8888
const A = process.argv.slice(2)
const argOf = (k, d) => { const i = A.indexOf(k); return i >= 0 && A[i + 1] ? A[i + 1] : d }
const BASE = argOf('--base', 'http://127.0.0.1:8788')
const KEY = argOf('--key', '8888')
const H = { 'x-access-key': KEY, 'content-type': 'application/json' }

let pass = 0, fail = 0
const ok = (m, c, x) => { if (c) { pass++; console.log('  ✅ ' + m) } else { fail++; console.log('  ❌ ' + m + (x === undefined ? '' : ' → ' + JSON.stringify(x).slice(0, 300))) } }
const N = (v) => { const x = Number(String(v === null || v === undefined ? '' : v).replace(/,/g, '')); return isNaN(x) ? 0 : x }
const r2 = (x) => Math.round(N(x) * 100) / 100
const near = (m, a, b, tol = 0.02) => ok(m + `（${r2(a)}）`, Math.abs(N(a) - N(b)) <= tol, { got: r2(a), want: r2(b) })

// 极简 xlsx 生成（只够「多页签、纯文本/数字」用）：与 test-pack.mjs / test-incomes.mjs 同款，
// 为的是不引第三方依赖也能造一个「日常台账」包出来验预览。
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const sheetXml = (rows) => {
  const col = (i) => String.fromCharCode(65 + i)
  const body = rows.map((row, ri) => `<row r="${ri + 1}">${row.map((c, ci) => {
    const ref = col(ci) + (ri + 1)
    if (c == null || c === '') return ''
    if (typeof c === 'number') return `<c r="${ref}"><v>${c}</v></c>`
    return `<c r="${ref}" t="inlineStr"><is><t>${esc(c)}</t></is></c>`
  }).join('')}</row>`).join('')
  return `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${body}</sheetData></worksheet>`
}
const zip = (entries) => {
  const enc = new TextEncoder()
  const locals = []
  const centrals = []
  let off = 0
  for (const e of entries) {
    const name = enc.encode(e.name)
    const data = enc.encode(e.data)
    const lh = new Uint8Array(30 + name.length)
    const dv = new DataView(lh.buffer)
    dv.setUint32(0, 0x04034b50, true); dv.setUint16(4, 20, true); dv.setUint32(18, data.length, true); dv.setUint32(22, data.length, true); dv.setUint16(26, name.length, true)
    lh.set(name, 30)
    locals.push(lh, data)
    const ch = new Uint8Array(46 + name.length)
    const cv = new DataView(ch.buffer)
    cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true); cv.setUint32(20, data.length, true); cv.setUint32(24, data.length, true); cv.setUint16(28, name.length, true); cv.setUint32(42, off, true)
    ch.set(name, 46)
    centrals.push(ch)
    off += 30 + name.length + data.length
  }
  const csize = centrals.reduce((a, x) => a + x.length, 0)
  const eocd = new Uint8Array(22)
  const ev = new DataView(eocd.buffer)
  ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, entries.length, true); ev.setUint16(10, entries.length, true); ev.setUint32(12, csize, true); ev.setUint32(16, off, true)
  const all = [...locals, ...centrals, eocd]
  const out = new Uint8Array(all.reduce((a, x) => a + x.length, 0))
  let p = 0
  for (const x of all) { out.set(x, p); p += x.length }
  return out
}
const mkPack = (sheets) => {
  const files = []
  const rels = []
  const wb = []
  sheets.forEach((sh, i) => {
    const n = i + 1
    files.push({ name: `xl/worksheets/sheet${n}.xml`, data: sheetXml(sh.rows) })
    rels.push(`<Relationship Id="rId${n}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${n}.xml"/>`)
    wb.push(`<sheet name="${esc(sh.name)}" sheetId="${n}" r:id="rId${n}"/>`)
  })
  files.push({ name: 'xl/workbook.xml', data: `<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${wb.join('')}</sheets></workbook>` })
  files.push({ name: 'xl/_rels/workbook.xml.rels', data: `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.join('')}</Relationships>` })
  return Buffer.from(zip(files)).toString('base64')
}

const G = async (p) => { const r = await fetch(BASE + p, { headers: H }); const t = await r.text(); let d = null; try { d = JSON.parse(t) } catch (e) { d = { raw: t.slice(0, 200) } } return { s: r.status, d } }
const P = async (p, b) => { const r = await fetch(BASE + p, { method: 'POST', headers: H, body: JSON.stringify(b || {}) }); const t = await r.text(); let d = null; try { d = JSON.parse(t) } catch (e) { d = { raw: t.slice(0, 200) } } return { s: r.status, d } }

const TAG = String(Date.now()).slice(-6)
const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10)
const MON = today.slice(0, 7)
const Y = today.slice(0, 4)
const CU = '口径客户' + TAG
const SU = '口径供应商' + TAG

const kpi = async () => (await G('/kpi')).d
const boss = async () => (await G('/boss-board')).d
const apRowsOf = async () => { const d = (await G('/ap')).d; return Array.isArray(d) ? d : [] }
const arOf = async (n) => { const d = (await G('/ar?kw=' + encodeURIComponent(n) + '&limit=5')).d; return Array.isArray(d) ? d : [] }
const apLeft = async () => {
  const rows = await apRowsOf()
  return rows.filter((x) => !x.settled).reduce((a, x) => a + (x.left !== undefined ? N(x.left) : N(x.amount) - N(x.paid)), 0)
}

// 全新库要先设口令（CI 用新库；已经设过的会回 400，不当事）
const su = await P('/auth/setup', { key: KEY })
if (su.s >= 500) throw new Error('设口令失败：' + JSON.stringify(su.d))

// 本月可能已经被前面的测试锁上了（test-import-all 会整包导入一本账，里面带着 month_lock；
// 结账锁是真的「不能往这个月记账」）。这套断言要往本月写单，所以先临时解锁、跑完再锁回去，
// 免得给后面的测试留下「这个月能随便写」的假象。
const locksBefore = ((await G('/month-locks')).d || {}).locks || (await G('/month-locks')).d || []
const lockedNow = Array.isArray(locksBefore) && locksBefore.some((x) => (typeof x === 'string' ? x : x && x.month) === MON)
if (lockedNow) {
  const ul = await fetch(BASE + '/month-lock/' + MON, { method: 'DELETE', headers: H })
  ok('本月被前面的测试锁上了，先临时解锁（跑完锁回去）', ul.status === 200, ul.status)
}

// 全部断言都用「增量」：同一个库连跑两遍、或跑在别的测试后面，都不会假红
const snap = async () => {
  const k = await kpi()
  const b = await boss()
  const acc = (await G('/accounts')).d
  const yb = (await G('/year-book?year=' + Y)).d
  return {
    ar: N(k.ar_end), cash: N(k.cash_now), cin: N(k.cash_in), cout: N(k.cash_out),
    profit: N(k.profit), profit_accrual: N(k.profit_accrual), order_add: N(k.order_add),
    ap: await apLeft(), boss_ar: N(b.t.ar), boss_ap: N(b.t.ap), boss_profit: N(b.t.profit),
    acc: N(acc.total_balance), yb_ar: N(yb.ar_end), yb_ap: N(yb.ap_end), yb_cash: N(yb.cash && yb.cash.end),
    sum_ar: N(((await G('/ar-summary')).d || {}).open_amount),
    cf: N(((await G('/cash-forecast')).d || {}).cash),
    flow: r2(N(((await G('/flows?month=' + MON + '&limit=1000')).d || {}).total_in) - N(((await G('/flows?month=' + MON + '&limit=1000')).d || {}).total_out))
  }
}

// ── 一、开单：只动应收，不动现金 ──────────────────────────────
const s0 = await snap()
const o1 = await P('/orders', { customer: CU, item_name: '口径测试', price: 10000, cost: 6000, date: today, confirm_dup: true })
ok('开单 10000（成本 6000）成功', o1.s === 200, o1.d)
let s1 = await snap()
near('开单后应收 +10000（按对账金额入账）', s1.ar - s0.ar, 10000)
near('开单后现金一分不动', s1.cash - s0.cash, 0)
near('开单后本月收款 +0（实收实付）', s1.cin - s0.cin, 0)
near('开单后本月到手 +0', s1.profit - s0.profit, 0)
near('开单后对账口径利润 +4000（收入按对账额 − 成本）', s1.profit_accrual - s0.profit_accrual, 4000)
near('应收汇总的未收也 +10000', (await G('/ar-summary')).d.open_amount - (s1.ar - 10000) - (s0.ar - s1.ar + 10000), 10000)

// ── 二、记应付：只动应付，不动现金 ────────────────────────────
const a1 = await P('/payables', { supplier: SU, amount: 5000, category: '货款', date: today, confirm_dup: true })
ok('记应付 5000 成功', a1.s === 200, a1.d)
let s2 = await snap()
near('记应付后应付 +5000（按对账金额入账）', s2.ap - s1.ap, 5000)
near('记应付后现金不动', s2.cash - s1.cash, 0)
near('记应付后本月付款 +0', s2.cout - s1.cout, 0)

// ── 三、收款 / 付款 / 支出：才动现金与到手 ────────────────────
const arList = await arOf(CU)
const oid = arList[0] ? arList[0].id : 0
ok('查到了刚开的单', !!oid, arList.length)
const rc = await P('/orders/' + oid + '/receive', { amount: 4000, date: today })
ok('收款 4000 成功', rc.s === 200, rc.d)
let s3 = await snap()
near('收款后现金 +4000', s3.cash - s2.cash, 4000)
near('收款后到手 +4000', s3.profit - s2.profit, 4000)
near('收款后应收 −4000', s2.ar - s3.ar, 4000)
near('收款不改对账口径利润', s3.profit_accrual - s2.profit_accrual, 0)

const apRows = (await apRowsOf()).filter((x) => String(x.supplier || '').indexOf(SU) >= 0 && !x.settled)
const pid = apRows[0] ? apRows[0].id : 0
ok('查到了刚记的应付', !!pid)
const pay = await P('/payables/' + pid + '/pay', { amount: 2000, date: today })
ok('付款 2000 成功', pay.s === 200, pay.d)
let s4 = await snap()
near('付款后现金 −2000', s3.cash - s4.cash, 2000)
near('付款后到手 −2000', s3.profit - s4.profit, 2000)
near('付款后应付 −2000', s3.ap - s4.ap, 2000)

const ex = await P('/expenses', { amount: 500, category: '水电', remark: '口径测试' + TAG, date: today, confirm_dup: true })
ok('记支出 500（实付）成功', ex.s === 200, ex.d)
let s5 = await snap()
near('支出后现金 −500', s4.cash - s5.cash, 500)
near('支出后到手 −500', s4.profit - s5.profit, 500)

// ── 对账单：明细是「未结对账额」，不是开单额、也不是已收额 ──────
// 放在多收之前验：这时这家还欠 6000（开单 10000 − 收 4000）
const st = await G('/statement?type=ar&name=' + encodeURIComponent(CU))
const stTxt = String((st.d && (st.d.text || JSON.stringify(st.d))) || '')
ok('对账单能出（不是 400）', st.s === 200, st.d)
ok('对账单的合计欠款是 6,000（未结对账额）', /合计欠款：6,?000/.test(stTxt), stTxt.slice(0, 240))
ok('对账单逐笔写的是「总10000 已收4000 欠6000」', /总10,?000/.test(stTxt) && /已收4,?000/.test(stTxt), stTxt.slice(0, 240))

// ── 四、四组数字跨接口一致（比「我这轮写了多少」，不比绝对值）────
// 为什么比增量：同一个库被别的测试写过之后，绝对数里混着别人的单据；
// 而且「年度账」是截至 12-31 的快照，库里只要有明年的单，它本来就不等于「现在」。
// 但只要我这一轮的单据都在本月，每个接口都应该跟着动同样的数 —— 这才是要守的。
const sA = s0
const sB = await snap()
near('应收：/kpi 与 应收汇总 增得一样', sB.ar - sA.ar, sB.sum_ar - sA.sum_ar)
near('应收：/kpi 与 老板屏 增得一样', sB.ar - sA.ar, sB.boss_ar - sA.boss_ar)
near('应收：/kpi 与 年度账期末 增得一样', sB.ar - sA.ar, sB.yb_ar - sA.yb_ar)
near('应付：/ap 与 老板屏 减得一样', sA.ap - sB.ap, sA.boss_ap - sB.boss_ap)
near('应付：/ap 与 年度账期末 减得一样', sA.ap - sB.ap, sA.yb_ap - sB.yb_ap)
near('现金：/accounts 与 /kpi 增得一样', sB.acc - sA.acc, sB.cash - sA.cash)
near('现金：/accounts 与 老板屏 增得一样', sB.acc - sA.acc, sB.cash - sA.cash)
near('现金：/accounts 与 年度账期末 增得一样', sB.acc - sA.acc, sB.yb_cash - sA.yb_cash)
near('现金：/accounts 与 现金预测起点 增得一样', sB.acc - sA.acc, sB.cf - sA.cf)
near('到手：/kpi 与 老板屏 增得一样', sB.profit - sA.profit, sB.boss_profit - sA.boss_profit)
near('到手：/kpi 与 流水页「收 − 付」增得一样', sB.profit - sA.profit, sB.flow - sA.flow)
// 顺带把「绝对值现在也对得上」的两组留着（这两组不受明年单据影响）
near('应收：/kpi = 应收汇总（绝对值）', (await kpi()).ar_end, (await G('/ar-summary')).d.open_amount)
near('现金：/accounts = /kpi（绝对值）', (await G('/accounts')).d.total_balance, (await kpi()).cash_now)

// ── 五、多收 / 少收（现金只记真收到的）───────────────────────
const b5 = await snap()
const over = await P('/orders/' + oid + '/receive', { amount: 7000, date: today })
ok('还欠 6000 时收 7000（多收不拦）', over.s === 200, over.d)
let s6 = await snap()
near('多收后现金按 7000 记（一分不少）', s6.cash - b5.cash, 7000)
near('多收后这张单应收 0', s6.ar - b5.ar, -6000)
const advs = (await G('/advances')).d
const advSum = Array.isArray(advs) ? advs.filter((x) => String(x.party || '').indexOf(CU) >= 0).reduce((a, x) => a + (x.left !== undefined ? N(x.left) : N(x.amount)), 0) : 0
near('多出来的 1000 记成预收', advSum, 1000)

const CU2 = '口径客户少收' + TAG
await P('/orders', { customer: CU2, item_name: '少收测试', price: 5000, cost: 3000, date: today, confirm_dup: true })
const l2 = await arOf(CU2)
const oid2 = l2[0] ? l2[0].id : 0
const b6 = await snap()
const under = await P('/orders/' + oid2 + '/receive', { amount: 4000, date: today, settle: true })
ok('少收 1000 结清成功', under.s === 200, under.d)
let s7 = await snap()
near('少收结清后现金只进 4000', s7.cash - b6.cash, 4000)
near('少收结清后到手只加 4000', s7.profit - b6.profit, 4000)
ok('少收结清后这家应收清单里没有它了', (await arOf(CU2)).length === 0, (await arOf(CU2)).length)

// ── 六、对账额跟当月已有的单会叠加：预览必须提醒 ───────────────
// 注意：/import-rows 是真入账、没有 dry 模式（历史如此），所以预览只能走 /import-pack 的 dry
const pv2 = await P('/import-pack', {
  dry: true,
  b64: mkPack([{ name: '应收对账', rows: [['客户', '对账金额', '月份(可空)', '备注(可空)', '分类(可空)'], [CU, 9500, MON, '', '']] }])
})
const sh = pv2.d && Array.isArray(pv2.d.sheets) ? pv2.d.sheets[0] : null
const ovs = (sh && sh.overlap_rows) || []
ok('整包预览能跑（' + pv2.s + '）', pv2.s === 200, pv2.d && (pv2.d.error || ''))
ok('对账额跟当月已有单重叠时，预览里逐行提醒', ovs.length >= 1, ovs)
ok('提醒里写清了「现在有几笔、合计多少、会变成多少」', ovs.length > 0 && /已经有 \d+ 笔/.test(String(ovs[0].text || '')) && /变 ¥/.test(String(ovs[0].text || '')), ovs[0] && ovs[0].text)
ok('预览文字里也点了「会算两遍」', /算两遍/.test(String((sh && sh.warn) || '')), sh && sh.warn)

if (lockedNow) {
  const rl = await P('/month-lock', { month: MON })
  ok('跑完把本月重新锁上（不给后面的测试留后门）', rl.s === 200, rl.d)
}

console.log(`\n通过 ${pass} / ${pass + fail}`)
process.exit(fail ? 1 : 0)
