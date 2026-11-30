// 第二轮压测探针：极端输入动物园
// 用法：node scripts/_edge_probe.mjs http://127.0.0.1:8843
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const BASE = process.argv[2] || 'http://127.0.0.1:8843'
const KEY = '8888'
const H = { 'x-access-key': KEY, 'content-type': 'application/json' }

let bad = 0, warn = 0
const problem = (m) => { bad++; console.log('  ✘ ' + m) }
const warning = (m) => { warn++; console.log('  ⚠ ' + m) }
const ok = (m) => console.log('  ✔ ' + m)

async function req(p, opt = {}) {
  const t0 = performance.now()
  let r, txt = ''
  try {
    r = await fetch(BASE + p, { headers: H, ...opt })
    txt = await r.text()
  } catch (e) {
    return { p, status: 0, ms: performance.now() - t0, txt: String(e), err: true }
  }
  return { p, status: r.status, ms: performance.now() - t0, txt, ct: r.headers.get('content-type') || '' }
}

// ---------- 0. 设口令 ----------
await req('/auth/setup', { method: 'POST', body: JSON.stringify({ key: KEY }) })

// ---------- 1. 全量 GET 扫一遍（脏数据下不许 5xx） ----------
console.log('\n[A] 脏数据下把所有 GET 接口打一遍')
const src = fs.readFileSync(path.join(ROOT, 'backend/index.js'), 'utf8')
const routes = [...new Set([...src.matchAll(/\bapp\.get\(\s*'([^']+)'/g)].map((m) => m[1]))]
const skip = /^\/(backup|backup-get|backup-restore|archive-pack|book-reset|books-check)/ // 会写盘/耗时
const hits = []
for (const r of routes) {
  if (skip.test(r)) continue
  const p = r.replace(/:[a-z_]+/g, '1')
  const res = await req(p)
  if (res.status >= 500 || res.err) hits.push(res)
}
if (hits.length) {
  problem(`${hits.length}/${routes.length} 个 GET 接口在脏数据下 5xx`)
  for (const h of hits.slice(0, 12)) console.log(`      ${h.status} ${h.p}  ${h.txt.slice(0, 160).replace(/\s+/g, ' ')}`)
} else ok(`${routes.length} 个 GET 接口全部没 5xx`)

// ---------- 2. 金额口径：极端值会不会算崩 ----------
console.log('\n[B] 极端金额')
const ar = await req('/ar?limit=200')
let arr = []
try { arr = JSON.parse(ar.txt) } catch { arr = [] }
if (!Array.isArray(arr)) problem('/ar 形状变了：' + ar.txt.slice(0, 120))
else {
  const zero = arr.filter((d) => Number(d.price) === 0)
  const neg = arr.filter((d) => Number(d.price) < 0)
  const huge = arr.filter((d) => Math.abs(Number(d.price)) > 1e14)
  ok(`/ar 返回 ${arr.length} 行：0 元 ${zero.length} 行、负数 ${neg.length} 行、超亿 ${huge.length} 行`)
  if (neg.length) warning(`负金额单（退货/红冲）有 ${neg.length} 行，看它们有没有被算进欠款`)
  // 未结清判断：欠款为负数的行（多收）
  const over = arr.filter((d) => Number(d.price) - Number(d.paid || 0) - Number(d.written_off || 0) < -0.005)
  if (over.length) warning(`${over.length} 行是「多收」的（paid > price），未结清口径要不要排除它们？`)
}

// 汇总金额是否等于明细加总
const sum = await req('/ar-summary')
try {
  const s = JSON.parse(sum.txt)
  const detail = arr.reduce((a, d) => a + (Number(d.price) || 0) - (Number(d.paid) || 0) - (Number(d.written_off) || 0), 0)
  const shown = Number(s.open ?? s.total ?? s.left ?? NaN)
  if (Number.isFinite(shown) && Math.abs(shown - detail) > 0.01) {
    problem(`/ar-summary 未收 ${shown.toFixed(2)} ≠ 明细加总 ${detail.toFixed(2)}（差 ${(shown - detail).toFixed(2)}）`)
  } else ok(`/ar-summary 与明细加总一致（${detail.toFixed(2)}）`)
} catch { warning('/ar-summary 不是 JSON：' + sum.txt.slice(0, 100)) }

// ---------- 3. 怪名字：分组 / 排序 / 输出 ----------
console.log('\n[C] 怪名字（引号/emoji/注入/XSS）')
const pc = await req('/party-capital')
let pcs = []
try { pcs = JSON.parse(pc.txt) } catch {}
const rows = Array.isArray(pcs) ? pcs : (pcs.rows || pcs.list || [])
if (!rows.length) warning('/party-capital 没返回列表：' + pc.txt.slice(0, 120))
else {
  const names = rows.map((r) => r.party ?? r.name ?? r.customer ?? '')
  ok(`/party-capital ${names.length} 家`)
  const xss = names.find((n) => String(n).includes('<script>'))
  if (xss) warning('名字里的 <script> 原样进了 JSON（JSON 里正常，关键是看页面有没有转义）')
  const sqli = names.find((n) => String(n).includes("OR '1'='1"))
  if (sqli) ok('注入串只是被当成名字存着，没把库打穿')
  const blank = names.filter((n) => String(n).trim() === '')
  if (blank.length) problem(`${blank.length} 家客户名字是空白（纯空格），会排在最前面且点不开`)
  const dup = new Map()
  for (const n of names) { const k = String(n).replace(/[\s\u3000\u00a0]+/g, '').toUpperCase(); dup.set(k, (dup.get(k) || 0) + 1) }
  const stillDup = [...dup.values()].filter((v) => v > 1).length
  if (stillDup) warning(`归一后仍有 ${stillDup} 组同名（可能是真的两家，也可能归一规则漏了）`)
  else ok('归一后没有同名')
}

// ---------- 4. 页面转义：XSS ----------
console.log('\n[D] 页面转义（XSS）')
const XSS = '<script>alert(1)</script>'
for (const p of ['/statement?name=' + encodeURIComponent(XSS) + '&type=ar',
  '/statement?name=' + encodeURIComponent('"><img src=x onerror=alert(1)>') + '&type=ar']) {
  const r = await req(p)
  const isHtml = (r.ct || '').includes('html')
  if (r.status >= 500) problem(`${p.slice(0, 40)} → ${r.status}`)
  else if (isHtml && r.txt.includes('onerror=alert(1)')) problem(`${p.slice(0, 40)} 属性型 XSS 没转义`)
  else if (isHtml && r.txt.includes(XSS)) problem(`${p.slice(0, 40)} 页面原样输出客户名`)
  else ok(`${p.slice(0, 40)} → ${r.status}${isHtml ? '（HTML，已转义）' : '（非 HTML）'}`)
}
// JSON 里的 <script> 是正常回显（小程序 WXML 默认转义、粘到剪贴板也不执行），只记录不当问题
const sbat = await req('/statement-batch?month=2026-03&type=ar')
if (sbat.status >= 500) problem('/statement-batch 500：' + sbat.txt.slice(0, 150))
else ok('/statement-batch 正常返回（JSON 里带原始名字是正常的）')

// ---------- 5. 日期异常 ----------
console.log('\n[E] 怪日期（1970 / 2999 / 2-30 / 空）')
for (const q of ['/aging?asof=2026-02-30', '/aging?asof=', '/aging?asof=abc', '/aging?asof=2999-12-31']) {
  const r = await req(q)
  if (r.status >= 500) problem(`${q} → ${r.status} ${r.txt.slice(0, 120)}`)
  else ok(`${q} → ${r.status}`)
}
const ag = await req('/aging')
try {
  const a = JSON.parse(ag.txt)
  const buckets = a.buckets || a.rows || []
  ok('/aging 返回 ' + (Array.isArray(buckets) ? buckets.length + ' 档' : '对象'))
} catch { warning('/aging 不是 JSON：' + ag.txt.slice(0, 100)) }

// ---------- 6. 导出 Excel 带怪字符 ----------
console.log('\n[F] 导出（emoji / 引号 / 6000 字摘要）')
for (const p of ['/export-xlsx?type=ar', '/export-xlsx?type=ap', '/export-xlsx?type=cashbook',
  '/export-xlsx?type=ar&month=2026-02', '/export-xlsx?type=zzz']) {
  const r = await req(p)
  if (r.status >= 500) problem(`${p} → ${r.status} ${r.txt.slice(0, 150)}`)
  else if (r.status === 200 && r.txt.length > 800) ok(`${p} → 200，${(r.txt.length / 1024).toFixed(0)}KB`)
  else warning(`${p} → ${r.status}，${r.txt.length}B`)
}

// ---------- 7. 乱参数不许 500 ----------
console.log('\n[G] 乱参数')
for (const q of ['/ar?limit=abc', '/ar?limit=-1', '/ar?limit=99999', '/ar?offset=-5', '/party-capital?type=xxx',
  '/statement?party=&type=ar', '/statement-batch?month=abc', '/dunning?type=xx']) {
  const r = await req(q)
  if (r.status >= 500) problem(`${q} → ${r.status} ${r.txt.slice(0, 100)}`)
}
ok('乱参数没有一个 5xx')

// ---------- 8. 性能 ----------
console.log('\n[H] 性能（33 单脏数据，看有没有被极端值拖垮）')
const perf = {}
for (const p of ['/party-capital', '/boss-board', '/aging', '/ar?limit=200', '/statement-batch?month=2026-03&type=ar', '/dashboard']) {
  const r = await req(p)
  perf[p] = Math.round(r.ms)
  if (r.ms > 800) warning(`${p} 用了 ${Math.round(r.ms)}ms`)
}
console.log('  ' + Object.entries(perf).map(([k, v]) => `${k.replace(/\/|\?.*/g, '')}=${v}ms`).join('  '))

console.log('\n[I] 结账 / 体检 / 预测（脏日期下）')
{
  const pre = await req('/close-precheck?month=2026-02')
  let j = null; try { j = JSON.parse(pre.txt) } catch (e) {}
  const bd = j && (j.items || []).find((x) => x.k === 'bad_date')
  if (!bd) problem('/close-precheck 没有「日期不合法」这一项 —— 脏日期会静默结账')
  else if (bd.count > 0) ok(`/close-precheck 抓到 ${bd.count} 张脏日期单据：${(bd.samples || []).join(' / ')}`)
  else warning('/close-precheck 有这一项但没抓到（库里确实有 2026-02-30 / 空日期）')
  const pc = await req('/party-capital')
  let pj = null; try { pj = JSON.parse(pc.txt) } catch (e) {}
  const blank = pj && (pj.rows || []).find((x) => x.party === '（未填客户名）')
  if (!blank) problem('/party-capital 里没有「（未填客户名）」—— 没写客户名的欠款又丢了')
  else ok(`/party-capital 把没名字的欠款也列出来了：¥${blank.unpaid}`)
}
for (const p of ['/close-precheck?month=2026-02', '/close-precheck?month=2026-03', '/cash-forecast',
  '/anomaly', '/month-lock', '/boss-alerts', '/churn-risk', '/credit-book', '/cash-bridge']) {
  const r = await req(p)
  if (r.status >= 500) problem(`${p} → ${r.status} ${r.txt.slice(0, 140)}`)
  else ok(`${p} → ${r.status}`)
}

console.log(`\n结论：问题 ${bad} 个，警告 ${warn} 个`)
process.exit(bad ? 1 : 0)
