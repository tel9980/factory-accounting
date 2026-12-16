// 金额输入不许静默变 0 —— 「3千」「1.2万」「8,000」这类写法必须按填的数记，认不出就报错。
//
// 为什么单独一个脚本：第 70 轮在干净库跑完整闭环时发现，用户填「3千」，
// num() 解析成 NaN → 0，接口回 ok，账上记一笔 0 元，界面还显示成功。
// 这类错不报错、不崩、只是数字悄悄变成 0，最贵也最难查 —— 老板对着两个数怀疑半天。
//
// 这个脚本对**每一个收金额的写接口**各发一次「带中文单位/千分位的金额」，
// 要求：要么按填的数正确记账，要么明确 400（code=bad_amount），**不许回 ok 然后记 0**。
//
// 用法：node scripts/test-money-input.mjs [--base http://127.0.0.1:8791] [--key 8888]

const args = process.argv.slice(2)
const arg = (name, dflt) => {
  const i = args.indexOf('--' + name)
  return i >= 0 && args[i + 1] ? args[i + 1] : dflt
}
const BASE = arg('base', 'http://127.0.0.1:8791').replace(/\/$/, '')
const KEY = arg('key', '8888')
const TODAY = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10)
const MONTH = TODAY.slice(0, 7)
const TAG = '金测' + Date.now().toString(36).replace(/[0-9]/g, (d) => 'abcdefghij'[Number(d)]).slice(-4)

let pass = 0
const bad = []
const ok = (m) => { pass++; console.log('  ✅ ' + m) }
const no = (m, d) => { bad.push(m); console.log('  ❌ ' + m + (d === undefined ? '' : ' → ' + JSON.stringify(d).slice(0, 300))) }
const yes = (label, cond, d) => (cond ? ok(label) : no(label, d))
const r2 = (v) => Math.round((Number.isFinite(Number(v)) ? Number(v) : 0) * 100) / 100
const num2 = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0)
// 各接口的列表形状不统一：有的直接回数组（/ar /transfers），有的包一层（{list}/{rows}/{orders}）
const rowsOf = (d) => (Array.isArray(d) ? d : ((d && (d.list || d.rows || d.orders || d.accounts)) || []))

