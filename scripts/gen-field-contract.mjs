// 生成 backend/field-contract.js：每条写路由认哪些字段。
//
// 这份文件是「接口和调用方之间的契约」：后端按它判断「你发的这个字段我认不认」，
// 测试按它判断「你发的字段后端认不认」。生成之后可以手工加 aliases（同一个概念的旧名字），
// 重新生成时手工加的部分会保留 —— 不然每次生成都要重抄一遍。
//
// 用法：node scripts/gen-field-contract.mjs          重新生成
//      node scripts/gen-field-contract.mjs --check  只检查有没有落后（CI 用）
import fs from 'node:fs'
import path from 'node:path'
import { buildIndex } from './lib/fieldscan.mjs'

const ROOT = path.resolve(import.meta.dirname, '..')
const SRC = path.join(ROOT, 'backend/index.js')
// 出成 .js 而不是 .json：Worker（esbuild）和本地服务（node）对 JSON import 的写法要求不一样，
// 出成普通 ES 模块两边都不用管 import attributes。
const OUT = path.join(ROOT, 'backend/field-contract.js')
const check = process.argv.includes('--check')

const src = fs.readFileSync(SRC, 'utf8')
const { map } = buildIndex(src)

// 保留上一版手工加的 aliases（生成器只负责 fields）
let prev = {}
try { prev = (await import('file://' + OUT + '?t=' + Date.now())).FIELD_CONTRACT.routes || {} } catch {}

const routes = {}
for (const k of [...map.keys()].sort()) {
  const t = map.get(k)
  const fields = [...t.fields].sort()
  // 一个字段都没解出来的路由，多半是「整段 body 交给某个通用函数处理」
  // （导入、恢复、迁移这类），标成 * 表示「什么都收」，别硬编一份假契约。
  const entry = { fields: fields.length ? fields : ['*'] }
  const al = prev[k] && prev[k].aliases
  if (al && Object.keys(al).length) entry.aliases = al
  routes[k] = entry
}

const out = {
  _note: '写接口字段契约。fields 由 scripts/gen-field-contract.mjs 从 backend/index.js 静态生成；' +
    'aliases（同一概念的旧名字）是手工加的，重新生成会保留。* 表示这条接口整段收 body，不做字段校验。',
  routes
}
const text = '// 由 scripts/gen-field-contract.mjs 生成，不要手改。\n' +
  '// 手改只会被下次生成覆盖；要加「同一个概念的旧名字」请加到 aliases（生成时会保留）。\n' +
  'export const FIELD_CONTRACT = ' + JSON.stringify(out, null, 2) + '\n'

if (check) {
  let now = ''
  try { now = fs.readFileSync(OUT, 'utf8') } catch {}
  if (now !== text) {
    console.log('❌ backend/field-contract.js 与代码不同步（有路由加了字段或加了新路由）')
    console.log('   跑 node scripts/gen-field-contract.mjs 重新生成，然后 git diff 看一眼改动是否合理')
    process.exit(1)
  }
  console.log('✅ 字段契约与代码同步（' + Object.keys(routes).length + ' 条写路由）')
  process.exit(0)
}

fs.writeFileSync(OUT, text)
const wild = Object.keys(routes).filter((k) => routes[k].fields[0] === '*')
console.log('写入 ' + path.relative(ROOT, OUT) + '：' + Object.keys(routes).length + ' 条写路由')
if (wild.length) console.log('  其中 ' + wild.length + ' 条标了 *（整段收 body，不校验）：' + wild.join(' '))
