#!/usr/bin/env python3
# 第 27 轮「老板结果视角」后端补丁：一期看板 + 三期月报推送 + 二期 boss_key 只读角色 + 四期三条告警
# 用法：python3 scripts/_patch_boss.py [--write]   （不加 --write 只做 dry-run）
import io, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BACK = os.path.join(ROOT, 'backend', 'index.js')
SNIP = os.path.join(ROOT, 'scripts', '_boss_snippet.js')
WRITE = '--write' in sys.argv

src = io.open(BACK, encoding='utf-8').read()
snippet = io.open(SNIP, encoding='utf-8').read().strip('\n')
report = []


def rep(old, new, label, expect=1):
    global src
    n = src.count(old)
    if n != expect:
        raise SystemExit('❌ %s：期望 %d 处，实际 %d 处\n---\n%s' % (label, expect, n, old[:200]))
    src = src.replace(old, new)
    report.append('✅ %s（%d 处）' % (label, expect))


# 1) 插入老板视角整段（含 /boss-board、/boss-alerts、/boss-key、/boss-monthly、runBossMonthly）
rep("app.get('/me', async (c) => {", snippet + "\napp.get('/me', async (c) => {", '插入老板视角模块')

# 2) 角色判定：老板口令排在演示之前
rep(
    "  else if (given === DEMO_KEY) {\n    // 内置演示：默认开着",
    "  // 老板（只读结果视角）：口令存在主账套 settings.boss_key，哈希存。\n"
    "  // 放在演示前面：老板口令比员工 PIN 长也更特殊；/boss-key 那里已经挡掉「跟演示口令一样」。\n"
    "  else if (given && (await verifySetting(mainDb, BOSS_KEY_SETTING, given))) role = 'boss'\n"
    "  else if (given === DEMO_KEY) {\n    // 内置演示：默认开着",
    '角色判定加 boss',
)

# 3) 中间件：老板只读白名单（默认拒绝）
rep(
    "  // 员工权限：只能记账/收付/查询，不能删改单、不能看毛利与成本、不能改设置\n  if (role === 'staff') {",
    "  // 老板（结果视角）：只看不改。默认拒绝，只有白名单里的 GET 放行 ——\n"
    "  // 白名单反过来写，漏一条的后果是「老板看不到」，而不是「老板看到不该看的」。\n"
    "  // /batch 是内部把每条转成 GET 的只读批量取数，单独放行。\n"
    "  if (role === 'boss') {\n"
    "    const bm = c.req.method\n"
    "    const okRead = bm === 'OPTIONS' || (bm === 'GET' && BOSS_READ_OK.some((re) => re.test(path))) || (bm === 'POST' && path === '/batch')\n"
    "    if (!okRead) return c.json({ code: 'boss_readonly', error: '老板口令只能看结果，不能改账（要改账请用员工账号，或让财务在「申请」里处理）' }, 403)\n"
    "  }\n"
    "  // 员工权限：只能记账/收付/查询，不能删改单、不能看毛利与成本、不能改设置\n  if (role === 'staff') {",
    '中间件加 boss 白名单',
)

# 4) /me 返回身份标记（前端据此决定渲染哪一屏、设置页要不要显示「老板口令」入口）
rep(
    "  return c.json({\n    role,\n    shop_title: shopTitle,",
    "  return c.json({\n    role,\n    boss_role: role === 'boss',\n    boss_key_on: role === 'owner' ? await bossKeyOn(mainDb) : false,\n    shop_title: shopTitle,",
    '/me 返回 boss_role / boss_key_on',
)

# 5) 每月 1 号 cron：先推「上月结果」，推不出去才退回「报表已生成」
rep(
    "            const rp = await runMonthPack(db, pm)\n            if (rp && rp.ok) await pushMonthPack(db, pm)",
    "            const rp = await runMonthPack(db, pm)\n"
    "            // 第 27 轮：老板只关心结果 —— 先推「上月结果」，推不出去才退回「报表已生成」，一个月别发两条\n"
    "            const bmPush = await runBossMonthly(db, pm)\n"
    "            if (!bmPush.pushed && bmPush.reason !== 'duplicate' && rp && rp.ok) await pushMonthPack(db, pm)",
    'cron 月度分支加老板月报',
)

print('\n'.join(report))
print('\n原文件 %d 行 → 新文件 %d 行' % (io.open(BACK, encoding='utf-8').read().count('\n') + 1, src.count('\n') + 1))
if not WRITE:
    print('（dry-run，没改文件；加 --write 落盘）')
    raise SystemExit(0)

bak = BACK + '.bak-boss'
if not os.path.exists(bak):
    io.open(bak, 'w', encoding='utf-8').write(io.open(BACK, encoding='utf-8').read())
io.open(BACK, 'w', encoding='utf-8').write(src)
print('✅ 已写入', BACK)
