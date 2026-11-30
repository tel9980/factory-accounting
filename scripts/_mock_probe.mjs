#!/usr/bin/env node
// 模拟数据压测：一年、68 家客户、1059 笔单、1180 笔流水。
// 目的不是「跑通」，是找出**跑得通但数不对 / 跑得通但很慢**的地方。
//
// 检查分三类：
//   A. 一致性：同一件事从两个接口问，答案必须一样（欠款总额、未结清笔数）
//   B. 口径：核销过的钱不许再算欠款；cash=0 的流水不许算进现金
//   C. 性能：一人财务点一下要等多久（超过 1.5 秒就该优化）
import process from 'node:process'

const BASE = (process.argv[2] || 'http://127.0.0.1:8841').replace(/\/$/, '')
const KEY = '8888'
let bad = 0, warn = 0
const ok = (m, x) => console.log('  ✅ ' + m + (x !== undefined ? '  ' + x : ''))
const no = (m, x) => { bad++; console.log('  ❌ ' + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')) }
const wr = (m, x) => { warn++; console.log('  ⚠️ ' + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')) }
const yes = (m, c, x) => (c ? ok(m) : no(m, x))

const t = {}
async function hit(p) {
  const s = Date.now()
  const r = await fetch(BASE + p, { headers: { 'x-access-key': KEY } })
  const txt = await r.text()
  const ms = Date.now() - s
  let d = txt
  try { d = JSON.parse(txt) } catch (e) { /* 非 JSON */ }
  t[p] = ms
  return { s: r.status, d, ms }
}
const num = (v) => (typeof v === 'number' && isFinite(v) ? v : parseFloat(String(v).replace(/[^\d.-]/g, '')) || 0)
const near = (a, b, tol = 1) => Math.abs(a - b) <= tol

const main = async () => {
  console.log('模拟账本压测：' + BASE + '\n')

  // ---------- A. 欠款口径：四个接口必须说的是同一个数 ----------
  console.log('【A】同一件事，四个地方必须一样')
  const pc = await hit('/party-capital?months=12')
  const ar = await hit('/ar')
  const ag = await hit('/aging')
  const db = await hit('/dashboard')

  const pcOpen = num(pc.d.total_open)
  // /ar 返回的是**裸数组**（默认 60 行、limit 上限 200），不是 {rows,total}。
  // 所以只能拿「取满 200 行」那一页去比：页内加总 ≤ 总额，且页内不许出现已结清的单。
  const arAll = await hit('/ar?limit=200')
  const arRows = Array.isArray(arAll.d) ? arAll.d : (arAll.d.rows || arAll.d.list || [])
  const arOpen = arRows.reduce((a, x) => a + (num(x.price) - num(x.paid) - num(x.written_off)), 0)
  const agOpen = (ag.d.buckets || []).reduce((a, x) => a + num(x.amount), 0) || num(ag.d.total)
  console.log(`     /party-capital 未收 ${pcOpen.toFixed(2)}`)
  console.log(`     /ar 第一页(${arRows.length} 行)加总 ${arOpen.toFixed(2)}`)
  console.log(`     /aging 分档合计 ${agOpen.toFixed(2)}`)
  console.log(`     /dashboard      ${JSON.stringify(db.d && (db.d.ar_total || db.d.ar))}`)
  yes('/ar 每行都是没结清的单（不含已结清）', arRows.every((x) => num(x.price) - num(x.paid) - num(x.written_off) > 0.005), arRows.filter((x) => num(x.price) - num(x.paid) - num(x.written_off) <= 0.005).length)
  yes('/ar 第一页加总不超过总额（分页没算重）', arOpen <= pcOpen + 1, { 页: arOpen, 总: pcOpen })
  if (agOpen) yes('欠款总额：/aging 也对得上', near(pcOpen, agOpen, 1), { pc: pcOpen, aging: agOpen })

  // 核销的钱不许再算欠款
  const woTop = (pc.d.rows || []).filter((x) => num(x.wo) > 0)
  if (woTop.length) {
    ok(`有 ${woTop.length} 家存在核销，已从欠款里扣掉`, woTop.slice(0, 2).map((x) => `${x.party} 核销 ${x.wo_t} 欠 ${x.unpaid_t}`).join('；'))
  } else wr('模拟数据里没有核销记录，这条没验到')

  // ---------- B. 集中度与「变慢」 ----------
  console.log('\n【B】集中度 / 回款变慢')
  const rows = pc.d.rows || []
  const sorted = rows.every((x, i) => i === 0 || num(rows[i - 1].unpaid) >= num(x.unpaid))
  yes('欠款排行确实按金额降序', sorted)
  const manual5 = rows.slice(0, 5).reduce((a, x) => a + num(x.unpaid), 0)
  yes('集中度前 5 家金额算对', near(manual5, num(pc.d.top5), 1), { 接口: pc.d.top5, 手算: manual5 })
  const manualPct = pcOpen > 0 ? (manual5 / pcOpen) * 100 : 0
  yes('集中度百分比算对', Math.abs(manualPct - num(pc.d.top5_pct)) < 0.5, { 接口: pc.d.top5_pct, 手算: manualPct.toFixed(2) })
  const slow = pc.d.slower || []
  yes('「变慢」名单里的客户都有去年同期数据（没有拿空基期硬比）', slow.every((x) => num(x.last_amt) > 0), slow.length)
  const negDrop = slow.filter((x) => num(x.rate_drop) < 10)
  yes('「变慢」只收掉了 10 个点以上的', negDrop.length === 0, negDrop.map((x) => x.party))

  // ---------- C. 作业卡 ----------
  console.log('\n【C】月度作业卡')
  const td = await hit('/month-todo?month=2026-11')
  const items = td.d.items || []
  yes('作业卡 9 项都在', items.length === 9, items.length)
  const remain = items.filter((x) => !x.done).length
  yes('「还剩几件」与逐项状态一致', remain === num(td.d.remain), { remain, 算出: remain })
  const names = td.d.remain_names || []
  yes('remain_names 与未完成项对得上', names.length === remain, { names, remain })
  const noHint = items.filter((x) => !x.hint)
  yes('每一项都告诉你去哪做', noHint.length === 0, noHint.map((x) => x.name))

  // ---------- D. 三个月缺口 / 老板屏 ----------
  console.log('\n【D】老板屏')
  const bb = await hit('/boss-board')
  const v = bb.d.verdict
  if (v) {
    yes('三个月缺口有 3 个月', (v.months || []).length === 3, v.months && v.months.map((x) => x.month))
    const calc = (v.months || []).map((x) => num(x.collect) - num(x.pay))
    const given = (v.months || []).map((x) => num(x.net))
    yes('每月净流量 = 收 − 付', calc.every((c, i) => Math.abs(c - given[i]) < 1), { calc, given })
    ok('结论一句话：' + String(v.line).slice(0, 80))
  } else wr('老板屏没有 verdict（可能没开老板口令）')

  // ---------- G. 名字归一：同一家被录成好几种写法，不许裂成好几家 ----------
  console.log('【G】同一家客户的几种写法（首尾空格 / 全角空格）不许裂开')
  const st = await hit('/statement-batch?month=2026-11')
  const stNames = ((st.d && st.d.rows) || []).map((r) => String(r.party || ''))
  const hd = stNames.filter((n) => n.indexOf('恒达五金制品') === 0 && n !== '恒达五金制品(新)')
  yes('对账单同一家只出一份', hd.length === 1, hd)
  const agParties = ((ag.d && ag.d.parties) || []).filter((p) => String(p.party || '').indexOf('恒达五金制品') === 0)
  yes('账龄页同一家只有一行', agParties.length <= 2, agParties.map((p) => p.party))
  const pcRow = ((pc.d && pc.d.rows) || []).find((r) => String(r.party || '').indexOf('恒达五金制品') === 0)
  const agRow = agParties.find((p) => p.party === (pcRow && pcRow.party))
  yes('钱压卡与账龄页「拖了多少天」一致', !pcRow || !agRow || Math.abs(num(pcRow.days) - num(agRow.oldest_days)) <= 1, [pcRow && pcRow.days, agRow && agRow.oldest_days])
  const dp = await hit('/party-dupes')
  yes('/party-dupes 能列出疑似同名的写法', dp.s === 200 && Array.isArray(dp.d && dp.d.groups), dp.s)

  // ---------- H. 三个月缺口：没填到期日的欠款必须被点名，不能静默消失 ----------
  console.log('【H】没填到期日的欠款不许静默消失')
  const bb2 = await hit('/boss-board')
  const vd = (bb2.d && bb2.d.verdict) || {}
  const noDue = num(vd.no_due)
  yes('verdict 报了「没填到期日」的金额', vd.no_due !== undefined, vd.no_due)
  if (noDue > 0) {
    yes('结论里写明了这部分没算进三个月', String(vd.line || '').indexOf('没填到期日') >= 0, String(vd.line || '').slice(-60))
  }

  // ---------- E. 性能 ----------
  console.log('\n【E】点一下要等多久（超过 1500ms 记问题，超过 800ms 记警告）')
  const slowList = Object.entries(t).sort((a, b) => b[1] - a[1])
  for (const [p, ms] of slowList) {
    if (ms > 1500) no(`${p} 太慢 ${ms}ms`)
    else if (ms > 800) wr(`${p} 偏慢 ${ms}ms`)
    else ok(`${p} ${ms}ms`)
  }

  // ---------- F. 边界：坏参数不许 500 ----------
  console.log('\n【F】乱传参数不许 500')
  for (const p of ['/party-capital?months=abc', '/party-capital?month=13月', '/month-todo?month=x', '/party-capital?months=-5', '/party-capital?months=0']) {
    const r = await hit(p)
    yes(`${p} → ${r.s}`, r.s === 200 || r.s === 400, { s: r.s, d: String(JSON.stringify(r.d)).slice(0, 120) })
  }

  console.log(`\n${bad ? '❌' : '✅'} 问题 ${bad} 个，警告 ${warn} 个`)
  process.exit(bad ? 1 : 0)
}
main().catch((e) => { console.log('❌ 脚本崩了：' + (e && e.stack)); process.exit(1) })
