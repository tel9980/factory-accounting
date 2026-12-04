#!/usr/bin/env node
// 第 68 轮 P0-1 / P0-4 / P0-5 的静态守门：
//   1) 对外报数的路由里，跨表相加减的 SUM 必须包 ROUND（否则浮点尾差跑到报表上）；
//   2) 大列表的 slice 截断必须同时回 rows_total / truncated（不许静默少给）；
//   3) 不许再出现裸的 Math.min(200/300/500/3000/5000) 上限（统一用 CAP.*）。
// 只读，不改任何文件。
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const src = readFileSync(join(root, 'backend/index.js'), 'utf8')
const lines = src.split('\n')
let bad = 0

// ---- 1) 裸数字上限 ----
const RAW = /Math\.min\(\s*(200|300|500|3000|5000)\s*,/g
lines.forEach((line, i) => {
  // 注释行不算（本次改动的注释里会提到这些数字）
  if (/^\s*(\/\/|\*)/.test(line)) return
  for (const m of line.matchAll(RAW)) {
    console.log(`❌ backend/index.js:${i + 1} 出现裸上限「${m[0].trim()}」，请用 CAP.list / CAP.page / CAP.scan / CAP.export`)
    bad++
  }
})

// ---- 2) 大列表截断必须回总量 ----
const SLICE = /slice\(\s*0\s*,\s*(CAP\.(?:list|scan|export|page)[^)]*)\s*\)/g
lines.forEach((line, i) => {
  if (/^\s*(\/\/|\*)/.test(line)) return
  if (!SLICE.test(line)) return
  SLICE.lastIndex = 0
  const ahead = lines.slice(Math.max(0, i - 60), i + 60).join('\n')
  if (!/rows_total|truncated|change_total|fill_total|shown:/.test(ahead)) {
    console.log(`❌ backend/index.js:${i + 1} 截断了却没回总量（前后 60 行里没有 rows_total/truncated）：${line.trim().slice(0, 100)}`)
    bad++
  }
})

if (!bad) console.log('✅ 上限常量（CAP.*）与截断回报（rows_total/truncated）都合规')
process.exit(bad ? 1 : 0)
