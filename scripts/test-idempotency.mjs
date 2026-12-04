// 第 68 轮 P0-2：入口幂等闸门
//
// 为什么要这个测试：
//   208 条写路由里原来只有 26 条自己调了 opClaim。剩下 182 条（记借款、记固定支出、
//   批量补到期日、从订单开票、改单……）在弱网重发 / 手机连点两下 / 微信退出再进再点
//   的时候都会记两笔，两次都提示成功，账上看不出哪笔是多的。
//   现在的做法是在 worker 入口统一挡：只要请求带 client_id，就按「client_id + 方法 + 路径」
//   占一次坑。这条测试守三件容易改坏的事：
//     ① 同一个 client_id 重发同一个接口 → 第二笔不落库，且回的是「记过了」不是报错；
//     ② **失败的那次必须把坑放掉** —— 否则「填错 → 改对再点一次」会被当成重复，
//        用户以为系统坏了，这笔永远记不上（这才是最要命的）；
//     ③ 不带 client_id 的老脚本 / 老版本小程序照常能写（不能因为加了闸门就全挂）。
//
// 用法：node scripts/test-idempotency.mjs [--base http://127.0.0.1:8791] [--key 8888]

const args = process.argv.slice(2)
const arg = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 && args[i + 1] ? args[i + 1] : d }
const BASE = arg('base', 'http://127.0.0.1:8791').replace(/\/$/, '')
const KEY = arg('key', '8888')
const H = { 'X-Access-Key': KEY, 'Content-Type': 'application/json', 'User-Agent': 'curl/8' }

let pass = 0
const bad = []
const ok = (m) => { pass++; console.log('  ✅ ' + m) }
const no = (m, d) => { bad.push(m); console.log('  ❌ ' + m + (d === undefined ? '' : ' → ' + JSON.stringify(d).slice(0, 300))) }
const eq = (m, got, want) => (String(got) === String(want) ? ok(m) : no(m, { got, want }))
const num0 = (x) => Number(x || 0)

async function call(method, path, body) {
  const r = await fetch(BASE + path, { method, headers: H, body: body === undefined ? undefined : JSON.stringify(body) })
  const t = await r.text()
  let d = {}
  try { d = JSON.parse(t) } catch (e) { d = { raw: t.slice(0, 200) } }
  return { status: r.status, d, replay: r.headers.get('x-idempotent-replay') }
}
const get = (p) => call('GET', p)

async function main() {
  await call('POST', '/auth/setup', { key: KEY })
  const TAG = 'IDEM' + Date.now().toString(36).slice(-4)

  // ── ① 一个原本没有 opClaim 的接口：/quotes（记报价）──
  // 不用 /fixed：它要求「本月没结账」，而 run-all 会把今年各月逐个锁死。
  const qList = async () => ((await get('/quotes')).d.rows || [])
  {
    const before = (await qList()).length
    const cid = 'test-quote-' + Date.now()
    const body = { party: TAG + '客户', item: '支架', qty: 10, price: 500, cost: 300 }
    const r1 = await call('POST', '/quotes', { ...body, client_id: cid })
    eq('① 第一次记报价 → 200', r1.status, 200)
    const r2 = await call('POST', '/quotes', { ...body, client_id: cid })
    eq('① 同 client_id 重发 → 200（不是 5xx）', r2.status, 200)
    eq('① 重发的响应标明是重放', r2.replay, '1')
    eq('① 重发的 body 里 dup_ok', (r2.d || {}).dup_ok, true)
    const after = (await qList()).filter((x) => String(x.party || '') === TAG + '客户')
    eq('① 库里只有 1 条（不是 2 条）', after.length, 1)
    eq('① 条数没变（前后差 1）', (await qList()).length, before + 1)
  }

  // ── ② 失败必须放坑：先发一个必失败的（数量是字），再拿同一个 client_id 发对的 ──
  {
    const cid = 'test-retry-' + Date.now()
    const good = { lender: TAG + 'R行', principal: 5000, start_date: '2027-03-01' }
    const dList = async () => ((await get('/debts')).d.debts || []).filter((x) => x.lender === TAG + 'R行')
    const r1 = await call('POST', '/debts', { ...good, principal: 'abc', client_id: cid })
    eq('② 本金填字 → 400', r1.status, 400)
    const r2 = await call('POST', '/debts', { ...good, client_id: cid })
    eq('② 同一个 client_id 改对再发 → 200（坑已放掉）', r2.status, 200)
    eq('② 这次不是重放', r2.replay, null)
    eq('② 真记上了 1 笔', (await dList()).length, 1)
    const r3 = await call('POST', '/debts', { ...good, client_id: cid })
    eq('② 成功后再重发 → 重放（说明这时坑该留着）', r3.replay, '1')
    eq('② 仍然只有 1 笔', (await dList()).length, 1)
  }

  // ── ③ 不带 client_id 照常能写（老脚本 / 老版本）──
  {
    const body = { party: TAG + 'N客户', item: '喷塑件', qty: 1, price: 300, cost: 100 }
    const r1 = await call('POST', '/quotes', body)
    eq('③ 不带 client_id → 200（老脚本不受影响）', r1.status, 200)
    const r2 = await call('POST', '/quotes', body)
    eq('③ 再来一次也不拦（本来就没有幂等键）', r2.status, 200)
    const rows = (await qList()).filter((x) => String(x.party || '') === TAG + 'N客户')
    eq('③ 记了 2 条（符合预期：没给幂等键就不管）', rows.length, 2)
  }

  // ── ④ 会动钱的接口也要被闸住：/debts（借款）──
  {
    const cid = 'test-debt-' + Date.now()
    const r1 = await call('POST', '/debts', { lender: TAG + '行', principal: 5000, start_date: '2027-03-01', client_id: cid })
    eq('④ 第一次记借款 → 200', r1.status, 200)
    const r2 = await call('POST', '/debts', { lender: TAG + '行', principal: 5000, start_date: '2027-03-01', client_id: cid })
    eq('④ 同 client_id 重发 → 重放', r2.replay, '1')
    const ds = ((await get('/debts')).d.debts || []).filter((x) => x.lender === TAG + '行')
    eq('④ 只有 1 笔借款（不是 2 笔）', ds.length, 1)
  }

  // ── ⑤ 不同接口用同一个 client_id 不能互相误判 ──
  {
    const cid = 'test-cross-' + Date.now()
    const a = await call('POST', '/quotes', { party: TAG + 'X客户', item: 'A', qty: 1, price: 11, cost: 5, client_id: cid })
    const b = await call('POST', '/debts', { lender: TAG + 'X行', principal: 22, start_date: '2027-03-01', client_id: cid })
    eq('⑤ 同一个 client_id 打两个不同接口，第一个 200', a.status, 200)
    eq('⑤ 第二个也不该被判成重复', b.replay, null)
    eq('⑤ 第二个 200', b.status, 200)
  }

  // ── ⑥ GET 不受影响（不会被闸门挡）──
  {
    const r = await get('/kpi')
    eq('⑥ GET 正常 200', r.status, 200)
    eq('⑥ GET 不带重放头', r.replay, null)
  }

  console.log(`\n=== 入口幂等闸门：${pass} 项通过${bad.length ? '，❌ ' + bad.length + ' 项没过' : '，✅ 全过'} ===`)
  if (bad.length) { console.log('失败项：'); bad.forEach((x) => console.log('  · ' + x)); process.exitCode = 1 }
}
main().catch((e) => { console.error('跑崩了：', e); process.exitCode = 1 })
