// 第 26 轮回归：月度「该有没有」体检 + 客户×月矩阵
//   GET /month-audit        五条规则：漏录 / 骤降 / 0 元单 / 同月同额重复 / 逾期仍在开单
//   GET /party-month-matrix 单位 × 12 个月金额矩阵（空格看得见）
//
// 跑法：node scripts/test-audit-matrix.mjs --data /tmp/fa_a4
//       （--data 指服务用的数据目录：0 元单开单接口不让建，只能直接写库造一个反例）
//       node scripts/test-audit-matrix.mjs --base http://127.0.0.1:8787 --key 你的口令
import { harness } from './_harness.mjs'
import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'
import path from 'node:path'

const h = harness({ tag: 'am' })
const { ok, no, yes, eq, get, post, finish, TAG, MONTH } = h

const dataArg = (() => {
  const i = process.argv.indexOf('--data')
  return i > 0 ? process.argv[i + 1] : ''
})()

const back = (ym, n) => {
  let y = Number(ym.slice(0, 4))
  let m = Number(ym.slice(5, 7))
  for (let i = 0; i < n; i++) { m -= 1; if (m <= 0) { m = 12; y -= 1 } }
  return y + '-' + String(m).padStart(2, '0')
}
const P1 = back(MONTH, 1)
const P2 = back(MONTH, 2)
const P3 = back(MONTH, 3)
const YEAR = MONTH.slice(0, 4)
const day = (ym, d) => ym + '-' + String(d).padStart(2, '0')

// 名字不带数字（带数字会被导入解析当成金额）
const A = '甲稳定客户' + TAG      // 四个月都正常 → 不该被点名
const B = '乙漏录客户' + TAG      // 前两个月有，本月 0 → 漏录
const C = '丙骤降客户' + TAG      // 上月 20000，本月 3000 → 骤降
const D = '丁零元客户' + TAG      // 本月 0 元单 → 0 元单
const E = '戊重复客户' + TAG      // 本月两张同额 6600 → 重复
const F = '己欠久客户' + TAG      // 三个月前欠 9000 未付，本月又开 4000 → 逾期仍在开单
const G = '庚新客户' + TAG        // 只有本月 → 不该被点名
const H = '辛月底客户' + TAG      // 每月 25 号才开单 → 月中之前不许报「漏录」

const add = async (name, ym, price, extra) => {
  const r = await post('/orders', Object.assign({ customer: name, item_name: '测试件', price: price, date: day(ym, 15) }, extra || {}))
  return r
}

console.log('\n=== 造数据（往前 ' + P3 + ' / ' + P2 + ' / ' + P1 + '，本月 ' + MONTH + '）===')
// 甲只造最近 2 个月 + 本月：老过 90 天的单会被「逾期仍在开单」抓到（那是对的），
// 拿它当「正常客户」样本会误判成测试失败
yes('甲 09 月 5200', (await add(A, P2, 5200)).status === 200)
yes('甲 10 月 5100', (await add(A, P1, 5100)).status === 200)
yes('甲 11 月 5000', (await add(A, MONTH, 5000)).status === 200)
// 第 59 轮：乙的单改成每月 1 号 —— 月初漏录规则现在是「按每家自己的开单日算」，
// 一家 1 号就开单的客户，4 号还没单才叫可疑；单子放 15 号的话，这个断言只有每月 18 号
// 以后才跑得到，等于大半时间不测。
yes('乙 09 月 8000（每月 1 号开单）', (await add(B, P2, 8000, { date: day(P2, 1) })).status === 200)
yes('乙 10 月 8000（每月 1 号开单）', (await add(B, P1, 8000, { date: day(P1, 1) })).status === 200)
// 辛：每月 25 号才开单的客户。月中之前「本月还没单」是正常的，不许报漏录。
yes('辛 10 月 3000（每月 25 号开单）', (await add(H, P1, 3000, { date: day(P1, 25) })).status === 200)
yes('丙 10 月 20000', (await add(C, P1, 20000)).status === 200)
yes('丙 11 月 3000', (await add(C, MONTH, 3000)).status === 200)
// 第 33 轮：第二张必须带 confirm_dup —— 「同一客户同金额 2 分钟内再记一张」是
// **故意**的防连点拦截（409 dup_soon）。以前这个测试只在月中之后跑才碰不到它
// （单子的 created_at = 本月 15 号，早于 now-120s），月初跑就会红。
yes('戊 11 月 6600（第一张）', (await add(E, MONTH, 6600)).status === 200)
yes('戊 11 月 6600（第二张）', (await add(E, MONTH, 6600, { confirm_dup: true })).status === 200)
// 同理：拿「三个月前」当「逾期超 90 天」的样本，月初跑只有 77 天，抓不到。
// 往后挪一个月，任何一天跑都稳稳超过 90 天。
const f1 = await add(F, back(MONTH, 4), 9000)
yes('己 三个月前 9000 未付', f1.status === 200)
yes('己 11 月又开 4000', (await add(F, MONTH, 4000)).status === 200)
yes('庚 11 月 2000（新客户）', (await add(G, MONTH, 2000)).status === 200)

