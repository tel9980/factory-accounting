#!/usr/bin/env python3
# 第 27 轮「老板结果视角」前端补丁：一屏看板 + 老板口令设置入口 + 只读身份渲染
# 用法：python3 scripts/_patch_boss_fe.py [--write]
import io, os, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
JS = os.path.join(ROOT, 'frontend', 'pages', 'index', 'index.js')
WXML = os.path.join(ROOT, 'frontend', 'pages', 'index', 'index.wxml')
WXSS = os.path.join(ROOT, 'frontend', 'pages', 'index', 'index.wxss')
WRITE = '--write' in sys.argv
report = []

js = io.open(JS, encoding='utf-8').read()
wx = io.open(WXML, encoding='utf-8').read()
cs = io.open(WXSS, encoding='utf-8').read()


def rep(cur, old, new, label, expect=1):
    n = cur.count(old)
    if n != expect:
        raise SystemExit('❌ %s：期望 %d 处，实际 %d 处\n---\n%s' % (label, expect, n, old[:180]))
    report.append('✅ %s' % label)
    return cur.replace(old, new)


# ---------- JS ----------
js = rep(
    js,
    "role: '', is_boss: false, me_unknown: false, staff_enabled: false,",
    "role: '', is_boss: false, me_unknown: false, staff_enabled: false,\n"
    "    // 第 27 轮：老板（只读结果视角）—— boss_role 和后端 /me 的 role:'boss' 对齐；\n"
    "    // is_boss 的老语义是「能看毛利」（主人/演示），两者不是一回事，别混用。\n"
    "    boss_role: false, boss: null, boss_key_on: false,",
    'data 加 boss_role / boss / boss_key_on',
)

js = rep(
    js,
    "staff_enabled: !!d.staff_enabled, demo_enabled: !!d.demo_enabled",
    "staff_enabled: !!d.staff_enabled, demo_enabled: !!d.demo_enabled, boss_role: !!d.boss_role, boss_key_on: !!d.boss_key_on",
    '/me 结果写入 boss_role / boss_key_on',
)

js = rep(
    js,
    "  refresh(opts) {\n    const lite = !!(opts && opts.lite)",
    "  refresh(opts) {\n"
    "    // 老板（结果视角）只刷这一屏：别的列表后端本来就不给（403 boss_readonly），\n"
    "    // 拉了只会弹「这些没拉出来」，等于用红条告诉老板「你不该看」。\n"
    "    if (this.data.boss_role) { this.loadBoss(); return }\n"
    "    const lite = !!(opts && opts.lite)",
    'refresh 对老板只刷看板',
)

