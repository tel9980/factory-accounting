// 字段契约门禁：调用方发的字段，后端必须认识。
//
// 背景：后端每条写路由自己解构 body，解构里没有的字段被**静默丢掉** —— 不报错、不生效。
// 上一轮就踩了两次：新建单发 created_at（接口认 date）→ 36 张单全落到今天；
// 建账户发 balance（接口认 opening）→ 期初变 0，整本账现金余额全错，还看不出错在哪。
// 这种错在代码里看不出来，只有真跑一年才暴露。
//
// 这个脚本干三件事（纯静态，不起服务，秒级）：
//   1. backend/field-contract.json 与 backend/index.js 是否同步（加了路由/字段没重新生成就红）
//   2. 每个调用点发的字段，后端认不认（不认 → 红，并告诉你是谁在发）
//   3. 契约里标 * 的路由单独列出来（这些是「整段收 body」，不校验，看得见就行）
//
// 用法：node scripts/check-fields.mjs
import fs from 'node:fs'
import path from 'node:path'
import { buildIndex, scanCalls, normPath } from './lib/fieldscan.mjs'

const ROOT = path.resolve(import.meta.dirname, '..')
const src = fs.readFileSync(path.join(ROOT, 'backend/index.js'), 'utf8')
const { FIELD_CONTRACT } = await import('file://' + path.join(ROOT, 'backend/field-contract.js'))
const contract = FIELD_CONTRACT.routes
const { map } = buildIndex(src)

let bad = 0
const fail = (msg) => { console.log('  ❌ ' + msg); bad++ }

// ── 1. 契约与代码同步 ──
console.log('\n[1] 契约与代码同步')
for (const k of map.keys()) {
  if (!contract[k]) fail('代码里有 ' + k + '，契约里没有（跑 node scripts/gen-field-contract.mjs）')
}
for (const k of Object.keys(contract)) {
  if (!map.has(k)) fail('契约里有 ' + k + '，代码里已经没有这条路由了（跑 gen 清掉）')
}
if (!bad) console.log('  ✅ ' + Object.keys(contract).length + ' 条写路由全部登记在案')

// ── 2. 调用点发的字段后端认不认 ──
// 扫的范围：网页端两个外提脚本、网页五页、小程序、以及所有测试脚本。
// 网页/小程序是「真人会点的路径」，测试脚本是「照着接口文档写代码的人」——
// 后者最容易猜错字段名，而且猜错了没人告诉他。
const FILES = [
  'backend/web.js',
  'frontend/pages/index/index.js',
  ...fs.readdirSync(path.join(ROOT, 'scripts')).filter((f) => f.endsWith('.mjs')).map((f) => 'scripts/' + f)
]
// 两个外提脚本是 JSON 字符串，先解出来
const unzip = (file, name) => {
  const t = fs.readFileSync(path.join(ROOT, file), 'utf8')
  const m = t.match(new RegExp('export const ' + name + '\\s*=\\s*("(?:[^"\\\\]|\\\\.)*")'))
  if (!m) return null
  const out = '/tmp/_fieldscan_' + name + '.js'
  fs.writeFileSync(out, JSON.parse(m[1]))
  return out
}
const desk = unzip('backend/desk_client.js', 'DESK_JS')
const pc = unzip('backend/pc_client.js', 'PC_JS')
if (desk) FILES.push(desk)
if (pc) FILES.push(pc)

const calls = scanCalls(FILES.map((f) => (f.startsWith('/tmp/') ? f : path.join(ROOT, f))))
console.log('\n[2] 调用点发的字段后端认不认（扫了 ' + calls.length + ' 处）')
const seen = new Map()
for (const c of calls) {
  const k = normPath(c.path)
  // 路由带路径参数时，调用点里可能是 /orders/7/status 这种具体值，先按段数匹配
  // 调用点只写路径不写方法，所以按路径找（同路径不同方法在本仓不存在，真有的话会命中第一条）
  let hit = null
  for (const cand of Object.keys(contract)) {
    if (normPath(cand.split(' ').slice(1).join(' ')) === k) { hit = cand; break }
  }
  if (!hit) { seen.set('缺路由 ' + c.path, { file: c.file, why: '契约里没有这条路由（路径对不上）' }); continue }
  const spec = contract[hit]
  if (spec.fields[0] === '*') continue
  const ok = new Set(spec.fields)
  if (spec.aliases) Object.keys(spec.aliases).forEach((a) => ok.add(a))
  // client_id 是所有写接口通用的幂等键，前端 post() 无条件带上，不算不认识的字段
  ok.add('client_id')
  const unk = c.keys.filter((x) => !ok.has(x))
  if (unk.length) {
    seen.set(hit + ' ← ' + unk.join(','), {
      file: c.file,
      why: '发了后端不认的字段 ' + unk.join('、') + '（这条接口认：' + spec.fields.join('、') + '）'
    })
  }
}
if (seen.size) {
  for (const [k, v] of seen) fail(k + '\n     ' + v.why + '\n     来自 ' + path.basename(v.file))
} else {
  console.log('  ✅ 没有调用点发后端不认的字段')
}

// ── 3. 通配路由（看得见，不拦）──
const wild = Object.keys(contract).filter((k) => contract[k].fields[0] === '*')
console.log('\n[3] 整段收 body 的接口（不校验字段，' + wild.length + ' 条）')
console.log('  ' + wild.join(' '))

console.log('')
if (bad) { console.log('❌ 有 ' + bad + ' 处字段对不上'); process.exit(1) }
console.log('✅ 字段契约检查通过')