// 0 元单：开单接口不建（单价必须 > 0），只能直接写库造反例
if (dataArg) {
  const file = path.join(dataArg, 'book1.db')
  if (fs.existsSync(file)) {
    const db = new DatabaseSync(file)
    db.prepare("INSERT INTO orders (customer,item_name,price,status,paid,created_at,month) VALUES (?,?,?,?,?,?,?)")
      .run(D, '零元测试件', 0, 0, 0, day(MONTH, 20) + 'T09:00:00.000Z', MONTH)
    db.close()
    yes('丁 11 月 0 元单已写库', true)
  } else {
    no('数据目录里没有 book1.db：' + file)
  }
} else {
  console.log('（没给 --data，跳过 0 元单造数，第 ③ 条规则只验不报错）')
}

console.log('\n=== ① 月度体检 /month-audit ===')
const au = await get('/month-audit?type=ar&month=' + MONTH)
yes('接口 200 且 ok', au.status === 200 && au.d && au.d.ok, au)
const items = (au.d && au.d.items) || []
const kinds = items.map((x) => x.kind)
const at = (kind, party) => items.find((x) => x.kind === kind && x.party === party)
eq('月份回显', au.d && au.d.month, MONTH)
eq('前三个月回显', JSON.stringify(au.d && au.d.prev_months), JSON.stringify([P3, P2, P1]))
// 第 52 轮：月初 1~3 号，/month-audit 把「本月还没开单」合成一条提示（实测 2 万单的库上
// 12 月 1 号会报 191 家「一张单都没有」，手机上 5 万像素，全是假警报）。
// 所以这几天「漏录」不再逐家报，改验那条汇总。
const DOM = new Date().getDate()
if (DOM <= 3) {
  console.log('  ⏭ 跳过「漏录」两条：今天 ' + MONTH + '-' + DOM + '，乙是每月 1 号开单的，宽限 3 天，4 号才报（这是设计）')
  yes('月初给一条汇总提示', !!at('early', ''), items.filter((x) => x.kind === 'early'))
  yes('汇总提示不算「留意」', (au.d && au.d.counts && au.d.counts.ok) >= 1)
} else {
  yes('抓到「漏录」', kinds.includes('missing'))
  yes('漏录点的是乙', !!at('missing', B), items.filter((x) => x.kind === 'missing'))
  yes('漏录语气包含「一张单都没有」', !!at('missing', B) && /一张单都没有/.test(at('missing', B).text))
  // 第 59 轮：漏录要按每家自己的开单日算，不能光看「上月同期开过单」——
  // 一家一个月做两三单，落进月初几天的概率本来就有一两成，那样会冤枉人。
  yes('漏录说清「他平时每月几号开单」', !!at('missing', B) && /他平时每月 1 号前后就开单了/.test(at('missing', B).text), at('missing', B))
}
// 第 59 轮：每月 25 号才开单的客户，月中之前不许报漏录（今天 3 号/十几号都算正常）
if (DOM < 28) {
  yes('月底才开单的客户现在不报漏录', !at('missing', H), items.filter((x) => x.kind === 'missing' && x.party === H))
} else {
  console.log('  ⏭ 跳过「月底客户不报」：今天 ' + DOM + ' 号，已经过了辛的开单日 + 宽限，该报了')
}
// 第 38 轮：产品上改成了「月初不判骤降」—— 本月才过 1 天就说人家少了一半是瞎猜，
// /month-audit 现在按进度折算（fraction = 已过天数/本月天数，最少 0.03）。
// 所以每月 1–4 号这组断言没法成立，跟本地 shim 那几条一样跳过并打印原因。
if (DOM >= 5) {
  yes('抓到「骤降」', !!at('drop', C))
  yes('骤降带上前三个月均值', !!at('drop', C) && at('drop', C).prev > 0)
} else {
  console.log('  ⏭ 跳过「骤降」两条：今天 ' + MONTH + '-' + DOM + '，本月才过 ' + DOM + ' 天，/month-audit 按进度折算后不判骤降（这是设计，不是漏测）')
}
yes('抓到「同月同额重复」', !!at('dupe', E))
yes('重复文案里金额是 6600', !!at('dupe', E) && /6,600/.test(at('dupe', E).text), at('dupe', E))
yes('抓到「逾期仍在开单」', !!at('overdue', F))
yes('逾期文案带 90 天', !!at('overdue', F) && /90 天/.test(at('overdue', F).text))
if (dataArg) yes('抓到「0 元单」', !!at('zero', D))
const textAll = items.map((x) => x.text).join(' ')
yes('正常客户甲没被点名', !textAll.includes(A), textAll.slice(0, 200))
yes('新客户庚没被点名', !textAll.includes(G))
// 月初 1~3 号没有 bad 项（「本月还没开单」合成了一条 ok 提示），那时验「bad 在前」没意义
yes('要立刻看的排在最前', items.length === 0 || DOM <= 3 || items[0].tone === 'bad')
yes('条数统计与清单一致', au.d.counts.total === items.length)
// 第 52 轮：counts 多了一档 ok（月初那条汇总提示不算「留意」），三档相加才等于 total
yes('bad + warn + ok = total', au.d.counts.bad + au.d.counts.warn + (au.d.counts.ok || 0) === au.d.counts.total)
yes('summary 里带月份', new RegExp(MONTH).test(au.d.summary || ''))