BOSS_METHODS = '''  // ---------------- 老板结果视角（第 27 轮） ----------------
  // 一屏只拉一个接口：/boss-board 一次把「这个月 / 钱 / 欠我 / 我欠人 / 离目标」全算完。
  // 老板口令下别的列表后端本来就会 403，所以这里也不去拉 —— 不拉就不会有红条。
  loadBoss() {
    this.req({
      url: API_BASE + '/boss-board',
      success: (res) => {
        const d = (res && res.data) || {}
        this.setData({ boss: d && d.ok ? d : null })
      }
    })
  },
  openBoss() {
    this.setData({ tab: 'boss', group: 'home' })
    wx.pageScrollTo({ scrollTop: 0, duration: 0 })
    this.loadBoss()
  },
  bossGo(e) {
    const t = e.currentTarget.dataset.t
    if (t) this.setTab({ currentTarget: { dataset: { t } } })
  },
  // 三句人话复制成文字，直接发微信给股东/家里
  bossCopy() {
    const b = this.data.boss
    if (!b) return
    const txt = (b.lines || []).join('\\n')
    wx.setClipboardData({ data: txt, success: () => wx.showToast({ title: '已复制，可直接发微信', icon: 'none' }) })
  },
  // 老板口令（只读）：给老板本人用 —— 能看结果，改不了账，导不走数据
  setBossKey() {
    const tip = this.data.boss_key_on
      ? '输入新的老板口令（至少 6 位；输空并确定=停用）'
      : '老板自己用的口令：能看赚了多少 / 账上还有多少 / 谁欠我，但改不了账（至少 6 位）'
    wx.showModal({
      title: this.data.boss_key_on ? '修改老板口令' : '设老板口令（只读）',
      content: tip,
      editable: true,
      placeholderText: '老板口令',
      success: (r) => {
        if (!r.confirm) return
        const k = String(r.content || '').trim()
        if (!k) { this.bossKeyOff(); return }
        this.req({
          url: API_BASE + '/boss-key',
          method: 'POST',
          data: { key: k },
          success: (res) => {
            const d = (res && res.data) || {}
            if (d.ok) {
              this.setData({ boss_key_on: !!d.on })
              wx.showToast({ title: '老板口令已保存（只能看，不能改账）', icon: 'none' })
              this.loadMe()
            } else wx.showToast({ title: d.error || '没设成功', icon: 'none' })
          }
        })
      }
    })
  },
  bossKeyOff() {
    wx.showModal({
      title: '停用老板口令？',
      content: '停用后老板口令立刻不能用（已经登录的也要重新进）。',
      success: (r) => {
        if (!r.confirm) return
        this.req({
          url: API_BASE + '/boss-key',
          method: 'POST',
          data: { off: true },
          success: (res) => {
            const d = (res && res.data) || {}
            if (d.ok) {
              this.setData({ boss_key_on: false })
              wx.showToast({ title: '老板口令已停用', icon: 'none' })
              this.loadMe()
            } else wx.showToast({ title: d.error || '没停用成功', icon: 'none' })
          }
        })
      }
    })
  },
  // 「先看看老板屏长什么样」：主人身份下直接切到看板
  previewBoss() { this.openBoss() },
'''
js = rep(js, "  setStaffKey() {", BOSS_METHODS + "  setStaffKey() {", '插入老板视角方法', 1)

# ---------- WXML ----------
wx = rep(wx, '<view class="mtabs">', '<view class="mtabs" wx:if="{{!boss_role}}">', '老板身份隐藏主导航')
wx = rep(wx, '<view class="subtabs" wx:if="{{group==\'bill\'}}">', '<view class="subtabs" wx:if="{{!boss_role && group==\'bill\'}}">', '老板身份隐藏记账子页签')
wx = rep(wx, '<view class="subtabs" wx:if="{{group==\'stat\'}}">', '<view class="subtabs" wx:if="{{!boss_role && group==\'stat\'}}">', '老板身份隐藏报表子页签')
wx = rep(wx, '<view class="subtabs" wx:if="{{group==\'me\'}}">', '<view class="subtabs" wx:if="{{!boss_role && group==\'me\'}}">', '老板身份隐藏设置子页签')

