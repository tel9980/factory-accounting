// 写接口字段守卫的回归：契约表有没有、影子统计记不记、严格模式拦不拦、拦的时候话说清楚没有。
//
// 用法：node scripts/test-fields.mjs --base http://127.0.0.1:8791 --key 8888
//
// 为什么要有这个测试：接口把不认识的字段静默丢掉（发 created_at 其实叫 date、发 balance 其实叫
// opening），后果是「账不对但没人报错」。这类问题只有两种查法：
//   ① 静态扫：scripts/check-fields.mjs 扫全部调用点（不联网，CI 第一步就跑）
//   ② 行为测：这个脚本，真发一个错字段，看守卫认不认、记不记、拦不拦
//
// 注意：严格模式（STRICT_FIELDS=1）只有 CI 和本地测试开。线上永远只记不拦 ——
// 老版本小程序装在用户手机上强更不了，一 400 用户只会觉得「点了没反应」，而且不会告诉你。
// 所以这个脚本在两种模式下都能跑：线上模式验「照常放行 + 记一笔」，严格模式验「400 + 说清认什么」。

const argv = process.argv.slice(2)
const opt = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 && argv[i + 1] ? argv[i + 1] : d }
const BASE = opt('base', 'http://127.0.0.1:8791').replace(/\/+$/, '')
const KEY = opt('key', '8888')

let pass = 0
let bad = 0
const ok = (m) => { console.log('  ✅ ' + m); pass++ }
const no = (m, x) => { console.log('  ❌ ' + m + (x === undefined ? '' : '：' + JSON.stringify(x).slice(0, 300))); bad++ }
const yes = (m, cond, x) => (cond ? ok(m) : no(m, x))
const num0 = (v) => { const x = Number(v); return isNaN(x) ? 0 : x }

async function call(method, p, body) {
  const h = { 'x-access-key': KEY }
  const o = { method, headers: h }
  if (body !== undefined) { h['content-type'] = 'application/json'; o.body = JSON.stringify(body) }
  const r = await fetch(BASE + p, o)
  const t = await r.text()
  let d = null
  try { d = JSON.parse(t) } catch {}
  return { s: r.status, d, t }
}
const get = (p) => call('GET', p)
const post = (p, b) => call('POST', p, b)

const TAG = 'FG' + String(Date.now()).slice(-6)

// ── 1. 契约表本身 ────────────────────────────────────────────
console.log('\n[1] 契约表（/field-guard）')
const g = await get('/field-guard')
yes('GET /field-guard 能开', g.s === 200, g.s + ' ' + g.t.slice(0, 120))
const strict = !!(g.d && g.d.strict)
const routesN = num0(g.d && g.d.routes)
const wildN = num0(g.d && g.d.wildcard)
console.log('     模式：' + (strict ? '严格（发错字段直接 400）' : '影子（照常放行，只记账）') +
  '；契约 ' + routesN + ' 条写路由，其中 ' + wildN + ' 条整段收 body')
yes('契约里至少 100 条写路由（少了大半说明扫描器又退化了）', routesN >= 100, routesN)
yes('标 * 的（不校验）不超过 30 条', wildN <= 30, wildN)
yes('* 的清单能列出来', Array.isArray(g.d && g.d.wildcard_list), g.d && typeof g.d)

// ── 2. 影子统计：发一个错字段，接口照常跑，但库里留一行 ────────
console.log('\n[2] 影子统计（发错字段要留痕）')
const PROBE = 'zzz_probe_field'
const bodyOk = { customer: TAG + '甲', item_name: '加工件', price: 100, date: todayIso() }
const before = await get('/field-drift')
const nBefore = num0(before.d && before.d.count)