console.log('\n=== ② 客户×月矩阵 /party-month-matrix ===')
const mx = await get('/party-month-matrix?type=ar&year=' + YEAR)
yes('接口 200 且 ok', mx.status === 200 && mx.d && mx.d.ok, mx)
eq('12 个月', (mx.d.months || []).length, 12)
eq('年份回显', mx.d.year, YEAR)
const rowA = (mx.d.rows || []).find((r) => r.party === A)
const rowB = (mx.d.rows || []).find((r) => r.party === B)
yes('矩阵里有甲', !!rowA)
eq('甲全年合计 15300', rowA && rowA.total, 15300)
eq('甲空 9 格（12 - 3）', rowA && rowA.blank, 9)
// 第 45 轮：接口把冗余的 m 去掉了（每行 12 个格子就是 12 个月，按位置对应），
// 这里改成「先找这个月在全年的位置，再按位置取格子」。
const MXMONTHS = mx.d.months || []
const cellOf = (row, ym) => {
  const i = MXMONTHS.indexOf(ym)
  return i >= 0 ? (row.cells || [])[i] : undefined
}
eq('甲 ' + P2 + ' 金额', cellOf(rowA, P2).amt, 5200)
eq('甲 ' + MONTH + ' 金额', cellOf(rowA, MONTH).amt, 5000)
eq('乙空 10 格', rowB && rowB.blank, 10)
const sumTotals = (mx.d.rows || []).reduce((a, r) => a + r.total, 0)
yes('各家合计之和 = 总计', Math.abs(sumTotals - mx.d.totals.grand) < 0.01, sumTotals + ' vs ' + mx.d.totals.grand)
const sumMonths = (mx.d.totals.months || []).reduce((a, x) => a + x, 0)
yes('每月合计之和 = 总计', Math.abs(sumMonths - mx.d.totals.grand) < 0.01)
eq('家数回显', mx.d.totals.parties, (mx.d.rows || []).length)
yes('按金额从大到小排', (mx.d.rows || []).length < 2 || mx.d.rows[0].total >= mx.d.rows[1].total)
yes('空着的月份能被认出来（amt 为 0）', (rowA.cells || []).filter((c) => !(c.amt > 0)).length === 9)
yes('summary 带年份与家数', new RegExp(YEAR).test(mx.d.summary || '') && /家客户/.test(mx.d.summary || ''), mx.d.summary)

console.log('\n=== ③ 空月份不炸 ===')
const empty = await get('/month-audit?type=ar&month=2019-03')
yes('很久以前的月份也能跑', empty.status === 200 && empty.d && empty.d.ok)
eq('那会儿一条单都没有 → 0 条', (empty.d.items || []).length, 0)
yes('空月份 summary 说明没发现问题', /没发现问题/.test(empty.d.summary || ''), empty.d.summary)
const bad = await get('/month-audit?type=ar&month=2026-13')
yes('乱填月份回落到本月，不报错', bad.status === 200 && bad.d && bad.d.ok)
const mxEmpty = await get('/party-month-matrix?type=ar&year=2019')
yes('空年份矩阵也能跑', mxEmpty.status === 200 && mxEmpty.d && mxEmpty.d.ok)
eq('空年份 0 行', (mxEmpty.d.rows || []).length, 0)

finish('月度体检 + 客户×月矩阵')
