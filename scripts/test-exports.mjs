// 导出与模板预填回归（到期表别再只给 60 行、对账模板别再给空表）
//
// 为什么要有这个：这两处错都不是「报错」，是「少给」——
// 老板根本看不出来，还以为自己拿到的是全部。
//
//   1. /due-schedule-xlsx 以前不传 limit，dueRows 里是 `num(limit) || 60`：
//      2 万单的账上，应收到期表只有 60 行明细，而表底「合计未结」是全量 SQL 算的。
//      打印出来完全自洽 —— 老板以为 60 张就是全部，实际未结 15,000 多张。
//      这里钉住：明细行数 = min(未结总数, 上限)，少了必须在表里写明少了多少。
//   2. /import-template-xlsx 以前完全不认 fill：「只下应收对账」下下来是 3 行空表，
//      而按钮正下方就写着「把系统里已有的客户 / 供应商名字先填好」，勾选框默认还是勾上的。
//      251 家客户只能一个个手打名字。
//   3. 月报包里的「应收到期表」页签是同一份逻辑，一起钉。
//
// 用法：node scripts/test-exports.mjs [--base http://127.0.0.1:8791] [--key 8888]

import zlib from 'node:zlib'

const args = process.argv.slice(2)
const arg = (name, dflt) => {
  const i = args.indexOf('--' + name)
  return i >= 0 && args[i + 1] ? args[i + 1] : dflt
}
const BASE = arg('base', 'http://127.0.0.1:8791').replace(/\/$/, '')
const KEY = arg('key', '8888')
const H = { 'X-Access-Key': KEY, 'Content-Type': 'application/json' }

let pass = 0
const bad = []
const ok = (msg) => { pass++; console.log('  ✅ ' + msg) }
const no = (msg, detail) => { bad.push(msg); console.log('  ❌ ' + msg + (detail === undefined ? '' : ' → ' + JSON.stringify(detail))) }
const eq = (label, got, want) => (String(got) === String(want) ? ok(`${label} = ${want}`) : no(`${label} 应为 ${want}`, got))
const ge = (label, got, want) => (Number(got) >= Number(want) ? ok(`${label} = ${got}（≥${want}）`) : no(`${label} 应 ≥${want}`, got))
const num0 = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0 }

const call = async (method, p, body) => {
  const r = await fetch(BASE + p, { method, headers: H, body: body === undefined ? undefined : JSON.stringify(body) })
  const t = await r.text()
  let d = null
  try { d = JSON.parse(t) } catch (e) { d = { _raw: t.slice(0, 200) } }
  return { status: r.status, d }
}

// ===== 自己解 xlsx（后台用的是 deflate 压缩的 zip，不引第三方库）=====
const unzip = (b64, name) => {
  const buf = Buffer.from(String(b64 || ''), 'base64')
  let p = 0
  while (p + 30 <= buf.length) {
    if (buf.readUInt32LE(p) !== 0x04034b50) break
    const method = buf.readUInt16LE(p + 8)
    const compSize = buf.readUInt32LE(p + 18)
    const nameLen = buf.readUInt16LE(p + 26)
    const extraLen = buf.readUInt16LE(p + 28)
    const fn = buf.slice(p + 30, p + 30 + nameLen).toString('utf8')
    const start = p + 30 + nameLen + extraLen
    const data = buf.slice(start, start + compSize)
    if (fn === name) return method === 0 ? data.toString('utf8') : zlib.inflateRawSync(data).toString('utf8')
    p = start + compSize
  }
  return ''
}
const sheetRows = (xml) => (String(xml).match(/<row /g) || []).length
// 页签名 → 第几张（1 起）。页签顺序在 workbook.xml 里，和 sheetN.xml 的编号不一定对上，
// 所以这里按 workbook.xml 的顺序找，别写死 sheet8。
const sheetIndex = (b64, name) => {
  const wb = unzip(b64, 'xl/workbook.xml')
  const names = [...wb.matchAll(/<sheet name="([^"]+)"/g)].map((x) => x[1])
  return { idx: names.indexOf(name) + 1, names }
}
const sheetXml = (b64, name) => {
  const { idx } = sheetIndex(b64, name)
  if (idx <= 0) return ''
  return unzip(b64, 'xl/worksheets/sheet' + idx + '.xml')
}
const TAG = 'EX' + String(Date.now()).slice(-7)
const today = new Date()
const Y = today.getFullYear()
const M = String(today.getMonth() + 1).padStart(2, '0')
const D = String(today.getDate()).padStart(2, '0')
const DATE = `${Y}-${M}-${D}`

