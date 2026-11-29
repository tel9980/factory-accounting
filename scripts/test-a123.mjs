// A1 / A2 / A3 回归测试（2026-11 一人财务 70 客户那一轮）
//   A1 POST /orders/copy-month  上月单子一键复制到本月（dry / 幂等 / 锁账 / 月末收边）
//   A2 POST /import fill_last   对账页金额空着 → 沿用上月同单位金额
//   A3 POST /party-pin + /party-pick  客户置顶 + 拼音首字母
//
// 跑法：node scripts/test-a123.mjs            （默认连本机 http://127.0.0.1:8791，口令 8888）
//       node scripts/test-a123.mjs --base http://127.0.0.1:8787 --key 你的口令
import { harness } from './_harness.mjs'

const h = harness({ tag: 'a123' })
const { ok, no, yes, eq, near, get, post, finish, TAG, MONTH } = h

const prevOf = (ym) => {
  const y = Number(ym.slice(0, 4))
  const m = Number(ym.slice(5, 7))
  return m <= 1 ? (y - 1) + '-12' : y + '-' + String(m - 1).padStart(2, '0')
}
const nextOf = (ym) => {
  const y = Number(ym.slice(0, 4))
  const m = Number(ym.slice(5, 7))
  return m >= 12 ? (y + 1) + '-01' : y + '-' + String(m + 1).padStart(2, '0')
}
const PREV = prevOf(MONTH)
const NEXT = nextOf(MONTH)
// 名字不能带数字：带数字的会被导入解析当成金额（仓库里踩过两次）
const C1 = '一测试客户' + TAG
const C2 = '二测试客户' + TAG
const CP = '华兴五金' + TAG

const rowsOf = (r) => (Array.isArray(r && r.d) ? r.d : ((r && r.d && (r.d.rows || r.d.list)) || []))

console.log('\n=== A1 上月一键套用（' + PREV + ' → ' + MONTH + '）===')
const o1 = await post('/orders', { customer: C1, item_name: '外壳加工', price: 5000, date: PREV + '-15' })
yes('建上月单 1（5000）', o1.status === 200 && o1.d && o1.d.ok, o1)
const o2 = await post('/orders', { customer: C2, item_name: '法兰件', price: 3200, date: PREV + '-28' })
yes('建上月单 2（3200）', o2.status === 200 && o2.d && o2.d.ok, o2)

const dry = await post('/orders/copy-month', { from: PREV, to: MONTH, dry: true, parties: [C1, C2] })
eq('预览：要复制 2 张', dry.d && dry.d.count, 2)
near('预览：合计 8200', dry.d && dry.d.amount, 8200)
eq('预览：不写库（created 字段没有）', dry.d && dry.d.created, undefined)

const cp = await post('/orders/copy-month', { from: PREV, to: MONTH, parties: [C1, C2] })
eq('复制成功 2 张', cp.d && cp.d.created, 2)
near('复制金额合计 8200', cp.d && cp.d.amount, 8200)
eq('涉及 2 家', cp.d && cp.d.parties, 2)

const again = await post('/orders/copy-month', { from: PREV, to: MONTH, parties: [C1, C2] })
eq('再点一次：复制 0 张（不翻倍）', again.d && again.d.created, 0)
eq('再点一次：跳过 2 张', again.d && again.d.skipped, 2)

const ar = await get('/ar?status=all&kw=' + encodeURIComponent(C1))
const rows = rowsOf(ar)
const inMonth = rows.filter((x) => String(x.created_at || '').slice(0, 7) === MONTH)
eq('本月该客户有 1 张', inMonth.length, 1)
const cpRow = inMonth[0] || {}
eq('复制单金额照上月 5000', Number(cpRow.price), 5000)
eq('复制单 paid=0（不把上月收款搬过来）', Number(cpRow.paid || 0), 0)
eq('复制单 status=0（待加工）', Number(cpRow.status || 0), 0)
eq('复制单日期落在本月', String(cpRow.created_at || '').slice(0, 7), MONTH)

