// 四套金额解析器必须给出同一张真值表 —— 后端 parseMoneyInput、手机看账台 numOf、电脑看账台 pcNum、小程序 toAmount。
//
// 为什么要这么守：第 71 轮发现同一个输入在前端被判「看不懂」、在后端却被正确解析。
// 老板在手机上填「1.2万」→ 页面提示「填个正常数字（比如 50000）」，可他填的没错；
// 换到电脑上同样填「1.2万」又能过。这种「同一个数，两个地方两种说法」比算错还让人没法信。
// 四份实现分处四个文件（backend/money.js / backend/desk_client.js / backend/pc_client.js /
// frontend/pages/index/index.js），谁改一份都容易忘其他几份 —— 所以这里把它们都取出来，喂同一张表，逐个比。
//
// 第 71 轮补：小程序 toAmount 原来只认「万」，填「3千」在手机上被拦、后端却认 —— 同一个数
// 两个地方两种说法。现在也纳入对拍。
//
// 纯离线：只读文件 + new Function，不联网、不依赖服务。登记在 scripts/run-all.mjs 的 OFFLINE 里。

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseMoneyInput } from '../backend/money.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

let pass = 0
const bad = []
const ok = (m) => { pass++; console.log('  ✅ ' + m) }
const no = (m) => { bad.push(m); console.log('  ❌ ' + m) }

// 从源码里抠出一个具名函数的完整源码（按花括号配平，跳过字符串/正则里的括号够用了：
// 这里的两个函数体里没有裸的 `{` 出现在字符串里 —— 有的话本脚本自己会先报错）
function grabFn(src, name) {
  const i = src.indexOf('function ' + name + '(')
  if (i < 0) return null
  let depth = 0
  let j = src.indexOf('{', i)
  const start = j
  for (; j < src.length; j++) {
    const c = src[j]
    if (c === '{') depth++
    else if (c === '}') { depth--; if (depth === 0) return src.slice(i, j + 1) }
  }
  if (start < 0) return null
  return null
}

function loadClientFn(file, constName, fnName) {
  const src = fs.readFileSync(path.join(ROOT, file), 'utf8')
  const m = new RegExp('export const ' + constName + '\\s*=\\s*("(?:[^"\\\\]|\\\\.)*")').exec(src)
  if (!m) throw new Error(file + ' 里找不到 ' + constName)
  const js = JSON.parse(m[1])
  const fn = grabFn(js, fnName)
  if (!fn) throw new Error(constName + ' 里找不到 function ' + fnName)
  // eslint-disable-next-line no-new-func
  return new Function(fn + '\nreturn ' + fnName)()
}

// 真值表：[输入, 期望结果]（null = 看不懂）
const CASES = [
  [3000, 3000],
  ['3000', 3000],
  ['3000.5', 3000.5],
  ['3,000', 3000],
  ['3,000.50', 3000.5],
  ['1,234,567.89', 1234567.89],
  ['￥1200', 1200],
  ['1200元', 1200],
  ['1200 块', 1200],
  ['1200块钱', 1200],
  ['1.2万', 12000],
  ['1.2万元', 12000],
  ['3万5', 35000],
  ['3万55', 35500],
  ['3千', 3000],
  ['2.5千', 2500],
  ['8百', 800],
  ['1.5百', 150],
  ['-500', -500],
  ['0', 0],
  ['', null],
  [null, null],
  ['abc', null],
  ['五万', null],
  ['1.2万3千', null],
  ['12万', 120000],
  // 逗号不是标准千分位（后面不是正好三位）时，三套实现都是「把逗号当噪声删掉」→ 10000。
  // 这条不是理想语义，但三套一致、且老板不会这么填，先钉成真值表的一部分防止改一处跑偏。
  ['1,0000', 10000]
]

console.log('\n金额解析真值表（后端 parseMoneyInput / desk numOf / pc pcNum / 小程序 toAmount 必须一致）\n')

// 小程序那个不是 export const 字符串，是 Page 对象上的一个方法：从源文件里按方法体抠出来。
function loadMiniToAmount() {
  const src = fs.readFileSync(path.join(ROOT, 'frontend/pages/index/index.js'), 'utf8')
  const i = src.indexOf('toAmount(v) {')
  if (i < 0) throw new Error('frontend/pages/index/index.js 里找不到 toAmount(v) {')
  let depth = 0
  let j = src.indexOf('{', i)
  for (; j < src.length; j++) {
    if (src[j] === '{') depth++
    else if (src[j] === '}') { depth--; if (!depth) break }
  }
  const body = src.slice(src.indexOf('{', i) + 1, j)
  // eslint-disable-next-line no-new-func
  return new Function('v', body)
}

const impls = [
  ['后端 parseMoneyInput', parseMoneyInput],
  ['手机看账台 numOf', loadClientFn('backend/desk_client.js', 'DESK_JS', 'numOf')],
  ['电脑看账台 pcNum', loadClientFn('backend/pc_client.js', 'PC_JS', 'pcNum')],
  ['小程序 toAmount', loadMiniToAmount()]
]

for (const [label, fn] of impls) {
  let ownBad = 0
  for (const [input, want] of CASES) {
    let got
    try { got = fn(input) } catch (e) { got = 'THREW:' + e.message }
    const gotN = got === null ? null : (typeof got === 'number' && Number.isFinite(got) ? got : got)
    const same = (want === null && gotN === null) ||
      (want !== null && typeof gotN === 'number' && Math.abs(gotN - want) < 1e-9)
    if (!same) { ownBad++; no(label + ' 输入 ' + JSON.stringify(input) + ' → ' + JSON.stringify(gotN) + '，应为 ' + JSON.stringify(want)) }
  }
  if (!ownBad) ok(label + '：' + CASES.length + ' 个用例全对')
}

// 再确认三套之间两两一致（防止「都错得一样」被上面漏掉：上面已经钉了期望值，这里只是加一道显式对拍）
{
  const fns = impls.map((x) => x[1])
  const names = impls.map((x) => x[0])
  let diff = 0
  for (const [input] of CASES) {
    const vals = fns.map((f) => f(input))
    if (vals.some((v) => v !== vals[0])) {
      diff++
      no('多方对拍不一致：' + JSON.stringify(input) + ' → ' + names.map((n, k) => n + ' ' + JSON.stringify(vals[k])).join(' / '))
    }
  }
  if (!diff) ok('四方对拍一致（' + CASES.length + ' 个用例）')
}

console.log('')
if (bad.length) {
  console.log('❌ 金额解析 ' + bad.length + ' 项不一致：')
  bad.forEach((x) => console.log('   · ' + x))
  process.exit(1)
}
console.log('✅ 金额解析 ' + pass + ' 项全部通过')
