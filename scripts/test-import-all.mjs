// 整库导出 / 导入（换电脑搬家）回归测试
//
// 为什么要有这个：这条链是「换电脑、换老板、备份留档」唯一的活路，
// 但它以前一次都没进过 CI —— 结果 2026-11-30 老板在网页上点「导入账套」，
// 一直失败，而 CI 全绿。
//
// 那次真正的两个毛病：
//   1. 整库包里带了 backups / backup_parts（本机快照）。12 行就 1.9MB，
//      占整个包的 79% —— 厂里网慢，2.48MB 传不完，前端 20 秒超时直接掐断。
//      现在这几张「只对这台机器有意义」的表不导出（EXPORT_LOCAL_SKIP）。
//   1b. 第 36 轮补：uploads / upload_parts（切片上传的临时货，内容是原始 Excel 的 base64，
//      TTL 120 分钟、传完就删）也在里面。实测一个库 14 行就 3.5MB，比整本账大 10 倍 ——
//      不剔掉的话「包体 < 1.5MB」这条断言会被临时文件顶破，而且换机器恢复会把
//      目标机器正在传的那次上传顶掉。
//   2. 前端 20 秒超时对大包不够用。现在 /import-all /export-all 这些给 3 分钟。
//
// 断言：
//   1. 导出的包有 kind 标记、有 tables，且不含 backups / backup_parts / op_dedupe
//   2. local_skip 里明说是哪几张没带（用户能看见，不是悄悄少）
//   3. 包体不含备份快照 → 体积明显小于「全表」口径
//   4. 同一个包导回同一本账：ok=true、failed 为空、行数 > 0
//   5. 导入前后业务表的行数不变（audit_log 会因为「整库恢复」多一条，不算）
//   6. 导入前后应收未收金额一分不差
//   7. 不是本系统的包 → 400 拒绝，不能把整库清空
//   8. replace 模式没写「覆盖」两个字 → 400 拒绝
//
// 用法：node scripts/test-import-all.mjs [--base http://127.0.0.1:8791] [--key 8888]

const args = process.argv.slice(2)
const arg = (name, dflt) => {
  const i = args.indexOf('--' + name)
  return i >= 0 && args[i + 1] ? args[i + 1] : dflt
}
const BASE = arg('base', 'http://127.0.0.1:8791').replace(/\/$/, '')
const KEY = arg('key', '8888')
const H = { 'X-Access-Key': KEY, 'Content-Type': 'application/json' }

let pass = 0
const bad = []
const ok = (msg) => { pass++; console.log('  ✅ ' + msg) }
const no = (msg, detail) => { bad.push(msg); console.log('  ❌ ' + msg + (detail === undefined ? '' : ' → ' + JSON.stringify(detail))) }
const eq = (label, got, want) => (String(got) === String(want) ? ok(`${label} = ${want}`) : no(`${label} 应为 ${want}`, got))

const call = async (method, p, body) => {
  const r = await fetch(BASE + p, { method, headers: H, body: body === undefined ? undefined : JSON.stringify(body) })
  let d = null
  try { d = await r.json() } catch (e) { d = null }
  return { status: r.status, d }
}

// 业务表：导入前后行数必须一样。audit_log 不算（导入本身会记一条），
// backups / backup_parts 也不算（本来就不进包）。
const BIZ = ['orders', 'payables', 'ledger', 'advances', 'expenses', 'customers', 'categories',
  'accounts', 'party_terms', 'month_report', 'dunning_log', 'writeoffs']

const main = async () => {
  console.log('整库导出 / 导入（换电脑搬家）')

  // 先记下导入前的应收口径，后面比对
  const before = await call('GET', '/ar-summary')
  eq('导入前 /ar-summary', before.status, 200)
  const beforeOpen = before.d && before.d.open_amount

  // 1. 导出
  const ex = await call('GET', '/export-all')
  eq('导出状态', ex.status, 200)
  eq('导出 ok', ex.d && ex.d.ok, true)
  eq('包有 kind 标记', ex.d && ex.d.kind, 'factory-accounting-full')
  const tabs = Object.keys((ex.d && ex.d.tables) || {})
  eq('包里不止一张表', tabs.length > 5, true)
  eq('包里没有 backups', tabs.includes('backups'), false)
  eq('包里没有 backup_parts', tabs.includes('backup_parts'), false)
  eq('包里没有 op_dedupe', tabs.includes('op_dedupe'), false)
  eq('包里没有 uploads', tabs.includes('uploads'), false)
  eq('包里没有 upload_parts', tabs.includes('upload_parts'), false)
  const skip = (ex.d && ex.d.local_skip) || []
  eq('local_skip 说明剔除了 5 张', skip.length, 5)
  eq('local_skip 里有 backups', skip.includes('backups'), true)
  eq('local_skip 里有 upload_parts', skip.includes('upload_parts'), true)

  const pkgText = JSON.stringify(ex.d)
  const mb = pkgText.length / 1048576
  console.log(`  包体：${mb.toFixed(2)}MB / ${tabs.length} 张表 / ${ex.d.rows_total} 行`)
  // 没带备份快照，包应该很轻。真库上「带备份」会到 2MB+，这里守住 1.5MB
  eq('包体不含备份快照（< 1.5MB）', mb < 1.5, true)

  const counts = ex.d.counts || {}
  const beforeCounts = {}
  for (const t of BIZ) if (counts[t] !== undefined) beforeCounts[t] = counts[t]

  // 2. 把同一个包导回同一本账（相当于「自己恢复自己」，最安全的往返验证）
  const im = await call('POST', '/import-all', { pkg: ex.d, mode: 'replace', confirm: '覆盖' })
  eq('导入状态', im.status, 200)
  eq('导入 ok', im.d && im.d.ok, true)
  eq('导入没有失败的表', ((im.d && im.d.failed) || []).length, 0)
  eq('导入写入了行', (im.d && im.d.rows) > 0, true)
  eq('导入后 /ar-summary 未收金额不变', (await call('GET', '/ar-summary')).d.open_amount, beforeOpen)

  // 3. 再导一次，业务表行数必须一模一样（不能越导越多）
  const ex2 = await call('GET', '/export-all')
  eq('二次导出 ok', ex2.d && ex2.d.ok, true)
  const counts2 = (ex2.d && ex2.d.counts) || {}
  let same = 0
  for (const t of Object.keys(beforeCounts)) {
    if (String(counts2[t]) === String(beforeCounts[t])) same++
    else no(`${t} 行数变了`, { before: beforeCounts[t], after: counts2[t] })
  }
  eq('业务表行数全部不变', same, Object.keys(beforeCounts).length)

  // 4. 坏包必须被挡住（不能清库）
  const badPkg = await call('POST', '/import-all', { pkg: { kind: 'whatever', tables: {} }, mode: 'replace', confirm: '覆盖' })
  eq('非本系统的包被拒（400）', badPkg.status, 400)
  const noConfirm = await call('POST', '/import-all', { pkg: ex.d, mode: 'replace' })
  eq('没写「覆盖」被拒（400）', noConfirm.status, 400)

  console.log('')
  if (bad.length) {
    console.log(`❌ 整库导入：${pass} 项通过，${bad.length} 项失败`)
    for (const b of bad) console.log('   · ' + b)
    process.exit(1)
  }
  console.log(`✅ 整库导入：${pass} 项全部通过`)
}

main().catch((e) => { console.error('❌ 跑挂了：' + ((e && e.stack) || e)); process.exit(1) })