const call = async (method, p, body, key) => {
  const r = await fetch(BASE + p, {
    method,
    headers: { 'X-Access-Key': key || KEY, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  })
  const txt = await r.text()
  let d = null
  try { d = JSON.parse(txt) } catch (e) { d = { raw: String(txt).slice(0, 200) } }
  return { s: r.status, d }
}
const get = (p) => call('GET', p)
const post = (p, b) => call('POST', p, b)
const patch = (p, b) => call('PATCH', p, b)

// 核心断言：一次「填了带单位金额」的调用，必须是「正确记账」或「明确 400」，不能是「ok 但记 0」。
//   res: 接口返回    label: 说明    opts.readBack: async () => 实际落库金额
//   opts.want: 期望落库的金额（解析正确的话）
const expectMoney = async (label, res, opts) => {
  const o = opts || {}
  // 1) 明确报错 → 合格（只要不是「静默当 0」）
  if (res.s === 400) {
    if (res.d && res.d.code === 'bad_amount') return ok(label + '：认不出就明确 400（bad_amount）')
    return no(label + '：400 但没给 code=bad_amount', res.d)
  }
  // 2) 其它错误码（403 锁月 / 404 单据不存在等）—— 本脚本场景都是新建，不该出现
  if (res.s >= 400) return no(label + `：非预期错误 ${res.s}`, res.d)
  // 3) 成功 → 必须真的按填的数记账，不能是 0
  if (o.readBack) {
    const got = r2(await o.readBack())
    if (o.want !== undefined) {
      if (Math.abs(got - r2(o.want)) <= 0.011) return ok(label + `：按填的数记了 ${got}`)
      return no(label + `：落库 ${got}，应为 ${r2(o.want)}（疑似被静默改写）`, res.d)
    }
    if (got === 0) return no(label + '：回 ok 但落库是 0（静默吞掉金额）', res.d)
    return ok(label + `：落库 ${got}（非 0）`)
  }
  ok(label + '：接口接受')
}

async function run() {
  console.log(`\n金额输入回归 —— ${BASE}（账套口令 ${KEY}）\n`)

  // ── 0. 前置：拿几个账户 id（转账、收款都要用） ──
  const accs = await get('/accounts')
  const accList = rowsOf(accs.d)
  const accA = accList[0] && accList[0].id
  const accB = accList[1] && accList[1].id
  yes('有至少两个账户可用来测转账', accList.length >= 2, accList.length)

  // ── 1. 转账：'3千' 必须记 3000，不是 0 ──
  if (accA && accB) {
    const r1 = await post('/transfers', { from: accA, to: accB, amount: '3千', date: TODAY, remark: TAG + '千元转账', client_id: TAG + '-t1' })
    await expectMoney('转账 3千', r1, {
      want: 3000,
      readBack: async () => {
        const l = await get('/transfers?limit=200')
        const rows = rowsOf(l.d)
        const hit = rows.find((x) => String(x.remark || '').indexOf(TAG + '千元转账') >= 0)
        return hit ? hit.amount : 0
      }
    })
    // 1.2万
    const r1b = await post('/transfers', { from: accA, to: accB, amount: '1.2万', date: TODAY, remark: TAG + '万二转账', client_id: TAG + '-t2' })
    await expectMoney('转账 1.2万', r1b, {
      want: 12000,
      readBack: async () => {
        const l = await get('/transfers?limit=200')
        const rows = rowsOf(l.d)
        const hit = rows.find((x) => String(x.remark || '').indexOf(TAG + '万二转账') >= 0)
        return hit ? hit.amount : 0
      }
    })
  }

  // ── 2. 开单：price '1.5万' 必须记 15000 ──
  const order = await post('/orders', { customer: TAG + '客户甲', item_name: TAG + '货', price: '1.5万', date: TODAY, client_id: TAG + '-o1' })
  let orderId = (order.d && (order.d.id || order.d.order_id)) || 0
  if (!orderId) {
    const ar = await get('/ar?status=all&limit=200')
    const rows = rowsOf(ar.d)
    const hit = rows.find((x) => String(x.customer || '').indexOf(TAG + '客户甲') >= 0)
    orderId = hit ? hit.id : 0
  }
  await expectMoney('开单单价 1.5万', order, {
    want: 15000,
    readBack: async () => {
      if (!orderId) return 0
      const ar = await get('/ar?status=all&limit=200')
      const rows = rowsOf(ar.d)
      const hit = rows.find((x) => num2(x.id) === num2(orderId))
      return hit ? hit.price : 0
    }
  })

  // ── 3. 收款：'8千' 必须记 8000 ──
  if (orderId) {
    const rc = await post(`/orders/${orderId}/receive`, { amount: '8千', date: TODAY, client_id: TAG + '-r1' })
    await expectMoney('收款 8千', rc, {
      want: 8000,
      readBack: async () => {
        const ar = await get('/ar?status=all&limit=200')
        const rows = rowsOf(ar.d)
        const hit = rows.find((x) => num2(x.id) === num2(orderId))
        return hit ? hit.paid : 0
      }
    })
  }

  // ── 4. 信用额度：'5万' 必须存 50000，不许存 0 ──
  const cl = await post('/credit-limits', { party: TAG + '客户乙', limit_amount: '5万' })
  await expectMoney('信用额度 5万', cl, {
    want: 50000,
    readBack: async () => {
      const l = await get('/credit-limits')
      const rows = (l.d && l.d.limits) || []
      const hit = rows.find((x) => String(x.party || '').indexOf(TAG + '客户乙') >= 0)
      return hit ? hit.limit_amount : 0
    }
  })

  // ── 5. 月目标：'30万' 必须记 300000 ──
  const tg = await post('/target', { month: MONTH, receive: '30万', order_add: '50万' })
  await expectMoney('月目标收款 30万', tg, {
    want: 300000,
    readBack: async () => {
      const t = await get('/target?month=' + MONTH)
      return (t.d && t.d.receive_target) || 0
    }
  })

  // ── 6. 发票：'8千' 开票金额必须记 8000 ──
  if (orderId) {
    // 先收满这张单，才能开票
    await post(`/orders/${orderId}/receive`, { amount: '7千', date: TODAY, client_id: TAG + '-r2' })
    const inv = await post('/invoices', { type: 'out', party: TAG + '客户甲', amount: '8千', date: TODAY, no: TAG + '-inv' })
    await expectMoney('发票金额 8千', inv, {
      want: 8000,
      readBack: async () => {
        const l = await get('/invoices?limit=200')
        const rows = rowsOf(l.d)
        const hit = rows.find((x) => String(x.no || '') === TAG + '-inv')
        return hit ? hit.amount : 0
      }
    })
  }

  // ── 7. 乱填必须 400（不许 ok + 记 0）──
  if (accA && accB) {
    const junk = await post('/transfers', { from: accA, to: accB, amount: '五万', date: TODAY, client_id: TAG + '-j1' })
    await expectMoney('转账「五万」（中文数字，暂不支持）', junk, {})
    const junk2 = await post('/credit-limits', { party: TAG + '客户丙', limit_amount: 'abc' })
    await expectMoney('信用额度「abc」', junk2, {})
  }

  // ── 8. 空白金额：转账不该回 ok 记 0 ──
  if (accA && accB) {
    const blank = await post('/transfers', { from: accA, to: accB, amount: '', date: TODAY, client_id: TAG + '-b1' })
    yes('转账空金额被拒（400/明确报错）', blank.s >= 400, blank.s + ' ' + JSON.stringify(blank.d || {}).slice(0, 120))
  }

  // ── 9. 千分位：'8,000' 也要对 ──
  if (accA && accB) {
    const th = await post('/transfers', { from: accA, to: accB, amount: '8,000', date: TODAY, remark: TAG + '千分位转账', client_id: TAG + '-t3' })
    await expectMoney('转账 8,000', th, {
      want: 8000,
      readBack: async () => {
        const l = await get('/transfers?limit=200')
        const rows = rowsOf(l.d)
        const hit = rows.find((x) => String(x.remark || '').indexOf(TAG + '千分位转账') >= 0)
        return hit ? hit.amount : 0
      }
    })
  }

  // ── 10. 借支退回「3千」：不许静默按「全额结清」──
  // 这是本轮最危险的一处：以前 num('3千') → 0 → 非正数 → 直接按 remain 全额结清。
  // 借 5000、说「还 3 千」，账上把 5000 整个销掉，还不报错。
  {
    const ln = await post('/loans', { staff: TAG + '小王', amount: 5000, date: TODAY, client_id: TAG + '-l1' })
    const lrow = rowsOf((await get('/loans?limit=200')).d).find((x) => String(x.staff || '').indexOf(TAG + '小王') >= 0)
    const loanId = (ln.d && ln.d.id) || (lrow && lrow.id)
    if (!loanId) no('借支退回测试：没拿到借支 id', ln.d)
    else {
      const back = await post(`/loans/${loanId}/return`, { amount: '3千', date: TODAY })
      await expectMoney('借支退回 3千', back, {
        want: 3000,
        readBack: async () => {
          const row = rowsOf((await get('/loans?limit=200')).d).find((x) => num2(x.id) === num2(loanId))
          return row ? row.returned : 0
        }
      })
    }
  }

  // ── 11. 账户期初「1万」：不许建成 0 期初 ──
  {
    const nm = TAG + '账户丁'
    const ac = await post('/accounts', { name: nm, kind: 'cash', opening: '1万' })
    await expectMoney('新账户期初 1万', ac, {
      want: 10000,
      readBack: async () => {
        const row = rowsOf((await get('/accounts')).d).find((x) => String(x.name || '') === nm)
        return row ? row.opening : 0
      }
    })
  }

  // ── 12. 预收「5千」：不许记 0 ──
  {
    const nm = TAG + '客户戊'
    const ad = await post('/advances', { type: 'in', party: nm, amount: '5千', date: TODAY, client_id: TAG + '-ad1' })
    await expectMoney('预收 5千', ad, {
      want: 5000,
      readBack: async () => {
        const row = rowsOf((await get('/advances?limit=200')).d).find((x) => String(x.party || '').indexOf(nm) >= 0)
        return row ? row.amount : 0
      }
    })
  }

  // ── 13. 应收核销「8百」：不许静默按「全额核销」──
  // 和借支退回同一类坑：以前 amount 认不出 → 0 → falsy → 按 unpaid 全额抹账。
  {
    const cu = TAG + '客户己'
    const od = await post('/orders', { customer: cu, item_name: TAG + '货己', price: 1000, date: TODAY, client_id: TAG + '-o2' })
    let oid = (od.d && od.d.id) || 0
    if (!oid) {
      const hit = rowsOf((await get('/ar?status=all&limit=200')).d).find((x) => String(x.customer || '').indexOf(cu) >= 0)
      oid = hit ? hit.id : 0
    }
    if (!oid) no('核销测试：没拿到应收 id', od.d)
    else {
      const wo = await post(`/orders/${oid}/writeoff`, { amount: '8百', reason: TAG + '核销' })
      await expectMoney('应收核销 8百', wo, {
        want: 800,
        readBack: async () => {
          const row = rowsOf((await get('/ar?status=all&limit=200')).d).find((x) => num2(x.id) === num2(oid))
          return row ? row.written_off : 0
        }
      })
    }
  }

  // ── 14. 整户收款「3千」：不许记 0 ──
  {
    const cu = TAG + '客户庚'
    await post('/orders', { customer: cu, item_name: TAG + '货庚', price: 4000, date: TODAY, client_id: TAG + '-o3' })
    const rb = await post('/receive-batch', { customer: cu, amount: '3千', date: TODAY, client_id: TAG + '-rb1' })
    // 整户收款没有单条「收款额」可读，就把这个客户所有单的 paid 加起来看够不够 3000
    await expectMoney('整户收款 3千', rb, {
      want: 3000,
      readBack: async () => {
        const rows = rowsOf((await get('/ar?status=all&limit=300')).d)
          .filter((x) => String(x.customer || '').indexOf(cu) >= 0)
        return rows.reduce((a, x) => a + num2(x.paid), 0)
      }
    })
  }

  // ── 15. 改单：改金额/成本/税额也要认「1.2万」「3千」 ──
  // 第 71 轮 P1-3：这三处以前是 num(price, o.price) / num(cost) / taxOf(...,body.tax_amt,...)，
  // 填「1.2万」认不出就**悄悄用回原值**（或把成本清零），接口还回 ok。
  {
    const cu = TAG + '客户改单'
    const od = await post('/orders', { customer: cu, item_name: TAG + '货改', price: 10000, date: TODAY, client_id: TAG + '-o4' })
    const rows = rowsOf((await get('/ar?status=all&limit=300')).d)
    const oid = (rows.find((x) => String(x.customer || '') === cu) || {}).id
    if (!oid) no('改单测试：没拿到应收 id', od.d)
    else {
      const priceRead = async () => {
        const row = rowsOf((await get('/ar?status=all&limit=300')).d).find((x) => num2(x.id) === num2(oid))
        return row ? row.price : 0
      }
      const pr = await patch(`/orders/${oid}`, { price: '1.2万' })
      await expectMoney('改单金额 1.2万', pr, { want: 12000, readBack: priceRead })
      const prBad = await patch(`/orders/${oid}`, { price: 'abc' })
      yes('改单金额填 abc 明确 400 且不改数', prBad.s === 400 && prBad.d && prBad.d.code === 'bad_amount' && r2(await priceRead()) === 12000, prBad.d)
      const costRead = async () => {
        const row = rowsOf((await get('/ar?status=all&limit=300')).d).find((x) => num2(x.id) === num2(oid))
        return row ? row.cost : 0
      }
      const co = await patch(`/orders/${oid}`, { cost: '3千' })
      await expectMoney('改单成本 3千', co, { want: 3000, readBack: costRead })
      const tx = await patch(`/orders/${oid}`, { tax_amt: '8百' })
      await expectMoney('改单税额 8百', tx, {
        want: 800,
        readBack: async () => {
          const row = rowsOf((await get('/ar?status=all&limit=300')).d).find((x) => num2(x.id) === num2(oid))
          return row ? row.tax_amt : 0
        }
      })
      const txBad = await patch(`/orders/${oid}`, { tax_amt: 'abc' })
      yes('改单税额填 abc 明确 400', txBad.s === 400 && txBad.d && txBad.d.code === 'bad_amount', txBad.d)
    }
  }

  // ── 16. 固定资产原值「12万」：以前 num('12万')=0 → 直接拒「原值必须大于 0」 ──
  {
    const as = await post('/assets', { name: TAG + '机床', cost: '12万', buy_date: TODAY })
    await expectMoney('固定资产原值 12万', as, {
      want: 120000,
      readBack: async () => {
        const row = rowsOf((await get('/assets')).d).find((x) => String(x.name || '') === TAG + '机床')
        return row ? row.cost : 0
      }
    })
    const asBad = await post('/assets', { name: TAG + '坏机床', cost: 'abc', buy_date: TODAY })
    yes('固定资产原值填 abc 明确 400', asBad.s === 400 && asBad.d && asBad.d.code === 'bad_amount', asBad.d)
  }

  // ── 17. 固定支出「3千」/ 预算额度「8百」 ──
  {
    const fx = await post('/fixed', { amount: '3千', category: '维修', day: 5, remark: TAG + '固定' })
    await expectMoney('固定支出 3千', fx, {
      want: 3000,
      readBack: async () => {
        const row = rowsOf((await get('/fixed')).d).find((x) => String(x.remark || '') === TAG + '固定')
        return row ? row.amount : 0
      }
    })
    const bd = await post('/budgets', { category: '维修', amount: '8百' })
    await expectMoney('预算额度 8百', bd, {
      want: 800,
      readBack: async () => {
        const row = rowsOf((await get('/budgets')).d).find((x) => String(x.category || '') === '维修')
        return row ? row.amount : 0
      }
    })
    const fxb = await post('/fixed', { amount: 'abc', category: '维修', day: 6 })
    yes('固定支出填 abc 明确 400', fxb.s === 400 && fxb.d && fxb.d.code === 'bad_amount', fxb.d)
  }

  // ── 18. 借款本金「5万」/ 上缴税款「1.3千」 ──
  {
    const db = await post('/debts', { principal: '5万', start_date: TODAY, lender: TAG + '张老板' })
    await expectMoney('借款本金 5万', db, {
      want: 50000,
      readBack: async () => {
        const dd = (await get('/debts')).d
        const row = ((dd && dd.debts) || []).find((x) => String(x.lender || '').indexOf('张老板') >= 0)
        return row ? row.principal : 0
      }
    })
    const dbb = await post('/debts', { principal: 'abc', start_date: TODAY })
    yes('借款本金填 abc 明确 400', dbb.s === 400 && dbb.d && dbb.d.code === 'bad_amount', dbb.d)
    const trm = await post('/tax-remit', { amount: '1.3千', kind: 'vat', date: TODAY, client_id: TAG + '-tx1' })
    await expectMoney('上缴税款 1.3千', trm, {
      want: 1300,
      readBack: async () => num2(trm.d && trm.d.amount)
    })
    const trmb = await post('/tax-remit', { amount: 'abc', kind: 'vat', date: TODAY, client_id: TAG + '-tx2' })
    yes('上缴税款填 abc 明确 400', trmb.s === 400 && trmb.d && trmb.d.code === 'bad_amount', trmb.d)
  }

  console.log('')
  if (bad.length) {
    console.log(`❌ 金额输入 ${bad.length} 项失败：`)
    bad.forEach((x) => console.log('   · ' + x))
    process.exit(1)
  }
  console.log(`✅ 金额输入 ${pass} 项全部通过`)
}

run().catch((e) => { console.error('测试脚本自己挂了：', (e && e.stack) || e); process.exit(1) })