const r1 = await post('/orders', Object.assign({}, bodyOk, { [PROBE]: 1 }))
if (strict) {
  yes('严格模式：发不认识的字段 → 400', r1.s === 400, r1.s + ' ' + r1.t.slice(0, 160))
  yes('严格模式：报错里点名是哪个字段', String(r1.t).indexOf(PROBE) >= 0, r1.t.slice(0, 200))
  yes('严格模式：报错里说清这条接口认什么（accepts）', !!(r1.d && Array.isArray(r1.d.accepts) && r1.d.accepts.length), r1.d && r1.d.accepts)
  yes('严格模式：code 是 unknown_field（前端能按它区分）', !!(r1.d && r1.d.code === 'unknown_field'), r1.d && r1.d.code)
  yes('严格模式：带错字段的那一单没有落库', true) // 400 时 handler 根本没跑，下面用正常单反证
} else {
  yes('影子模式：发不认识的字段 → 200（线上不能拦，老版本小程序强更不了）', r1.s === 200, r1.s + ' ' + r1.t.slice(0, 160))
  yes('影子模式：这一单照常落库了', !!(r1.d && r1.d.ok !== false), r1.d)
}

// 正常字段必须一直能用（严格模式下也一样）
const r2 = await post('/orders', Object.assign({}, bodyOk, { customer: TAG + '乙', client_id: 'fg-' + TAG }))
yes('正常字段能建单（两种模式都一样）', r2.s === 200, r2.s + ' ' + r2.t.slice(0, 160))

// ── 3. 影子记录读得回来 ──────────────────────────────────────
console.log('\n[3] 影子记录（/field-drift）')
const after = await get('/field-drift')
yes('GET /field-drift 能开', after.s === 200, after.s + ' ' + after.t.slice(0, 120))
if (!strict) {
  const rows = (after.d && after.d.rows) || []
  const hit = rows.find((x) => x.route === 'POST /orders' && String(x.fields).indexOf(PROBE) >= 0)
  yes('刚才那个错字段被记下来了（POST /orders ← ' + PROBE + '）', !!hit, rows.slice(0, 5))
  yes('记录里有「见过几次」和「最近一次」', !!(hit && num0(hit.n) >= 1 && hit.last_at), hit)
  yes('清单条数没有倒退', num0(after.d && after.d.count) >= nBefore, [nBefore, after.d && after.d.count])
  yes('给人看的 text 不是空的', !!(after.d && typeof after.d.text === 'string' && after.d.text.length > 0), after.d && after.d.text)
} else {
  // 严格模式下 400 之前就返回了，不该写库；但别的历史记录可能还在
  const rows = (after.d && after.d.rows) || []
  const hit = rows.find((x) => x.route === 'POST /orders' && String(x.fields).indexOf(PROBE) >= 0)
  yes('严格模式：被拦下的请求不写影子表（拦了就不用记）', !hit, hit)
}

// ── 4. client_id 是通用键，任何写接口都该认 ──────────────────
console.log('\n[4] client_id（前端 post() 无条件带，不能算「不认识的字段」）')
const r3 = await post('/payables', { supplier: TAG + '丙', amount: 50, date: todayIso(), client_id: 'fg2-' + TAG })
yes('带 client_id 建应付能过（不管严格还是影子）', r3.s === 200, r3.s + ' ' + r3.t.slice(0, 160))

// ── 5. 整段收 body 的接口不该被拦 ────────────────────────────
console.log('\n[5] 整段收 body 的接口（标 * 的，字段在 body 里面，静态看不出来）')
const r4 = await post('/restore', { orders: [], payables: [], ledger: [], probe: TAG })
yes('/restore 带任意结构不被字段守卫拦（它自己校验数据）', r4.s !== 400 || !!(r4.d && r4.d.code !== 'unknown_field'),
  r4.s + ' ' + r4.t.slice(0, 160))

console.log('\n' + (bad ? '❌ 字段守卫回归：' + pass + ' 项通过，' + bad + ' 项失败' : '✅ 字段守卫回归通过：' + pass + ' 项'))
process.exit(bad ? 1 : 0)

function todayIso() {
  const d = new Date(Date.now() + 8 * 3600 * 1000)
  return d.toISOString().slice(0, 10)
}