BOSS_PANEL = '''  <!-- 老板结果视角（第 27 轮）：赚没赚 / 钱在不在 / 谁欠我 / 我欠谁 / 离目标多远。
       数字全部由 /boss-board 一次算全（口径就是首页那个 plOf），这里不再二次计算，免得两处对不上。 -->
  <block wx:if="{{tab=='boss'}}">
    <view class="card" wx:if="{{boss}}">
      <view class="card-h">📊 {{boss.month}} 的经营结果<text class="bs-badge">老板视角 · 只看不改</text></view>
      <view class="bs-line" wx:for="{{boss.lines}}" wx:key="*this">{{item}}</view>
      <view class="bs-acts">
        <button class="btn" size="mini" bindtap="bossGo" data-t="ar">📣 去催款</button>
        <button class="btn ghost" size="mini" bindtap="bossGo" data-t="report">📄 报表</button>
        <button class="btn ghost" size="mini" bindtap="bossGo" data-t="history">📈 今年按月</button>
        <button class="btn ghost" size="mini" bindtap="bossCopy">📋 复制</button>
      </view>
    </view>
    <view class="card" wx:if="{{boss}}">
      <view class="bs-grid">
        <view class="bs-cell">
          <view class="bs-v {{boss.profit.cash<0?'neg':''}}">¥{{boss.t.profit}}</view>
          <view class="bs-l">这个月到手（收 − 付）</view>
          <view class="bs-s">比上月{{boss.t.up?'多':'少'}} ¥{{boss.t.delta}}</view>
        </view>
        <view class="bs-cell">
          <view class="bs-v">¥{{boss.t.cash}}</view>
          <view class="bs-l">账上现金</view>
          <view class="bs-s">按近三个月花法够 {{boss.t.months_left}} 个月</view>
        </view>
      </view>
      <view class="bs-grid">
        <view class="bs-cell">
          <view class="bs-v">¥{{boss.t.ar}}</view>
          <view class="bs-l">外面欠我（{{boss.t.ar_count}} 笔）</view>
          <view class="bs-s {{boss.ar.over90>0?'neg':''}}">{{boss.ar.over90>0 ? '超 90 天 ¥'+boss.t.ar_over90 : '没有超 90 天的'}}</view>
        </view>
        <view class="bs-cell">
          <view class="bs-v">¥{{boss.t.ap}}</view>
          <view class="bs-l">我欠别人（{{boss.t.ap_count}} 笔）</view>
          <view class="bs-s">7 天内要付 ¥{{boss.t.ap_due7}}</view>
        </view>
      </view>
      <view class="bs-prog"><view class="bs-prog-b" style="width:{{boss.t.pct}}%"></view></view>
      <view class="bs-s">离目标：已收 ¥{{boss.t.target_got}} / 目标 ¥{{boss.t.target_receive}}（{{boss.t.pct}}%）</view>
    </view>
    <view class="card" wx:if="{{boss && boss.alerts.length}}">
      <view class="card-h">⚠️ 这几件值得你问一句</view>
      <view class="aline {{item.level}}" wx:for="{{boss.alerts}}" wx:key="*this">{{item.text}}</view>
    </view>
    <view class="card" wx:if="{{boss}}">
      <view class="card-h">最近 12 个月到手（收 − 付）</view>
      <view class="bs-tr" wx:for="{{boss.trend}}" wx:key="month">
        <text class="bs-tm">{{item.month}}</text>
        <view class="bs-tbar"><view class="bs-tfill {{item.net<0?'neg':''}}" style="width:{{item.net>0?100:0}}%"></view></view>
        <text class="bs-tv {{item.net<0?'neg':''}}">{{item.net<0?'-':''}}¥{{item.net_t}}</text>
      </view>
    </view>
    <view class="card" wx:if="{{boss && boss.ar.top.length}}">
      <view class="card-h">最该催的几家</view>
      <view class="bs-row" wx:for="{{boss.ar.top}}" wx:key="party">
        <text class="bs-rp">{{item.party}}</text>
        <text class="bs-rv">¥{{item.unpaid}}</text>
        <text class="bs-rd">{{item.days}} 天</text>
      </view>
    </view>
    <view class="tip">这一屏只能看。要改账（改单价 / 删单 / 改分类）请换成员工或老板口令登录，或在「申请」里让人处理。</view>
    <view class="tip" wx:if="{{!boss}}">这一屏没拉出来（网不太好），下拉刷新再试。</view>
  </block>

'''
wx = rep(wx, '<block wx:if="{{tab==\'home\'}}">', BOSS_PANEL + '<block wx:if="{{tab==\'home\'}}">', '插入老板看板面板')

ENTRY = '''    <view class="bs-entry" wx:if="{{is_boss && !boss_role}}" bindtap="openBoss">📊 老板看板 · 这个月赚多少 / 账上还剩多少 / 谁欠我 <text class="bs-go">看 →</text></view>
'''
wx = rep(wx, '<block wx:if="{{tab==\'home\'}}">\n', '<block wx:if="{{tab==\'home\'}}">\n' + ENTRY, '首页加老板看板入口')

