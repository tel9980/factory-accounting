// 备份加密（第 68 轮 P2-1）回归：备份文本可以设「备份口令」加密。
//
// 为什么要有它：备份的用途是「这台机器、这本账都没了也能回来」，所以密钥不能从账本里的
// 任何东西派生（那些东西跟着账本一起丢），只能让用户自己记住一串「备份口令」。
// 这条链上任何一个环节松一点，都会变成「以为备份安全，其实明文躺在微信聊天记录里」，
// 或者「口令输了但恢复成功，其实恢复的是别的账」—— 两种情况都是事后才发现。
//
// 用法：node scripts/test-backup-enc.mjs --base http://127.0.0.1:8791 --key 8888
const num0 = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0 }

const argv = process.argv.slice(2)
const opt = (n, d) => {
  const i = argv.indexOf('--' + n)
  return i >= 0 && argv[i + 1] ? argv[i + 1] : d
}
const BASE = opt('base', 'http://127.0.0.1:8791').replace(/\/+$/, '')
const IS_LOCAL = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/.test(BASE)
if (!IS_LOCAL && !argv.includes('--yes')) {
  console.error('❌ 目标不是本机（' + BASE + '）：这个脚本会覆盖账本数据。真要跑请加 --yes。')
  process.exit(2)
}
const KEY = opt('key', '8888')
const TAG = '加密备份测' + Math.random().toString(36).slice(2, 6)
const TODAY = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10)
const PASS = 'bk-' + Math.random().toString(36).slice(2, 10)

let pass = 0
const bad = []
const ok = (m) => { pass++; console.log('  ✅ ' + m) }
const no = (m, extra) => { bad.push(m + (extra === undefined ? '' : ' → ' + JSON.stringify(extra))); console.log('  ❌ ' + m + (extra === undefined ? '' : ' → ' + JSON.stringify(extra))) }
const yes = (m, cond, extra) => (cond ? ok(m) : no(m, extra))
const eq = (m, a, b) => yes(m + ' = ' + JSON.stringify(b), JSON.stringify(a) === JSON.stringify(b), { got: a })

async function call(method, path, key, body) {
  const r = await fetch(BASE + path, {
    method,
    headers: Object.assign({ 'x-access-key': key || KEY }, body === undefined ? {} : { 'content-type': 'application/json' }),
    body: body === undefined ? undefined : JSON.stringify(body)
  })
  const t = await r.text()
  let d = null
  try { d = JSON.parse(t) } catch (e) { d = t }
  return { s: r.status, d }
}
const get = (p, key) => call('GET', p, key)
const post = (p, body, key) => call('POST', p, key, body === undefined ? {} : body)

const parseJson = (s) => { try { return JSON.parse(String(s || '')) } catch (e) { return null } }

