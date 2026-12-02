// 其他收入回归测试（客户货款以外的钱：卖废料、房租、补贴、退税、利息、客户另付的税点）
//
// 为什么要有这个：进钱原来只有一条路 —— 给客户开单（应收）再收款。非客户给的钱无处可记，
// 于是有人记成负数支出（被金额校验挡回去），有人随便编个客户开张单（应收虚高、
// 对账单上多出人家根本不欠的钱）。这条新路子必须钉死三件事：
//
//   1. 记进去就是「真收到的钱」：现金余额、本月到手都增加，**应收一分不动**
//   2. 分类填「税点」= 客户另外付的税：要进税费台账的「另外收到的税」，不是普通收入
//   3. 重复、未来日期、负数都要拦；记错了能撤；Excel 整包/粘贴两条路都能进
//
// 用法：node scripts/test-incomes.mjs [--base http://127.0.0.1:9101] [--key 8888]

const args = process.argv.slice(2)
const arg = (name, dflt) => {
  const i = args.indexOf('--' + name)
  return i >= 0 && args[i + 1] ? args[i + 1] : dflt
}
const BASE = arg('base', 'http://127.0.0.1:8791').replace(/\/$/, '')
const KEY = arg('key', '8888')
const H = { 'X-Access-Key': KEY, 'Content-Type': 'application/json' }
const TAG = 'in' + Date.now().toString(36).slice(-5)

let pass = 0
const bad = []
const ok = (msg) => { pass++; console.log('  ✅ ' + msg) }
const no = (msg, detail) => { bad.push(msg); console.log('  ❌ ' + msg + (detail === undefined ? '' : ' → ' + JSON.stringify(detail))) }
const eq = (label, got, want) => (String(got) === String(want) ? ok(`${label} = ${want}`) : no(`${label} 应为 ${want}`, got))
const num0 = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0 }
const near = (label, got, want, tol) => (Math.abs(num0(got) - num0(want)) <= (tol === undefined ? 0.01 : tol) ? ok(`${label} = ${want}`) : no(`${label} 应为 ${want}`, got))

const call = async (method, p, body) => {
  const r = await fetch(BASE + p, { method, headers: H, body: body === undefined ? undefined : JSON.stringify(body) })
  const txt = await r.text()
  let d = null
  try { d = JSON.parse(txt) } catch (e) { d = txt }
  return { status: r.status, d }
}

// ===== 极简多页签 xlsx 生成器（与 test-pack.mjs 同款：stored 不压缩 + inlineStr）=====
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