BOSS_KEY_UI = '''      <view class="tip" wx:if="{{role=='owner'}}">老板口令（只读）：给老板本人用的「只看结果」账号 —— 能看赚了多少、账上还有多少、谁欠我，但改不了账、导不走数据、看不到凭证分类。{{boss_key_on?'已开启':'未设置'}}</view>
      <button class="btn" size="mini" wx:if="{{role=='owner'}}" bindtap="setBossKey">{{boss_key_on?'🔑 改老板口令':'🔑 设老板口令（只读看结果）'}}</button>
      <button class="btn warn" size="mini" wx:if="{{role=='owner' && boss_key_on}}" bindtap="bossKeyOff">🚫 停用老板口令</button>
      <button class="btn ghost" size="mini" wx:if="{{role=='owner' && boss_key_on}}" bindtap="previewBoss">👀 先看看老板屏长什么样</button>
'''
anchor = "bindtap=\"toggleDemoBuiltin\">{{demo_builtin!==false?'👀 内置演示入口：开着（点这里关掉）':'👀 内置演示入口：关着（点这里打开）'}}</button>\n"
wx = rep(wx, anchor, anchor + BOSS_KEY_UI, '设置页加老板口令入口')

# ---------- WXSS ----------
CSS = '''
/* 第 27 轮：老板结果视角（一屏看结果，不复用记账页的样式，免得跟着那边一起改） */
.bs-entry { background:#fff; border-left:8rpx solid #6a4cd6; border-radius:12rpx; padding:20rpx 22rpx; margin:12rpx 0; font-size:26rpx; color:#333; display:flex; align-items:center; justify-content:space-between; }
.bs-go { color:#6a4cd6; font-weight:700; font-size:24rpx; }
.bs-badge { font-size:20rpx; color:#6a4cd6; background:#f0ecff; border-radius:6rpx; padding:2rpx 10rpx; margin-left:12rpx; font-weight:400; }
.bs-line { font-size:26rpx; line-height:1.75; color:#333; }
.bs-acts { display:flex; flex-wrap:wrap; gap:12rpx; margin-top:14rpx; }
.bs-grid { display:flex; gap:12rpx; margin-bottom:12rpx; }
.bs-cell { flex:1; background:#fafafa; border-radius:10rpx; padding:14rpx 16rpx; }
.bs-v { font-size:34rpx; font-weight:700; color:#1f2d3d; }
.bs-v.neg { color:#d93025; }
.bs-l { font-size:22rpx; color:#888; margin-top:4rpx; }
.bs-s { font-size:22rpx; color:#777; margin-top:4rpx; }
.bs-s.neg { color:#d93025; }
.bs-prog { height:14rpx; background:#f0f0f0; border-radius:8rpx; overflow:hidden; margin:16rpx 0 8rpx; }
.bs-prog-b { height:14rpx; background:#43a047; }
.bs-tr { display:flex; align-items:center; gap:10rpx; padding:6rpx 0; font-size:22rpx; }
.bs-tm { width:118rpx; color:#888; }
.bs-tbar { flex:1; height:12rpx; background:#f2f2f2; border-radius:6rpx; overflow:hidden; }
.bs-tfill { height:12rpx; background:#8ab4f8; }
.bs-tfill.neg { background:#f28b82; }
.bs-tv { width:180rpx; text-align:right; color:#333; }
.bs-tv.neg { color:#d93025; }
.bs-row { display:flex; align-items:center; padding:10rpx 0; border-bottom:1rpx solid #f2f2f2; font-size:26rpx; }
.bs-rp { flex:1; }
.bs-rv { width:200rpx; text-align:right; font-weight:700; }
.bs-rd { width:130rpx; text-align:right; color:#d9251e; font-size:22rpx; }
'''
cs = cs.rstrip('\n') + '\n' + CSS
report.append('✅ wxss 追加老板屏样式')

print('\n'.join(report))
if not WRITE:
    print('（dry-run，没改文件；加 --write 落盘）')
    raise SystemExit(0)

for p, cur in ((JS, js), (WXML, wx), (WXSS, cs)):
    bak = p + '.bak-boss'
    if not os.path.exists(bak):
        io.open(bak, 'w', encoding='utf-8').write(io.open(p, encoding='utf-8').read())
    io.open(p, 'w', encoding='utf-8').write(cur)
    print('✅ 已写入', p)