async function main() {
  console.log(`备份加密回归（base=${BASE}，标记 ${TAG}，口令 ****）`)
  const me = await get('/me')
  eq('老板口令能用', me.d && me.d.role, 'owner')

  // 造一笔，保证备份里真的有东西可丢
  const acc = ((await get('/accounts')).d || {})
  const accList = acc.accounts || acc.list || []
  const accCash = (accList.find((a) => a.name === '现金') || accList[0] || {}).id
  const o1 = await post('/orders', { customer: TAG + '甲', item_name: TAG + '件', price: 4321.09, due_date: TODAY })
  eq('先记一张单', o1.s, 200)
  const before = await get('/export-all')
  const beforeOrders = num0(before.d && before.d.counts && before.d.counts.orders)

  // ── 1. 不设口令：仍然是明文，接口要老实说「没加密」 ────────────
  const p0 = await get('/backup')
  eq('不设口令时照旧能导出', p0.s, 200)
  eq('不设口令 → encrypted=false', p0.d && p0.d.encrypted, false)
  const plainPkg = parseJson(p0.d && p0.d.text)
  yes('明文包能直接解析出 orders', !!(plainPkg && Array.isArray(plainPkg.orders)), Object.keys(plainPkg || {}).slice(0, 5))
  yes('明文包要提示「谁拿到都能看账」', /明文/.test(String(p0.d.enc_note || '')), p0.d && p0.d.enc_note)
  yes('明文包里能看到刚记的客户名', JSON.stringify(p0.d.text).includes(TAG + '甲'))

  // ── 2. 设口令：拿到的是信封，里面看不到业务数据 ────────────────
  const p1 = await get('/backup?pass=' + encodeURIComponent(PASS))
  eq('设口令后能导出', p1.s, 200)
  eq('设口令 → encrypted=true', p1.d && p1.d.encrypted, true)
  const env = parseJson(p1.d && p1.d.text)
  yes('拿到的是加密信封', !!(env && env.enc === 1 && env.data && env.iv), env && Object.keys(env))
  yes('信封里带了明文摘要（恢复后要核对）', !!(env && env.sha256 && String(env.sha256).length === 64), env && env.sha256)
  yes('加密文本里查不到客户名（这就是加密的意义）', !JSON.stringify(p1.d.text).includes(TAG + '甲'))
  yes('加密文本里没有 orders 这种表名', !String(p1.d.text).includes('"orders"'))
  yes('加密包要提示「口令忘了就打不开」', /口令/.test(String(p1.d.enc_note || '')), p1.d && p1.d.enc_note)
  yes('同一份账两次加密结果不同（IV 是随机的）',
    (await get('/backup?pass=' + encodeURIComponent(PASS))).d.text !== p1.d.text)

  // ── 3. 用加密包恢复：不给口令 / 口令错 / 口令对 ────────────────
  const r0 = await post('/restore', { text: p1.d.text })
  eq('加密包不给口令 → 400', r0.s, 400)
  eq('  并且明确说是「加密的」', r0.d && r0.d.code, 'backup_locked')
  yes('  提示里点明「备份口令」', /备份口令/.test(String((r0.d && r0.d.error) || '')), r0.d && r0.d.error)

  const r1 = await post('/restore', { text: p1.d.text, pass: PASS + 'x' })
  eq('口令错了 → 400', r1.s, 400)
  eq('  也回 backup_locked', r1.d && r1.d.code, 'backup_locked')
  yes('  提示里说「口令不对，不是登录口令」', /不是登录口令/.test(String((r1.d && r1.d.error) || '')), r1.d && r1.d.error)

  const r2 = await post('/restore', { text: p1.d.text, pass: PASS })
  eq('口令对了 → 200', r2.s, 200)
  yes('  恢复成功', !!(r2.d && r2.d.ok), r2.d && r2.d.error)
  const after = await get('/export-all')
  eq('恢复后订单数没变', num0(after.d && after.d.counts && after.d.counts.orders), beforeOrders)
  const listAfter = await get('/ar?status=all&kw=' + encodeURIComponent(TAG + '甲'))
  const got = (Array.isArray(listAfter.d) ? listAfter.d : ((listAfter.d && listAfter.d.list) || []))[0] || {}
  yes('刚记的那张单还在，金额一分没差', Math.abs(num0(got.price) - 4321.09) <= 0.005, got.price)

  // ── 4. 云端备份落库时加密 ────────────────────────────────────
  const cb = await post('/cloud-backup', { pass: PASS })
  eq('带口令的云端备份成功', cb.s, 200)
  const bid = num0(cb.d && cb.d.id)
  yes('拿到备份 id', bid > 0, cb.d)

  const lst = await get('/backup-list')
  const row = (Array.isArray(lst.d) ? lst.d : []).find((x) => num0(x.id) === bid) || {}
  eq('备份列表里标了「这份是加密的」', num0(row.enc), 1)

  const g0 = await get('/backup-get?id=' + bid)
  eq('取加密备份不给口令 → 400', g0.s, 400)
  eq('  也回 backup_locked', g0.d && g0.d.code, 'backup_locked')
  const g1 = await get('/backup-get?id=' + bid + '&pass=' + encodeURIComponent(PASS + 'x'))
  eq('取加密备份用错口令 → 400', g1.s, 400)
  const g2 = await get('/backup-get?id=' + bid + '&pass=' + encodeURIComponent(PASS))
  eq('取加密备份用对口令 → 200', g2.s, 200)
  const gPkg = parseJson(g2.d && g2.d.text)
  yes('  取回来的是账目 JSON（不是信封）', !!(gPkg && Array.isArray(gPkg.orders)), Object.keys(gPkg || {}).slice(0, 5))
  eq('  并且标注 encrypted=true', g2.d && g2.d.encrypted, true)

  // 一键回到那一份：先问、再带口令
  const br0 = await post('/backup-restore', { id: bid })
  eq('加密备份不带口令 → 400（不等到确认那一步才失败）', br0.s, 400)
  eq('  回 backup_locked', br0.d && br0.d.code, 'backup_locked')
  const br1 = await post('/backup-restore', { id: bid, confirm: 1 })
  eq('带确认但不带口令 → 还是 400', br1.s, 400)
  const br2 = await post('/backup-restore', { id: bid, confirm: 1, pass: PASS })
  eq('确认 + 口令 → 200', br2.s, 200)
  yes('  恢复成功', !!(br2.d && br2.d.ok), br2.d && br2.d.error)
  eq('  恢复后订单数没变', num0(((await get('/export-all')).d || {}).counts && (((await get('/export-all')).d || {}).counts.orders)), beforeOrders)

  // ── 5. 备份自检：加密的不许报「坏了」，要报「要口令」 ─────────
  // 注意顺序：/restore 和 /backup-restore 恢复前都会自己存一份「恢复前快照」（明文），
  // 而自检看的是**最近一份**。所以这里先新存一份加密的，确保被检的是加密那份。
  const cbv = await post('/cloud-backup', { pass: PASS })
  eq('自检前先存一份加密备份', cbv.s, 200)
  const v0 = await get('/backup-verify')
  eq('自检能跑', v0.s, 200)
  eq('自检标出这份是加密的', v0.d && v0.d.encrypted, true)
  eq('没给口令时不许说它 usable', v0.d && v0.d.usable, false)
  yes('  提示里说要输口令', v0.d && (v0.d.warns || []).some((w) => /口令/.test(String(w))), v0.d && v0.d.warns)
  const v1 = await get('/backup-verify?pass=' + encodeURIComponent(PASS))
  eq('给了口令，自检说这份能用', v1.d && v1.d.usable, true)
  eq('  校验通过（没被改动）', v1.d && v1.d.corrupt, false)
  eq('  和现在完全一致', v1.d && v1.d.drift_count, 0)

  // ── 6. 明文备份的老流程一点没受影响 ──────────────────────────
  const cb2 = await post('/cloud-backup', {})
  eq('不带口令的云端备份照旧成功', cb2.s, 200)
  const bid2 = num0(cb2.d && cb2.d.id)
  const lst2 = await get('/backup-list')
  const row2 = (Array.isArray(lst2.d) ? lst2.d : []).find((x) => num0(x.id) === bid2) || {}
  eq('明文备份的 enc = 0', num0(row2.enc), 0)
  const g3 = await get('/backup-get?id=' + bid2)
  eq('明文备份不带口令就能取', g3.s, 200)
  const g3p = parseJson(g3.d && g3.d.text)
  yes('  内容能解析', !!(g3p && Array.isArray(g3p.orders)))
  const br3 = await post('/backup-restore', { id: bid2, confirm: 1 })
  eq('明文备份不带口令就能恢复', br3.s, 200)

  console.log(`\n${bad.length ? '❌' : '✅'} 备份加密：${pass} 项通过，${bad.length} 项失败`)
  if (bad.length) { console.log('失败项：'); bad.forEach((x) => console.log('  · ' + x)); process.exit(1) }
}

main().catch((e) => { console.error('脚本自己炸了：', e); process.exit(2) })
