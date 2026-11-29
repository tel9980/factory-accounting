#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""一次性补丁：A1 上月套用开单 / A2 导入沿用上月金额 / A3 客户置顶+拼音首字母。

用法：python3 scripts/_patch_a123.py            # 只检查锚点，不写文件
      python3 scripts/_patch_a123.py --write    # 真写（自动备份 .bak-a123）
"""
import io
import os
import re
import shutil
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BE = os.path.join(ROOT, 'backend', 'index.js')
SCHEMA = os.path.join(ROOT, 'backend', 'schema.sql')
MIG = os.path.join(ROOT, 'backend', 'migrations', '0005_party_pin.sql')

WRITE = '--write' in sys.argv


def rep(text, old, new, n=1, label=''):
    cnt = text.count(old)
    if cnt != n:
        raise SystemExit('锚点不对（%s）：期望 %d 处，实际 %d 处\n---\n%s' % (label, n, cnt, old[:200]))
    return text.replace(old, new, n)


# ────────────────────────────────────────────────────────────
# 1) 公共代码：日期按月平移、金额沿用、拼音首字母
# ────────────────────────────────────────────────────────────
HELPERS = r'''
// ════════════════════════════════════════════════════════════
// A1/A2/A3 公共件（2026-11 一人财务 70 客户那一轮加的）
//   · 按月平移日期、按月份取上年同月
//   · 拼音首字母（只覆盖常用姓氏与行业用字：命中就快，没命中只是搜不到，不会搜错）
// ════════════════════════════════════════════════════════════
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/
const ymOf = (iso) => String(iso || '').slice(0, 7)
const lastMonthOf = (iso) => {
  const y = num(String(iso || '').slice(0, 4))
  const m = num(String(iso || '').slice(5, 7))
  return m <= 1 ? (y - 1) + '-12' : y + '-' + String(m - 1).padStart(2, '0')
}
// 「2026-10-31」平移到「2026-11」→「2026-11-30」（月末自动收边，不会出现 11-31）
function shiftMonth(iso, toMonth) {
  const s = String(iso || '')
  if (!s) return ''
  const day = num(s.slice(8, 10)) || 1
  const tail = s.length > 10 ? s.slice(10) : ''
  const y = num(toMonth.slice(0, 4))
  const m = num(toMonth.slice(5, 7))
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
  const d = Math.min(Math.max(day, 1), last)
  return toMonth + '-' + String(d).padStart(2, '0') + tail
}

const PY_CHARS = {
  a: '安阿', b: '白包宝北本毕边兵波博步部',
  c: '才蔡曹柴常厂畅超朝陈成程诚川传春崔村', d: '达大代戴单党刀德邓狄东董都杜段多',
  e: '鄂', f: '发法帆范方房费丰冯凤福付阜富',
  g: '甘高戈格葛工公宫龚古谷顾关冠广贵郭国', h: '海韩杭昊浩何和河贺恒红宏洪侯胡湖沪华化怀淮环黄惠霍',
  j: '机电建剑江姜蒋交焦杰捷金锦京晶精景九久菊巨军均俊', k: '开凯康柯科克孔库匡邝昆',
  l: '来兰蓝老雷冷黎李理力立丽利连联梁辽林凌刘柳龙隆卢鲁陆路吕律罗洛骆', m: '马麦满毛贸茂梅美门蒙孟米苗民敏明模木慕牟',
  n: '南倪聂宁牛农诺', o: '欧', p: '潘庞裴彭皮品平蒲普',
  q: '七齐祁钱强乔秦青清庆邱秋屈全泉', r: '仁任荣如瑞润',
  s: '三桑森沙山陕商上邵佘申深沈升盛师石时实史士守书舒双水顺硕思四川松宋苏塑穗孙',
  t: '台泰谭汤唐陶特滕腾天通同铜图涂屠', w: '万汪王威韦伟卫魏温文问翁吴五伍武务物',
  x: '西习席夏先祥向项肖谢辛新信兴星邢熊徐许旭宣薛勋',
  y: '压雅亚延严言颜杨阳姚耀业叶一亦易益义尹应英盈永勇友于余鱼俞宇玉育元原袁源远苑岳云运',
  z: '杂再臧昝泽增翟展湛张章招赵浙贞振镇正郑政志智中忠钟众洲周朱诸竹主祝庄卓子紫自宗邹祖尊'
}
const PY_MAP = (() => {
  const m = Object.create(null)
  for (const k of Object.keys(PY_CHARS)) for (const ch of PY_CHARS[k]) if (!m[ch]) m[ch] = k
  return m
})()
// 「华兴五金」→ hxwj；英文数字原样小写；认不出的字记 '?'（只影响搜得到搜不到）
const initialsOf = (name) => {
  let s = ''
  for (const ch of String(name || '')) {
    if (/[A-Za-z0-9]/.test(ch)) s += ch.toLowerCase()
    else if (PY_MAP[ch]) s += PY_MAP[ch]
    else if (/[\s\-_（()）·、,，.。]/.test(ch)) continue
    else s += '?'
  }
  return s
}

// A2：某类型、某月份、每个单位合计多少钱（应收按订单、应付按应付单）
async function partyMonthTotals(db, type, month) {
  const isAp = type === 'ap_recon' || type === 'ap'
  const sql = isAp
    ? "SELECT supplier AS n, SUM(COALESCE(amount,0)) AS s, COUNT(*) AS c FROM payables WHERE substr(created_at,1,7)=? GROUP BY supplier"
    : "SELECT customer AS n, SUM(COALESCE(price,0)) AS s, COUNT(*) AS c FROM orders WHERE substr(created_at,1,7)=? GROUP BY customer"
  const r = await db.prepare(sql).bind(month).all().catch(() => ({ results: [] }))
  const m = Object.create(null)
  for (const x of (r.results || [])) {
    const n = String(x.n == null ? '' : x.n).trim()
    if (n) m[n] = { sum: round2(num(x.s)), cnt: num(x.c) }
  }
  return m
}

// A2：把「有单位、但金额空着」的行，用上月同单位金额补上。
// 只补空行 —— 已经填了数的行一个字都不动（怕把用户手敲的数冲掉）。
// 返回补了几行、以及每行补的依据，前端拿去做提示。
async function fillLastAmounts(db, type, rows, months) {
  const out = { rows, filled: 0, skipped: 0, month: '', list: [] }
  if (!(type === 'ar_recon' || type === 'ap_recon')) return out
  const want = Array.isArray(months) && months.length ? months : [lastMonthOf(todayIso())]
  const maps = []
  for (const mo of want) maps.push({ month: mo, m: await partyMonthTotals(db, type, mo) })
  out.month = want.join(' / ')
  for (const row of rows) {
    if (!Array.isArray(row)) continue
    const name = String(row[0] == null ? '' : row[0]).trim()
    const amt = String(row[1] == null ? '' : row[1]).trim()
    if (!name || (amt !== '' && num(amt) > 0)) continue
    const hit = maps.find((x) => x.m[name] && x.m[name].sum > 0)
    if (!hit) { out.skipped++; continue }
    row[1] = hit.m[name].sum
    out.filled++
    out.list.push({ party: name, amount: hit.m[name].sum, cnt: hit.m[name].cnt, month: hit.month })
  }
  return out
}
'''

# ────────────────────────────────────────────────────────────
# 2) A1：POST /orders/copy-month
# ────────────────────────────────────────────────────────────
COPY_MONTH = r'''
// ── A1：上月单子一键复制到本月（70 家每月单子结构一样，重录纯是浪费）──
// 只复制「单子骨架」：客户 / 品名 / 金额 / 成本 / 日期错位到本月 / 到期日跟着错位。
// 一律 status=0、paid=0 —— 复制出来的是「本月待加工的新单」，不是把上月的收款也搬过来。
// 已经在本月录过一模一样的（同客户同品名同金额）自动跳过，重复点两下不会翻倍。
app.post('/orders/copy-month', async (c) => {
  const db = c.env.DB
  const b = await c.req.json().catch(() => ({}))
  const from = String(b.from || '').trim()
  const to = String(b.to || '').trim()
  if (!MONTH_RE.test(from) || !MONTH_RE.test(to)) return c.json({ error: '月份要写成 2026-11 这样' }, 400)
  if (from === to) return c.json({ error: '「从哪个月」和「到哪个月」不能是同一个月' }, 400)
  if (from > to) return c.json({ error: '「从哪个月」要在「到哪个月」前面' }, 400)
  if (await isMonthLocked(db, to).catch(() => false)) {
    return c.json({ error: to + ' 已经结账锁定了，解不了锁就换个月份', code: 'month_locked' }, 403)
  }
  const pick = (v) => (Array.isArray(v) ? v.map((x) => String(x == null ? '' : x).trim()).filter(Boolean) : [])
  const only = pick(b.parties)
  const skip = pick(b.exclude)
  let rows = []
  try {
    const rs = await db.prepare(
      'SELECT customer,item_name,price,cost,due_date,operator,deliver_date,ar_cat,tax_kind,tax_rate,tax_amt,created_at FROM orders WHERE substr(created_at,1,7)=? ORDER BY customer, id'
    ).bind(from).all()
    rows = rs.results || []
  } catch (e) { return c.json({ error: '读上月单子失败：' + String(e.message || e) }, 500) }
  rows = rows.filter((r) => {
    const n = String(r.customer || '').trim()
    if (!n) return false
    if (only.length && only.indexOf(n) < 0) return false
    if (skip.length && skip.indexOf(n) >= 0) return false
    return true
  })
  // 本月已有的（同客户+同品名+同金额）当作「已经有了」，跳过，不去重录
  const seen = new Set()
  try {
    const ex = await db.prepare('SELECT customer,item_name,price FROM orders WHERE substr(created_at,1,7)=?').bind(to).all()
    for (const r of (ex.results || [])) {
      seen.add(String(r.customer || '').trim() + '\u0001' + String(r.item_name || '').trim() + '\u0001' + round2(num(r.price)).toFixed(2))
    }
  } catch (e) { /* 老库读不到就当作没有 */ }
  const plan = []
  const already = []
  for (const r of rows) {
    const cus = String(r.customer || '').trim()
    const it = String(r.item_name || '').trim()
    const pr = round2(num(r.price))
    const key = cus + '\u0001' + it + '\u0001' + pr.toFixed(2)
    if (seen.has(key)) { already.push({ customer: cus, item_name: it, price: pr }); continue }
    seen.add(key)
    plan.push({
      customer: cus,
      item_name: it,
      price: pr,
      cost: round2(num(r.cost)),
      operator: String(r.operator || ''),
      ar_cat: String(r.ar_cat || ''),
      tax_kind: String(r.tax_kind || ''),
      tax_rate: num(r.tax_rate),
      tax_amt: round2(num(r.tax_amt)),
      created_at: shiftMonth(r.created_at || (from + '-01'), to),
      due_date: r.due_date ? shiftMonth(r.due_date, to) : null,
      deliver_date: r.deliver_date ? shiftMonth(r.deliver_date, to) : null
    })
  }
  const totalAmt = round2(plan.reduce((a, x) => a + x.price, 0))
  const groups = {}
  for (const x of plan) groups[x.customer] = round2((groups[x.customer] || 0) + x.price)
  const head = { ok: true, from, to, count: plan.length, amount: totalAmt, skipped: already.length, parties: Object.keys(groups).length }
  if (b.dry === true || b.preview === true) {
    return c.json(Object.assign({ dry: true, rows: plan.slice(0, 60), groups: Object.keys(groups).map((k) => ({ party: k, amount: groups[k] })).slice(0, 60), skipped_list: already.slice(0, 20) }, head,
      { text: plan.length ? ('把 ' + from + ' 的 ' + plan.length + ' 张单复制到 ' + to + '（' + Object.keys(groups).length + ' 家，合计 ¥' + round2(totalAmt) + '）' + (already.length ? '，本月已有 ' + already.length + ' 张自动跳过' : '')) : ('上月没有可复制的单' + (already.length ? '（本月已经都录过了）' : '')) }))
  }
  if (!plan.length) return c.json(Object.assign({ created: 0 }, head, { text: '没有需要复制的单' + (already.length ? '（本月已经都录过了）' : '') }))
  const nowIso = now()
  let created = 0
  const errs = []
  for (let i = 0; i < plan.length; i += 40) {
    const chunk = plan.slice(i, i + 40)
    const stmts = chunk.map((x) => db.prepare(
      'INSERT INTO orders (customer,item_name,price,status,paid,due_date,operator,cost,created_at,created_by,deliver_date,tax_kind,tax_rate,tax_amt,ar_cat) VALUES (?,?,?,0,0,?,?,?,?,?,?,?,?,?,?)'
    ).bind(x.customer, x.item_name, x.price, x.due_date, x.operator, x.cost, x.created_at, 'copy-month', x.deliver_date, x.tax_kind, x.tax_rate, x.tax_amt, x.ar_cat))
    try {
      await db.batch(stmts)
      created += chunk.length
    } catch (e) {
      // 整批坏了就一条一条来：宁可慢，也别把 40 张单一起丢掉
      for (const x of chunk) {
        try {
          await db.prepare('INSERT INTO orders (customer,item_name,price,status,paid,due_date,operator,cost,created_at,created_by,deliver_date,tax_kind,tax_rate,tax_amt,ar_cat) VALUES (?,?,?,0,0,?,?,?,?,?,?,?,?,?,?)')
            .bind(x.customer, x.item_name, x.price, x.due_date, x.operator, x.cost, x.created_at, 'copy-month', x.deliver_date, x.tax_kind, x.tax_rate, x.tax_amt, x.ar_cat).run()
          created++
        } catch (e2) { errs.push(x.customer + ' ' + x.item_name + '：' + String(e2.message || e2)) }
      }
    }
  }
  await logAudit(db, '复制上月单子', '订单', from + '→' + to + ' 复制 ' + created + ' 张，合计 ¥' + round2(totalAmt) + (errs.length ? ('，失败 ' + errs.length + ' 张') : ''), '', '').catch(() => {})
  return c.json(Object.assign({ created, errors: errs.slice(0, 5), error_count: errs.length }, head,
    {
      text: '复制好了 ' + created + ' 张单（' + from + '→' + to + '，合计 ¥' + round2(totalAmt) + '）。' +
        (errs.length ? errs.length + ' 张没进去，看 errors。' : '') +
        '金额照上月填的，改哪家直接点开改；收款等真收到钱再记。'
    }))
})
'''

# ────────────────────────────────────────────────────────────
# 3) A3：/party-pick 置顶 + 首字母；POST /party-pin
# ────────────────────────────────────────────────────────────
PIN_EP = r'''
// ── A3：置顶（70 个名字滚动找太费劲，常用的钉在最上面）──
app.get('/party-pins', async (c) => {
  const db = c.env.DB
  const type = c.req.query('type') === 'ap' ? 'ap' : 'ar'
  try {
    const r = await db.prepare("SELECT party, COALESCE(alias,'') AS alias, COALESCE(sort,0) AS sort FROM party_profiles WHERE COALESCE(pin,0)>0 ORDER BY COALESCE(sort,0), party").all()
    return c.json({ ok: true, type, list: (r.results || []).map((x) => ({ name: String(x.party || ''), alias: String(x.alias || ''), initial: initialsOf(x.party) })) })
  } catch (e) { return c.json({ ok: true, type, list: [], note: '这张库还没有置顶列（跑一下迁移）' }) }
})
app.post('/party-pin', async (c) => {
  const db = c.env.DB
  const b = await c.req.json().catch(() => ({}))
  const party = String(b.party || '').trim()
  if (!party) return c.json({ error: '要说是哪一家' }, 400)
  const has = await db.prepare('SELECT id, COALESCE(pin,0) AS pin FROM party_profiles WHERE party=?').bind(party).first().catch(() => null)
  const pin = (b.pin === undefined || b.pin === null || b.pin === '') ? (has && num(has.pin) ? 0 : 1) : (num(b.pin) ? 1 : 0)
  const alias = (b.alias === undefined || b.alias === null) ? null : String(b.alias).trim().slice(0, 20)
  try {
    if (has) {
      if (alias === null) await db.prepare('UPDATE party_profiles SET pin=? WHERE id=?').bind(pin, has.id).run()
      else await db.prepare('UPDATE party_profiles SET pin=?, alias=? WHERE id=?').bind(pin, alias, has.id).run()
    } else {
      await db.prepare('INSERT INTO party_profiles (party, pin, alias, created_at) VALUES (?,?,?,?)').bind(party, pin, alias || '', now()).run()
    }
  } catch (e) {
    return c.json({ error: '置顶没存上：' + String(e.message || e) + '（老库缺 pin 列，跑一下迁移）' }, 500)
  }
  return c.json({ ok: true, party, pin, alias: alias || '', initial: initialsOf(party), text: pin ? ('「' + party + '」以后钉在最前面') : ('「' + party + '」取消置顶了') })
})
'''

PICK_OLD_TAIL = """    const prof = await db.prepare("SELECT party FROM party_profiles WHERE party LIKE ? ORDER BY id DESC LIMIT ?").bind('%' + (kw || '') + '%', lim).all().catch(() => ({ results: [] }))
    for (const r of (prof.results || [])) push(r.party, { cnt: 0, hit: 'profile' })
  } catch (e) { noteFail(e, '客户名候选') }
  return c.json({ ok: true, type, kw, list: out.slice(0, lim) })
})"""

PICK_NEW_TAIL = """    // A3：英文/拼音首字母（hxwj → 华兴五金）；查的是「这个类型下所有出现过的名字」
    if (/^[a-z0-9]{1,8}$/.test(kw)) {
      const low = kw.toLowerCase()
      const all = await db.prepare('SELECT ' + col + ' AS n FROM ' + table + ' GROUP BY ' + col).all().catch(() => ({ results: [] }))
      for (const r of (all.results || [])) {
        const n = String(r.n == null ? '' : r.n).trim()
        if (n && initialsOf(n).indexOf(low) >= 0) push(n, { cnt: 0, hit: 'pinyin', initial: initialsOf(n) })
      }
      const al = await db.prepare("SELECT party, COALESCE(alias,'') AS a FROM party_profiles").all().catch(() => ({ results: [] }))
      for (const r of (al.results || [])) {
        if (String(r.a || '').toLowerCase().indexOf(low) >= 0) push(r.party, { cnt: 0, hit: 'alias' })
      }
    }
    const prof = await db.prepare("SELECT party FROM party_profiles WHERE party LIKE ? ORDER BY id DESC LIMIT ?").bind('%' + (kw || '') + '%', lim).all().catch(() => ({ results: [] }))
    for (const r of (prof.results || [])) push(r.party, { cnt: 0, hit: 'profile' })
  } catch (e) { noteFail(e, '客户名候选') }
  // A3：置顶的永远排最前面（有 kw 时也要能和 kw 对上才出现）
  let pinned = []
  try {
    const pr = await db.prepare("SELECT party, COALESCE(alias,'') AS a FROM party_profiles WHERE COALESCE(pin,0)>0 ORDER BY COALESCE(sort,0), party").all()
    const low = kw.toLowerCase()
    pinned = (pr.results || []).map((x) => ({ name: String(x.party == null ? '' : x.party).trim(), alias: String(x.a || '') }))
      .filter((x) => x.name)
      .filter((x) => !kw || x.name.indexOf(kw) >= 0 || (x.alias && x.alias.toLowerCase().indexOf(low) >= 0) || initialsOf(x.name).indexOf(low) >= 0)
      .map((x) => ({ name: x.name, cnt: 0, hit: 'pin', pin: 1 }))
  } catch (e) { /* 老库没有 pin 列就当没有置顶 */ }
  const pinnedNames = new Set(pinned.map((x) => x.name))
  const merged = pinned.concat(out.filter((x) => !pinnedNames.has(x.name)))
  return c.json({ ok: true, type, kw, list: merged.slice(0, Math.max(lim, pinned.length ? Math.min(pinned.length, 20) : lim)) })
})"""


def main():
    be = io.open(BE, encoding='utf-8').read()
    sch = io.open(SCHEMA, encoding='utf-8').read()
    orig_len = len(be)

    # 1) 公共件：放在 /party-pick 之前（那里正好是「客户名候选」一段的开头）
    anchor1 = "app.get('/party-pick', async (c) => {"
    be = rep(be, anchor1, HELPERS.strip('\n') + "\n\n" + anchor1, 1, 'helpers')

    # 2) A1 复制上月：插在 /orders 与 /orders/:id/receive 之间
    anchor2 = "app.post('/orders/:id/receive', async (c) => {"
    be = rep(be, anchor2, COPY_MONTH.strip('\n') + "\n\n" + anchor2, 1, 'copy-month')

    # 3) A3 置顶接口：挂在 /party-pick 后面（紧跟 /last-deal 之前）
    anchor3 = "app.get('/last-deal', async (c) => {"
    be = rep(be, anchor3, PIN_EP.strip('\n') + "\n\n" + anchor3, 1, 'party-pin')

    # 4) /party-pick 尾部：拼音首字母 + 置顶优先
    be = rep(be, PICK_OLD_TAIL, PICK_NEW_TAIL, 1, 'party-pick tail')

    # 5) /import-pack：金额空着沿用上月
    anchor5 = """    const bodyRows = stripHeader(rows).rows.filter((r) => (r || []).some((x) => String(x == null ? '' : x).trim() !== ''))
    if (!bodyRows.length) { out.push({ sheet: sh.name, type, empty: true, note: '这页没填数据' }); continue }"""
    new5 = anchor5 + """
    // A2：对账页里「有单位、金额空着」的行，用上月同单位金额补上（只补空行，手填的一个字都不动）
    let filledLast = 0
    if (body.fill_last === true && (type === 'ar_recon' || type === 'ap_recon')) {
      const fl = await fillLastAmounts(db, type, bodyRows)
      filledLast = fl.filled
    }"""
    be = rep(be, anchor5, new5, 1, 'import-pack fill_last')

    # 预览里把「补了几行」带出去（前端好提示）
    anchor6 = """          no_date_count: num(pv.no_date_count), warn: pv.warn || '',
          text: pv.text"""
    new6 = """          no_date_count: num(pv.no_date_count), warn: pv.warn || '', filled_last: filledLast,
          text: pv.text"""
    be = rep(be, anchor6, new6, 1, 'import-pack preview filled_last')

    # 6) schema：party_profiles 加 pin / sort / alias
    anchor7 = """CREATE TABLE IF NOT EXISTS party_profiles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  party TEXT NOT NULL UNIQUE,
  kind TEXT, contact TEXT, phone TEXT, addr TEXT, note TEXT, created_at TEXT
);"""
    new7 = """CREATE TABLE IF NOT EXISTS party_profiles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  party TEXT NOT NULL UNIQUE,
  kind TEXT, contact TEXT, phone TEXT, addr TEXT, note TEXT, created_at TEXT,
  -- A3：置顶（pin=1 钉在最前）、手工顺序、拼音别名（认不出的生僻字可以自己填 zlb 这种）
  pin INTEGER DEFAULT 0, sort INTEGER DEFAULT 0, alias TEXT
);"""
    sch = rep(sch, anchor7, new7, 1, 'schema party_profiles')

    mig = """-- A3：客户置顶 / 拼音别名（2026-11 一人财务 70 客户那一轮）
-- 老库靠这三列支持「常用的钉最上面」和「打首字母找客户」。都是加列，不动已有数据。
ALTER TABLE party_profiles ADD COLUMN pin INTEGER DEFAULT 0;
ALTER TABLE party_profiles ADD COLUMN sort INTEGER DEFAULT 0;
ALTER TABLE party_profiles ADD COLUMN alias TEXT;
"""

    print('锚点全部匹配。backend/index.js %d → %d 字节；schema.sql 改动 1 处；新增迁移 %s' % (orig_len, len(be), os.path.basename(MIG)))
    if not WRITE:
        print('（没写盘。要写加 --write）')
        return
    shutil.copyfile(BE, BE + '.bak-a123')
    shutil.copyfile(SCHEMA, SCHEMA + '.bak-a123')
    io.open(BE, 'w', encoding='utf-8').write(be)
    io.open(SCHEMA, 'w', encoding='utf-8').write(sch)
    io.open(MIG, 'w', encoding='utf-8').write(mig)
    print('已写入。备份：backend/index.js.bak-a123、backend/schema.sql.bak-a123')


if __name__ == '__main__':
    main()