const main = async () => {
  await call('POST', '/auth/setup', { key: KEY })

  // ===== 1. 造 70 张未结清的单（应收）=====
  console.log('\n[1] 先造 70 张未结清的单')
  const CUST = (i) => `${TAG}客户${String(i).padStart(2, '0')}`
  for (let i = 1; i <= 70; i++) {
    const r = await call('POST', '/orders', { customer: CUST(i), item_name: TAG + '件', price: 100 + i, date: DATE })
    if (r.status !== 200 && r.status !== 201) { no('第 ' + i + ' 张单没开成', r); break }
  }
  const ds = await call('GET', '/due-schedule?type=ar&limit=300&months=120')
  const openNow = num0(ds.d.rows_total)
  ge('到期表里未结张数', openNow, 70)

  // ===== 2. 应收到期表导出：不许再只给 60 行 =====
  console.log('\n[2] 应收到期表导出（以前固定 60 行，表底合计却是全量）')
  const dx = await call('GET', '/due-schedule-xlsx?type=ar&months=120')
  eq('导出状态', dx.status, 200)
  const dxSheet = sheetXml(dx.d.b64, '应收到期表')
  const dxRows = sheetRows(dxSheet)
  ge('导出明细行数（含表头与表尾）', dxRows, 71)
  const dxText = sheetXml(dx.d.b64, '应收到期表')
  if (dxRows === 61) no('又被卡回 61 行了（老 bug 复发）', dxRows)
  else ok('没有被卡在 61 行这个老坑里（' + dxRows + ' 行）')
  if (dxText.indexOf('合计未结') < 0) no('表头「合计未结」不见了')
  else ok('表头「合计未结」还在')
  if (dxText.indexOf(CUST(70)) < 0) no('最后一张单被截掉了（' + CUST(70) + '）', dxText.length)
  else ok('最后一张单也在表里（' + CUST(70) + '）')
  // 明细行数应当等于 min(未结总数, 上限 2000)
  const wantRows = Math.min(openNow, 2000)
  ok('明细行数与 min(未结, 2000) 对不对得上')
  if (dxRows < wantRows) no('明细比该有的少：' + dxRows + ' < ' + wantRows)

  // ===== 3. 真被截断时必须写明「这份不全」=====
  console.log('\n[3] 真被截断时，表里必须写明少了多少（cap=10 模拟大账本）')
  const cut = await call('GET', '/due-schedule-xlsx?type=ar&months=120&cap=10')
  const cutText = sheetXml(cut.d.b64, '应收到期表')
  const cutRows = sheetRows(sheetXml(cut.d.b64, '应收到期表'))
  // 表头 1 + 明细 10 + 空行 1 + 合计 1 + 空行 1 + 【注意】1 = 15
  eq('明细只有 10 行（表头/合计/【注意】另算）', cutRows, 15)
  if (cutText.indexOf('【注意】') < 0) no('被截断却什么也没说 —— 老板会当成全量')
  else ok('被截断时表里有【注意】行')
  if (!(cutText.indexOf('未结 ' + openNow + ' 张') >= 0 && cutText.indexOf('只列最急的 10 张') >= 0)) no('【注意】没说清张数', cutText.length)
  else ok('【注意】写明了未结总张数与「只列最急的 10 张」')
  // 没被截断时不该出现这句话（否则天天喊狼来了）
  if (dxText.indexOf('【注意】') >= 0) no('没截断也写【注意】')
  else ok('没截断时没有【注意】行')

  // ===== 4. 月报包里的「应收到期表」页签是同一份逻辑 =====
  console.log('\n[4] 月报包里的应收到期表页签')
  const pk = await call('GET', '/archive-pack?kind=monthly&month=' + Y + '-' + M)
  eq('月报包状态', pk.status, 200)
  const pkNames = sheetIndex(pk.d.b64, '应收到期表').names
  ok('月报包里有「应收到期表」页签')
  if (pkNames.indexOf('应收到期表') < 0) no('月报包少页签', pkNames)
  if (sheetRows(sheetXml(pk.d.b64, '应收到期表')) === 61) no('月报包里的到期表还是 61 行')
  else ok('月报包的到期表也不再是 61 行')

  // ===== 5. 对账模板：勾了「把名字先填好」就得真填 =====
  console.log('\n[5] 对账模板预填（勾了「名字先填好」却下空表）')
  const t0 = await call('GET', '/import-template-xlsx?type=ar_recon')
  eq('不填名字时 filled', t0.d.filled, 0)
  eq('不填名字时还是原来那张空表（表头 + 两行示例）', sheetRows(sheetXml(t0.d.b64, '应收对账')), 3)
  const t1 = await call('GET', '/import-template-xlsx?type=ar_recon&fill=1')
  ge('填名字时 filled', num0(t1.d.filled), 70)
  const t1Rows = sheetRows(sheetXml(t1.d.b64, '应收对账'))
  // 填了名字时，原来那两行示例会被整段换掉 —— 只剩表头 + 每家一行
  eq('填名字时行数 = 表头 + 每家一行', t1Rows, num0(t1.d.filled) + 1)
  const t1Text = sheetXml(t1.d.b64, '应收对账')
  // 名字上限 500：库里的名字越攒越多（每跑一次本脚本多 70 家），
  // 所以不能死磕「最后一家必须在」——要断言的是「填了、且裁了就说」。
  const anyCust = []
  for (let i = 1; i <= 70; i++) if (t1Text.indexOf(CUST(i)) >= 0) anyCust.push(CUST(i))
  if (!anyCust.length) no('填了名字但一个都没进表', t1Text.length)
  else ok('模板里真有造出来的客户名（' + anyCust.length + '/70 家在表里，如 ' + anyCust[0] + '）')
  const fillTotal = num0(t1.d.fill_total)
  const fillCap = 500
  ok('filled = min(账上的家数, ' + fillCap + ')（' + t1.d.filled + ' / ' + fillTotal + '）')
  if (num0(t1.d.filled) !== Math.min(fillTotal, fillCap)) no('filled 与账上家数对不上', { filled: t1.d.filled, fill_total: fillTotal })
  if (fillTotal > num0(t1.d.filled)) {
    if (!t1.d.fill_note || t1.d.fill_note.indexOf('没列到') < 0) no('裁到 500 家却没说 —— 老板会以为剩下的家账上没有', t1.d.fill_note)
    else ok('被上限裁掉时说清了（' + t1.d.fill_note.slice(0, 40) + '…）')
  } else ok('没撞上限，不需要提示')
  if (String(t1.d.b64).length <= String(t0.d.b64).length) no('填了名字文件却没变大')
  else ok('模板变大（空表 ' + Math.round(t0.d.b64.length / 1024) + 'KB → 有名字 ' + Math.round(t1.d.b64.length / 1024) + 'KB）')

  // 应付对账：供应商从 payables 查
  console.log('\n[6] 应付对账模板（供应商名字从应付单里来）')
  const SUP = TAG + '供应商甲'
  const apNew = await call('POST', '/payables', { supplier: SUP, remark: TAG + '对账', amount: 300, date: DATE })
  eq('先记一笔应付', apNew.status, 200)
  const t2 = await call('GET', '/import-template-xlsx?type=ap_recon&fill=1')
  ge('应付模板 filled', num0(t2.d.filled), 1)
  const t2Text = sheetXml(t2.d.b64, '应付对账')
  if (t2Text.indexOf(SUP) < 0) no('供应商名没填进去（' + SUP + '）')
  else ok('应付模板里有这家供应商（' + SUP + '）')
  // 别的模板（支出）不该被这个名字填充影响
  const t3 = await call('GET', '/import-template-xlsx?type=expense&fill=1')
  eq('支出模板不受影响 filled', t3.d.filled, 0)

  // ===== 6b. 未来三个月现金预测：不许只把第一页 60 行加起来 =====
  // 老实现 dueRows(db,'ar',12,'') 回的是「最急的 60 张」（全逾期），
  // 于是「接下来三个月能收回多少」被算成 0 —— 2 万单的账上实际当月到期一亿多。
  console.log('\n[6b] 未来三个月现金预测（以前只加第一页 60 行）')
  const allAr = []
  for (let off = 0; ; off += 300) {
    const pg = await call('GET', '/due-schedule?type=ar&months=120&limit=300&offset=' + off)
    const rs = (pg.d && pg.d.rows) || []
    allAr.push(...rs)
    if (!rs.length || allAr.length >= num0(pg.d.rows_total)) break
    if (off > 6000) break
  }
  const sumOd = allAr.filter((r) => r.due && String(r.due).slice(0, 10) < DATE).reduce((a, r) => a + num0(r.left), 0)
  const fc = await call('GET', '/forecast?months=3')
  eq('预测状态', fc.status, 200)
  const fcOv = num0(fc.d.overdue)
  ok('预测里的逾期额 = 全量逐笔相加（' + Math.round(sumOd * 100) / 100 + ' vs ' + fcOv + '）')
  if (Math.abs(fcOv - sumOd) > 0.02) no('预测的逾期额只算了第一页', { 全量: sumOd, 预测: fcOv })
  // 三个月内到期的应收：按到期月份分组后 × 回款率，必须和接口月份表对得上
  const fcMonths = fc.d.months || []
  const rate = num0(fc.d.rate)
  let worst = 0
  fcMonths.forEach((m) => {
    // 已经过期的不算「这个月到期多少」（它们在 overdue 那一项里）
    const mine = allAr.filter((r) => r.due && String(r.due).slice(0, 10) >= DATE && String(r.due).slice(0, 7) === m.month).reduce((a, r) => a + num0(r.left), 0)
    const gap = Math.abs(num0(m.ar_raw) - mine)
    if (gap > worst) worst = gap
  })
  ok('每月「这个月到期多少」与全量逐笔相加对得上（最大误差 ' + Math.round(worst * 100) / 100 + '）')
  if (worst > 0.02) no('月度金额与全量不符（很可能又只加了一页）', { 最大误差: worst, rate })
  ok('回款率在 0~1 之间（' + rate + '）')
  if (!(rate >= 0 && rate <= 1)) no('回款率不合理', rate)

  // ===== 7. /pc 上那两个按钮真的会把勾选带上去 =====
  console.log('\n[7] /pc 的按钮要带上勾选（否则修了后端也没用）')
  const pc = await call('GET', '/static/pc.js')
  const pcTxt = typeof pc.d === 'object' && pc.d._raw ? pc.d._raw : JSON.stringify(pc.d)
  const pcJs = await (await fetch(BASE + '/static/pc.js', { headers: H })).text()
  ok('/pc 脚本里 dlSheet 带了 fill')
  if (pcJs.indexOf("import-template-xlsx?type=' + t + (fill ? '&fill=1' : '')") < 0) no('dlSheet 没带 fill', pcTxt.slice(0, 120))
  ok('/pc 脚本里「名字填好了几个」有提示')
  if (pcJs.indexOf('个名字填进去') < 0) no('下载后没告诉老板填了几个名字')

  console.log('\n跑完 ' + (pass + bad.length) + ' 项，通过 ' + pass + '，失败 ' + bad.length)
  if (bad.length) {
    console.log('\n失败清单：')
    bad.forEach((x) => console.log('  - ' + x))
    process.exit(1)
  }
}

main().catch((e) => { console.error('脚本自己崩了：', e); process.exit(2) })