const main = async () => {
  console.log('其他收入：卖废料 / 房租 / 补贴 / 客户另付的税点')
  const su = await call('POST', '/auth/setup', { key: KEY })
  if (su.status >= 500) throw new Error('设口令失败：' + JSON.stringify(su.d))

  const cash0 = num0((await call('GET', '/accounts')).d.total_balance)
  const ar0 = num0((await call('GET', '/ar-summary')).d.open_amount)
  const tax0 = num0((await call('GET', '/tax-summary')).d.tax_in)

  // 1 记一笔废料收入
  const r1 = await call('POST', '/incomes', { amount: 300, category: '废料', party: '废品站' + TAG, remark: '卖废铁', confirm_dup: true })
  eq('记其他收入 300 返回 200', r1.status, 200)
  ok('返回带 id（记错了要靠它撤）', num0(r1.d.id) > 0)
  ok('不是税点', r1.d.is_tax === false)

  // 2 同一天同额同分类：拦一次，确认后能再记
  const dupAmt = 1000 + (Date.now() % 800)
  const d1 = await call('POST', '/incomes', { amount: dupAmt, category: '租金', party: '租客' + TAG })
  eq('第一笔记上了', d1.status, 200)
  const d2 = await call('POST', '/incomes', { amount: dupAmt, category: '租金', party: '租客' + TAG })
  eq('同天同额同分类再记 → 409', d2.status, 409)
  ok('409 带 dup 标记（前端据此问「确认再记一次吗」）', d2.d && d2.d.dup === true)
  const d3 = await call('POST', '/incomes', { amount: dupAmt, category: '租金', party: '租客' + TAG, confirm_dup: true })
  eq('确认后能再记', d3.status, 200)

  // 3 税点 = 客户另外付的税，要进税费台账
  const r3 = await call('POST', '/incomes', { amount: 800, category: '税点', party: '华远' + TAG, remark: '客户另付税点', confirm_dup: true })
  eq('记税点 800', r3.status, 200)
  ok('税点走 tax_ar（is_tax=true）', r3.d.is_tax === true)
  const tax1 = num0((await call('GET', '/tax-summary')).d.tax_in)
  near('税费台账「另外收到的税」增加 800', tax1 - tax0, 800)

  // 4 校验
  eq('负数金额 400', (await call('POST', '/incomes', { amount: -50, category: '废料' })).status, 400)
  eq('非数字金额 400', (await call('POST', '/incomes', { amount: 'abc', category: '废料' })).status, 400)
  eq('金额 0 400', (await call('POST', '/incomes', { amount: 0, category: '废料' })).status, 400)
  const fut = await call('POST', '/incomes', { amount: 100, category: '补贴', date: '2091-03-31' })
  eq('未来日期 400', fut.status, 400)
  ok('未来日期带 code=bad_date', fut.d && fut.d.code === 'bad_date')

  // 5 口径：现金/到手增加，应收一分不动
  const cash1 = num0((await call('GET', '/accounts')).d.total_balance)
  const ar1 = num0((await call('GET', '/ar-summary')).d.open_amount)
  const added = 300 + dupAmt * 2 + 800
  near('现金余额增加 ' + added, cash1 - cash0, added)
  near('应收没动（收入不是货款）', ar1 - ar0, 0)
  const kpi = await call('GET', '/kpi')
  ok('本月收款里有这笔钱', num0(kpi.d.cash_in) >= added)

  // 6 列表
  const L = await call('GET', '/incomes')
  eq('列表返回 200', L.status, 200)
  ok('列表里有刚记的废料', (L.d.rows || []).some((x) => x.category === '废料' && num0(x.amount) === 300))
  ok('列表带分类候选（含税点）', Array.isArray(L.d.cats) && L.d.cats.indexOf('税点') >= 0)
  ok('列表合计 = 明细相加', Math.abs(num0(L.d.total) - (L.d.rows || []).reduce((s, x) => s + num0(x.amount), 0)) < 0.01)
  ok('有文字摘要（小程序直接显示这句）', typeof L.d.text === 'string' && L.d.text.length > 4)

  // 7 记错了能撤
  const del = await call('DELETE', '/incomes/' + r1.d.id)
  eq('删掉那笔废料', del.status, 200)
  const L2 = await call('GET', '/incomes')
  ok('删完列表里没有它了', !(L2.d.rows || []).some((x) => num0(x.id) === num0(r1.d.id)))
  eq('删不存在的 404', (await call('DELETE', '/incomes/999999')).status, 404)

  // 8 粘贴入账（空格分隔）+ 同一天再粘一次不重复
  const P1 = 2000 + (Date.now() % 300)
  const P2 = 11 + (Date.now() % 9)
  const paste = `补贴 ${P1} 政府${TAG}\n利息 ${P2}`
  const pr = await call('POST', '/import-rows', { type: 'other_in', text: paste })
  eq('粘贴入账 2 行', pr.status, 200)
  eq('粘进去 2 笔', num0(pr.d.imported), 2)
  const again = await call('POST', '/import', { type: 'other_in', text: `${P1},补贴,政府${TAG}\n${P2},利息` })
  eq('同一天再粘一次不重复', num0(again.d.imported), 0)
  eq('被认成重复 2 笔', num0(again.d.dup_count), 2)

  // 9 整包导入：日常台账里的「其他收入」页
  const pack = mkPack([
    { name: '说明', rows: [['日常台账模板 —— 怎么用']] },
    { name: '其他收入', rows: [['金额', '分类', '来源(可空)', '备注(可空)', '日期(可空)'], [520, '租金', '租客' + TAG, '厂房转租', ''], [88, '利息', '', '银行结息', '']] }
  ])
  const dry = await call('POST', '/import-pack', { b64: pack, dry: true })
  eq('整包预览 200', dry.status, 200)
  const sh0 = (dry.d.sheets || []).find((x) => x.sheet === '其他收入') || {}
  eq('「其他收入」页认成 other_in', sh0.type, 'other_in')
  eq('预览认出 2 行', num0(sh0.count), 2)
  const cashPack0 = num0((await call('GET', '/accounts')).d.total_balance)
  const real = await call('POST', '/import-pack', { b64: pack })
  eq('整包真导 200', real.status, 200)
  eq('导进 2 行', num0(real.d.total_imported), 2)
  const cash2 = num0((await call('GET', '/accounts')).d.total_balance)
  near('整包导完现金增加 608', cash2 - cashPack0, 608)

  // 10 整批撤回
  const logs = await call('GET', '/import-log?limit=10')
  const mine = (logs.d.rows || []).find((x) => String(x.type) === 'other_in' && num0(x.undone) === 0)
  ok('导入记录里能认出这批其他收入', !!mine)
  if (mine) {
    ok('这一批可以整批撤回', mine.can_undo === true)
    const un = await call('POST', '/import-undo/' + mine.id)
    eq('撤回 200', un.status, 200)
    eq('撤回 2 笔', num0(un.d.deleted), 2)
    const cash3 = num0((await call('GET', '/accounts')).d.total_balance)
    near('撤回后现金回到原数', cash3 - cashPack0, 0)
  }

  // 11 下载的日常台账模板里要有这一页
  const tpl = await call('GET', '/import-template-xlsx?type=daily')
  eq('日常台账模板能下载', tpl.status, 200)
  ok('模板里带「其他收入」页签名（读 b64 里的 workbook.xml）', String(tpl.d.b64 || '').length > 0 && Buffer.from(String(tpl.d.b64), 'base64').toString('latin1').indexOf('其他收入') >= 0)

  console.log(`\n通过 ${pass} / ${pass + bad.length}`)
  if (bad.length) { console.log('失败：'); for (const b of bad) console.log('  - ' + b) }
  process.exit(bad.length ? 1 : 0)
}
main().catch((e) => { console.error('崩了：', e); process.exit(1) })