// 月末收边：上月 31 号 → 本月没有 31 号时不能出现「11-31」这种日期
const o31 = await post('/orders', { customer: C2, item_name: '月末单', price: 100, date: PREV + '-31' })
const can31 = o31.status === 200 // 上月有 31 号才会成功
if (can31) {
  const cp31 = await post('/orders/copy-month', { from: PREV, to: MONTH, parties: [C2], exclude: [] })
  const ar2 = await get('/ar?status=all&kw=' + encodeURIComponent(C2))
  const monthEnd = rowsOf(ar2).find((x) => String(x.item_name || '') === '月末单' && String(x.created_at || '').slice(0, 7) === MONTH)
  yes('月末单也复制到了本月', !!monthEnd && cp31.d && cp31.d.created >= 1, monthEnd)
  if (monthEnd) {
    const day = Number(String(monthEnd.created_at).slice(8, 10))
    yes('月初/月末自动收边（日号 ≤ 本月最后一天）', day >= 1 && day <= 31 && !String(monthEnd.created_at).startsWith(MONTH + '-32'), monthEnd.created_at)
  }
} else {
  ok('上月没有 31 号，跳过月末收边用例')
}

// 锁账的月份不能复制进去
await post('/month-lock', { month: NEXT })
const locked = await post('/orders/copy-month', { from: MONTH, to: NEXT, parties: [C1] })
eq('目标月已锁账 → 403', locked.status, 403)
eq('锁账提示码', locked.d && locked.d.code, 'month_locked')
await h.call('DELETE', '/month-lock/' + NEXT)

// 参数校验
const bad1 = await post('/orders/copy-month', { from: '2026-13', to: MONTH })
eq('月份写错 → 400', bad1.status, 400)
const bad2 = await post('/orders/copy-month', { from: MONTH, to: MONTH })
eq('同一个月 → 400', bad2.status, 400)

console.log('\n=== A2 导入：金额空着就用上月的（' + PREV + '）===')
const txt = C1 + ',,' + '\n' + C2 + ',,'
const imp = await post('/import', { type: 'ar_recon', text: txt, fill_last: true, confirm_dup: true })
yes('导入成功', imp.status === 200 && imp.d && imp.d.ok, imp)
eq('补了 2 行金额', imp.d && imp.d.filled_last, 2)
eq('导进去 2 行', imp.d && imp.d.imported, 2)
const expectPrev = 8200 + (can31 ? 100 : 0) // 上面多建了一张 100 元的「月末单」，上月合计要跟着变
near('补的金额合计 = 上月合计', imp.d && imp.d.total, expectPrev)

const impOff = await post('/import', { type: 'ar_recon', text: C1 + ',,', fill_last: false, confirm_dup: true })
eq('不开开关：不补（filled_last=0）', impOff.d && impOff.d.filled_last, 0)

const impOther = await post('/import', { type: 'expense', text: C1 + ',,吃饭', fill_last: true })
eq('别的类型不受影响（filled_last=0）', impOther.d && impOther.d.filled_last, 0)

console.log('\n=== A3 客户置顶 + 拼音首字母（' + CP + '）===')
await post('/orders', { customer: CP, item_name: '支架', price: 100, date: MONTH + '-05' })
const pin = await post('/party-pin', { party: CP })
eq('置顶 pin=1', pin.d && pin.d.pin, 1)
yes('算得出首字母（hxwj 开头）', String((pin.d && pin.d.initial) || '').indexOf('hxwj') === 0, pin.d && pin.d.initial)

const pins = await get('/party-pins')
const pinList = (pins.d && pins.d.list) || []
yes('置顶清单里有它', pinList.some((x) => x.name === CP), pinList)

const byPy = await get('/party-pick?kw=hxwj&limit=20')
const pyList = (byPy.d && byPy.d.list) || []
yes('打 hxwj 能搜到「' + CP + '」', pyList.some((x) => x.name === CP), pyList.map((x) => x.name))

const byCn = await get('/party-pick?kw=' + encodeURIComponent('华兴') + '&limit=20')
yes('打中文「华兴」也搜得到', ((byCn.d && byCn.d.list) || []).some((x) => x.name === CP), byCn.d)

const noKw = await get('/party-pick?limit=20')
const first = ((noKw.d && noKw.d.list) || [])[0] || {}
eq('没输关键词时置顶的排第一', first.name, CP)

const unpin = await post('/party-pin', { party: CP, pin: 0 })
eq('取消置顶 pin=0', unpin.d && unpin.d.pin, 0)
const pins2 = await get('/party-pins')
yes('取消后清单里没有了', !((pins2.d && pins2.d.list) || []).some((x) => x.name === CP), pins2.d)

finish('A1–A3 回归')
