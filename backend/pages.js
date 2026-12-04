// 第 68 轮 P2-4：`/desk`、`/pc` 两个页面的 HTML 壳从这里出，不再塞在 index.js 里。
// index.js 已经两万七千行、一次改动要跑十几分钟的回归；这一块是纯静态字符串（除了
// 图标链接、服务器月份/今天、静态资源版本号这四个插值），搬出来零风险、也看得清。
// 改法约束：搬出来的必须是**逐字节一致**的 HTML —— 页面里有大量内联脚本和样式，
// 差一个空格都可能让某条断言（tests 里按字符串找）失配，所以搬完要用
// `curl` 比一下改动前后的 sha256，而不是「看着差不多」。
//
// 四个插值：
//   favicon  —— 内联的 data:image/svg+xml 图标
//   monthStr —— 服务器当前月份（北京），页面用它当月默认值
//   todayStr —— 服务器今天（北京），日期框默认值
//   webVer   —— 静态资源版本号（desk.js / pc.js 的 ?v=），发新版要 +1
export function deskPageHtml({ favicon, monthStr, todayStr, webVer }) {
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light only">
${favicon}
<title>电脑看账台</title>
<style>
 body{margin:0;font:15px/1.65 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;background:#f0f2f5;color:#1f2328}
 .wrap{max-width:1080px;margin:0 auto;padding:26px 18px 70px}
 h1{font-size:22px;margin:0 0 4px}
 .sub{color:#6b7280;font-size:13px;margin-bottom:18px}
 .card{background:#fff;border-radius:12px;padding:16px 18px;margin-bottom:14px;box-shadow:0 1px 3px rgba(0,0,0,.07)}
 .ct{font-size:15px;font-weight:600;margin-bottom:10px;display:flex;justify-content:space-between;align-items:center;gap:10px}
 .ct small{font-weight:400;color:#5b6472;font-size:12.5px}
 .stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:12px;margin-bottom:14px}
 .stat{background:#fff;border-radius:12px;padding:14px 16px;box-shadow:0 1px 3px rgba(0,0,0,.07)}
 .stat .k{color:#6b7280;font-size:12.5px}
 .stat .v{font-size:24px;font-weight:700;margin-top:4px;font-variant-numeric:tabular-nums}
 .stat .n2{color:#5b6472;font-size:12px;margin-top:2px}
 .v.red{color:#b3261e}.v.green{color:#0a7d32}.v.blue{color:#1f6feb}
 table{width:100%;border-collapse:collapse;font-size:14px}
 th,td{padding:8px 6px;border-bottom:1px solid #eef0f3;text-align:left}
 th{color:#6b7280;font-weight:600;font-size:12.5px}
 td.num,th.num{text-align:right;font-variant-numeric:tabular-nums}
 tr:hover td{background:#fafbfc}
 .btn{display:inline-block;background:#1f6feb;color:#fff;border:0;border-radius:8px;padding:9px 14px;font-size:14px;cursor:pointer}
 .btn.gray{background:#e7eaee;color:#24292f}
 .btn.sm{padding:7px 12px;font-size:13px}
 .btn:disabled{opacity:.5;cursor:not-allowed}
 /* 第 63 轮：几个「小号」下拉（账套切换、账套、报表类型）以前把 font-size 写在内联样式里，
   内联优先级高，移动端的 16px 规则压不住 —— 手机上点一下还是会放大。改成 class。 */
 .mini{font-size:13px}
 /* 第 63 轮：手机底部常驻两条最常用的动作 —— 以前 390px 屏上 KPI 排成一列 6 张，
    「快速记一笔」被压到 1000px 以下，一屏之内一个能点的按钮都没有。 */
 #qbar{display:none;position:fixed;left:0;right:0;bottom:0;z-index:60;gap:8px;padding:8px 10px;
   background:rgba(255,255,255,.97);border-top:1px solid #e5e7eb;box-shadow:0 -2px 10px rgba(0,0,0,.07)}
 #qbar .btn{flex:1;padding:12px 10px;font-size:15px}
 .row{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-top:12px}
 input[type=month],input[type=password]{padding:8px 10px;border:1px solid #d8dde3;border-radius:8px;font-size:16px;font-family:inherit}
 #gate input{width:100%;box-sizing:border-box;margin-bottom:10px}
 .tip2{color:#5b6472;font-size:12.5px;margin-top:10px}
 .err{background:#fff1f0;color:#b3261e;border-radius:10px;padding:12px 14px;font-size:14px;margin-bottom:12px}
 .ok{background:#eaf7ee;color:#0a7d32;border-radius:10px;padding:12px 14px;font-size:14px;margin-bottom:12px}
 /* 第 19 轮 C1：快速记一笔的表单。输入框 16px —— 手机上小于 16px 聚焦会被 iOS 强制放大且不复原。 */
 .form{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:10px;margin-top:12px}
 .form label{display:flex;flex-direction:column;gap:4px;font-size:12.5px;color:#6b7280}
 .form input,.form select{padding:9px 10px;border:1px solid #d8dde3;border-radius:8px;font-size:16px;font-family:inherit;background:#fff;color:#1f2328}
 .form .btn{margin-top:20px}
 .bad{color:#b3261e;font-weight:600}
 /* 第 67 轮：应收 / 应付合成一张卡，顶上两个页签 */
 .bills{display:flex;gap:6px;border-bottom:1px solid #eef0f3;margin:-4px 0 12px}
 .bt{background:none;border:0;border-bottom:2px solid transparent;padding:10px 16px;font-size:15px;font-weight:600;color:#6b7280;cursor:pointer;font-family:inherit}
 .bt.on{color:#1f6feb;border-bottom-color:#1f6feb}
 .bt .n{font-weight:400;font-size:12.5px;color:#6b7280;margin-left:4px}
 .bsum{margin:0 0 8px}
 /* 第 67 轮：顶部动作条收进「⋯ 更多」，手机上只留「刷新」和最后更新时间 */
 .morebtn{display:none}
 .morebox{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
 @media (max-width:640px){
   .topbar{gap:8px;align-items:center}
   .morebtn{display:inline-block}
   .morebox{display:none;flex-basis:100%;gap:8px;margin-top:4px}
   .morebox.open{display:flex}
 }
 .bsum small{color:#374151;font-size:13px}
 .links a{display:inline-block;margin:0 14px 8px 0;color:#1f6feb;text-decoration:none;font-size:14px}
 .links a:hover{text-decoration:underline}
 @media (max-width:640px){
   /* 第 63 轮：输入框一律 ≥16px。小于 16px 一聚焦，iOS 会把整页放大而且不缩回 ——
      老板每填一个框都得捏一下屏幕。勾选框/单选框不算（它们是点选的，另用 width/height 放大）。 */
   input:not([type=checkbox]):not([type=radio]),select,textarea{font-size:16px}
   .mini{font-size:16px}
   /* 第 63 轮：KPI 从一列 6 张改成两列 3 行，把「快速记一笔」从 1000px 提到一屏附近 */
   .stats{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
   .stat{padding:11px 12px}
   /* 第 63 轮：两列之后，320px 屏上一格只有 145px，而「¥14,811,777.74」这种数字
     是连着写的、不肯断，会把整页顶宽 18px。数字允许在必要时断行，窄屏再缩一号。 */
   .stat .v{overflow-wrap:anywhere}
   body{padding-bottom:calc(64px + env(safe-area-inset-bottom))}
   #qbar{display:flex;padding-bottom:calc(8px + env(safe-area-inset-bottom))}
   /* 第 19 轮 D16：触控下限 44px。以前 .btn 约 39px、.btn.sm 约 32px、
      勾选框是 13px 原生尺寸 —— 20 家要一个个点，点偏一格就漏打一家。 */
   .btn{padding:12px 16px}
   .btn.sm{padding:10px 14px}
   input[type=checkbox]{width:20px;height:20px} .wrap{padding:16px 10px 60px} .stat .v{font-size:20px} table{font-size:13px} th,td{padding:6px 4px}
   /* 第 24 轮 C10：逾期表 7 列 + 操作列 three 个按钮（nowrap），375px 屏上会把
      卡片撑破、右上角「发确认/催过了」被切掉看不见 —— 给表格自己一个横向滚动容器。 */
   #undoBox{overflow-x:auto;-webkit-overflow-scrolling:touch}
   #undoBox table{min-width:560px}
   /* 第 67 轮：应收/应付两张表在手机上不再横滑 —— 实测 560px 宽的表格里
      「情况」右缘 443、「操作」443→588，全在 390px 屏外，老板根本不知道右边还有
      「发确认 / 催过了 / 付了」。改成卡片式：一行一张单，每个单元格自带标签，
      所有字段和按钮一屏看全，不用横滑。 */
   #dueBox table, #apBox table{min-width:0;width:100%}
   #dueBox thead, #apBox thead{display:none}
   #dueBox tbody, #apBox tbody{display:block}
   #dueBox tr, #apBox tr{display:grid;grid-template-columns:1fr 1fr;gap:2px 12px;
     border:1px solid #eef0f3;border-radius:10px;padding:8px 10px;margin-bottom:8px}
   #dueBox tr:hover td, #apBox tr:hover td{background:transparent}
   #dueBox td, #apBox td{display:flex;justify-content:space-between;align-items:center;gap:6px;
     border:0;padding:1px 0;text-align:right;min-width:0}
   #dueBox td::before, #apBox td::before{content:attr(data-l);color:#6b7280;font-size:12px;
     font-weight:400;text-align:left;flex:0 0 auto;margin-right:4px}
   #dueBox td.ckc, #apBox td.ckc{grid-column:1/-1;justify-content:flex-start;
     border-bottom:1px dashed #eef0f3;padding-bottom:5px;margin-bottom:3px;font-weight:600}
   #dueBox td.ckc::before, #apBox td.ckc::before{content:''}
   #dueBox td.ckc .ckn, #apBox td.ckc .ckn{overflow-wrap:anywhere}
   #dueBox td.ops, #apBox td.ops{grid-column:1/-1;justify-content:flex-end;gap:6px;
     flex-wrap:wrap;padding-top:5px;border-top:1px dashed #eef0f3;margin-top:3px}
   #dueBox td.ops::before, #apBox td.ops::before{content:''}
   /* 第 63 轮：320px 窄屏上「最近记的几笔」那张 6 列表没包滚动容器，把整页撑宽 18px
      （页面能左右拖、按钮错位）。给它自己滚。 */
   #recent{overflow-x:auto;-webkit-overflow-scrolling:touch}
   #recent table{min-width:420px}
   /* 第 63 轮：表格里的单号是可点的链接，但只有 19px 高 —— 手指点不中。
     用负 margin 把点击区撑到 ~37px，又不改变行高和排版。 */
   #recent td a, .tb td a{display:inline-block;padding:9px 4px;margin:-9px -4px}
   /* 第 63 轮：「其它」那三行链接只有 23px 高，同样是手指点不中 */
   .links a{display:flex;align-items:center;min-height:44px}
 }
 /* 第 63 轮：320px 的老机器（还不少）—— 两列 KPI 每格只有 145px，数字缩一号才不至于顶出去 */
 @media (max-width:360px){
   .stat{padding:9px 10px}
   .stat .v{font-size:16px}
   .stat .k,.stat .n2{font-size:11.5px}
 }
</style></head><body><div class="wrap">
<h1>📊 电脑看账台 <select id="bookSel" class="mini" onchange="switchBook(this.value)" style="display:none;font-weight:400;padding:3px 8px;border:1px solid #d1d5db;border-radius:6px;background:#fff;color:#374151;vertical-align:middle"></select> <span id="bookTag" style="font-size:14px;font-weight:400;color:#6b7280"></span></h1>
<div class="sub">看账 + 记收款/记支出（改单、删单、月结还是在小程序里）</div>
<!-- 第 20 轮 C3：以前报错里让人「点刷新」，可这一页根本没有刷新按钮；
     也从不显示「这些数是什么时候的」，老板盯着半小时前的数字做决定。 -->
<!-- 第 67 轮：这一排按钮在 390px 屏上折成 3 行、144px 高，把 KPI 顶到 400px 以下。
     平常只用「刷新」，其余收进「⋯ 更多」。 -->
<div class="row topbar" style="margin:6px 0 14px">
  <button class="btn sm gray" onclick="load()">🔄 刷新</button>
  <span id="lastUpd" class="tip2" style="margin:0"></span>
  <button class="btn sm gray morebtn" onclick="toggleMore(this)">⋯ 更多</button>
  <div id="moreBox" class="morebox">
    <button class="btn sm gray" id="expBtn" onclick="exportDesk()" title="把这本账导出成 Excel（单据+应付+流水+核销+借款）">⬇ 导出 Excel</button>
    <a href="/web/boss" class="btn sm gray" style="text-decoration:none" title="一屏看完赚多少、欠多少、钱够不够">📊 老板屏</a>
    <a href="/web/ar" class="btn sm gray" style="text-decoration:none" title="应收一盘棋：账龄、风险客户、逐张明细">💰 应收管理</a>
    <a href="/web/ap" class="btn sm gray" style="text-decoration:none" title="应付一盘棋：账龄、几家最急、逐张明细">💸 应付管理</a>
    <a href="/web/audit" class="btn sm gray" style="text-decoration:none" title="这个月哪几家不对，逐条列出来">🩺 月度体检</a>
    <a href="/web/precheck" class="btn sm gray" style="text-decoration:none" title="能不能结账，卡在哪一项">🧾 结账前</a>
    <a href="/glossary" target="_blank" class="btn sm gray" style="text-decoration:none">📖 看不懂的词</a>
  </div>
</div>
<!-- 第 33 轮：演示身份进来时明确标出来，不然审核员以为这就是他自己的账，
     而且演示账里导出/备份是被拒的，得先说清楚「只看不改」。 -->
<div id="demoBar" style="display:none;background:#fef3c7;border:1px solid #fcd34d;color:#78350f;border-radius:8px;padding:8px 12px;margin:0 0 12px;font-size:13px">
  👀 <b>演示账套</b>：这是示例数据，不是你的账。可以随便试记，导出和备份是关掉的。要记自己的账，换自己的口令进来。
</div>
<div id="err" class="err" style="display:none"></div>
<div id="ok" class="ok" style="display:none"></div>

<div id="gate" class="card" style="display:none">
  <div class="ct">先输访问口令</div>
  <input id="key" type="password" placeholder="就是小程序里那个访问口令" autocomplete="current-password">
  <button class="btn" onclick="saveKey()">进来</button>
  <!-- 第 20 轮 A6：新机器还没设过口令的人，以前只会被告知「口令不对」，
       而网页端没有任何设口令/找回的入口。这里直接给路。 -->
  <div class="tip2"><a href="/pc">第一次用 / 忘了口令 →</a>（电脑端那一页有「用恢复码重设」）</div>
  <div class="tip2">口令只存在这台电脑的浏览器里，不会发到别的地方。公用电脑请用完点「退出」。</div>
</div>

<noscript>
  <!-- 第 19 轮 D12：这一页的内容全靠脚本填。脚本被拦/加载失败时以前就是一片白，
       用户以为网站坏了。 -->
  <div style="max-width:560px;margin:12vh auto;background:#fff;border-radius:14px;padding:24px;font-size:15px;line-height:1.8;color:#222">
    <b>这一页需要浏览器打开 JavaScript</b><br/>
    现在浏览器把脚本关掉了（或者被插件拦了），所以看不到数字。<br/>
    打开办法：点地址栏左边的图标 → 允许这个网站运行 JavaScript → 刷新。
  </div>
</noscript>
<div id="main" style="display:none">
  <!-- 第 23 轮 C12：新账套打开是 6 张 ¥0.00 + 绿字「没有逾期没收回的钱 👍」，
       没有一句「第一步做什么」。空账套时换成三步开账。 -->
  <div class="card" id="emptyGuide" style="display:none">
    <div class="ct">这本账还是空的 —— 三步就开了张</div>
    <div style="line-height:1.7">
      <b>第 1 步</b>：把客户和供应商录进去（手机小程序「客户」→ 新建，或在这儿上传 Excel 名单）<br>
      <b>第 2 步</b>：记第一张单 —— 就在这页 <a href="/pc">电脑填表</a> 的「3.4 记一张单」里填四个框（客户 / 做什么 / 多少钱 / 什么时候结），或者手机「单据 → 新建」；以前欠的钱先录成「开账应收」<br>
      <b>第 3 步</b>：收到钱就在上面「💰 记收款」记一笔 —— 数字立刻跟着变
    </div>
    <div class="tip2" style="margin-top:8px">想先拿一套假数据练手？<a href="/guide">新手教程 7.9</a> 有一份演示账套，一键导入，练完再清掉。</div>
  </div>

  <div class="stats" id="stats"></div>

  <!-- 第 23 轮 C1：电脑上一直没有「搜一下」。客户电话问「上个月那批法兰多少钱」，
       以前只能掏手机翻。后端 /search 早就有（客户名/产品/备注/流水），这里只补入口。 -->
  <div class="card">
    <div class="ct">查一下<small>客户名、产品、备注、单号都能搜</small></div>
    <div class="row">
      <input id="sq" placeholder="比如「恒达」或者 128" onkeydown="if(event.key==='Enter'){doSearch()}">
      <button class="btn sm" onclick="doSearch()">🔍 搜</button>
    </div>
    <div id="sBox"></div>
  </div>

  <!-- 第 19 轮 C1：电脑上终于能「动手」了。以前这一页只能看，老板在电脑前
       发现客户刚转来一笔钱，还得掏手机 —— 而手机输入金额比键盘慢十倍。
       现在记收款（记到某张单上）和记支出（记到分类上）都能在这儿做。
       改单/删单/月结仍然只在小程序里：那些操作要看到整月上下文，不适合这一页。 -->
  <div class="card">
    <div class="ct">快速记一笔<small>收款记到单上、支出记到分类上；改单删单还是回小程序</small></div>
    <div class="row">
      <button class="btn sm" id="tabRecv" onclick="tab('recv')">💰 记收款</button>
      <button class="btn sm gray" id="tabExp" onclick="tab('exp')">💸 记支出</button>
      <!-- 第 56 轮：客户货款以外的钱（卖废料、房租、补贴、退税、利息、客户另付的税点）。
           以前进钱只有「开单+收款」一条路，这些钱要么漏记（到手偏少），要么编个客户开假单
           （应收虚高、对账单上多出人家不欠的钱）。 -->
      <button class="btn sm gray" id="tabInc" onclick="tab('inc')">💵 记收入（不是货款）</button>
      <button class="btn sm gray" id="tabPay" onclick="tab('pay')">🏭 付供应商</button>
      <!-- 第 24 轮 C12：客户先打钱（定金、预付料款）以前网页上记不了，
           只能记成「记收款」挂到某张单上 —— 而那时单子可能还没开，只好先不记，现金就对不上。 -->
      <button class="btn sm gray" id="tabAdv" onclick="tab('adv')">🧾 记预收（客户先给的钱）</button>
      <!-- 第 30 轮 B：客户一次付一笔、要冲好几张单 —— 以前只能一张张点，或者先记预收再回小程序抵。
           /receive-batch、/pay-batch 早就有了（还带防连点、月结锁、>45 张自动分批），网页端一直没接。 -->
      <button class="btn sm gray" id="tabBR" onclick="tab('br')">🏦 整户收款</button>
      <button class="btn sm gray" id="tabBP" onclick="tab('bp')">🏦 整户付款</button>
      <!-- 第 36 轮：这家厂税是另外一条线（另外收、另外付、另外上缴）。
           以前交完税只能记成「支出·其他」，利润被扣一次、税金台账也不知道交过。 -->
      <button class="btn sm gray" id="tabTX" onclick="tab('tx')">🧾 记上缴税金</button>
    </div>
    <div id="fRecv" class="form" style="display:none">
      <!-- 第 23 轮 C2：以前下拉只有「逾期最久的前 20 张」，客户刚转钱的那张单还没到期就找不到，
           只能点「别的单」手敲单号（敲错就记到别家）。现在打两个字就能筛，筛不到还能查全部。 -->
      <label>哪张单（还欠钱的）
        <input id="rcFind" placeholder="打两个字找：客户名 / 产品 / 单号" oninput="filterDocs()">
        <select id="rcDoc"></select>
        <span id="rcNoHit" class="tip2" style="display:none;color:#8a5a00">这 20 张里没有。
          <a href="#" onclick="findAllDocs();return false" style="color:#1f6feb">查全部还欠钱的单</a></span>
      </label>
      <label>收多少<input id="rcAmt" inputmode="decimal" placeholder="比如 3000"></label>
      <label>进哪个账户<select id="rcAcc"></select></label>
      <label>哪天收的<input id="rcDate" type="date"></label>
      <label>&nbsp;<button class="btn" onclick="doRecv(this)">记上</button></label>
    </div>
    <div id="fExp" class="form" style="display:none">
      <label>花在什么上<select id="exCat"></select></label>
      <label>多少钱<input id="exAmt" inputmode="decimal" placeholder="比如 380"></label>
      <label>从哪个账户出<select id="exAcc"></select></label>
      <label>哪天花的<input id="exDate" type="date"></label>
      <label>备注<input id="exNote" placeholder="选填，比如「交电费」"></label>
      <label>&nbsp;<button class="btn" onclick="doExp(this)">记上</button></label>
    </div>
    <div id="fInc" class="form" style="display:none">
      <label>这是什么钱<select id="icCat">
        <option>废料</option><option>租金</option><option>补贴</option><option>退税</option>
        <option>利息</option><option>税点</option><option>其他</option>
      </select></label>
      <label>收了多少<input id="icAmt" inputmode="decimal" placeholder="比如 800"></label>
      <label>进哪个账户<select id="icAcc"></select></label>
      <label>哪天收的<input id="icDate" type="date"></label>
      <label>谁给的<input id="icParty" placeholder="选填，比如「废品站」「租客小王」"></label>
      <label>备注<input id="icNote" placeholder="选填"></label>
      <label>&nbsp;<button class="btn" onclick="doInc(this)">记上</button></label>
      <div class="tip2" style="grid-column:1/-1">客户给的<b>货款</b>别记这儿 —— 那个要开单再收款（上面「记收款」），
        不然应收减不掉。分类选「税点」= 客户另外付给你的税，这笔会自动进税费台账的「另外收到的税」。</div>
    </div>
    <!-- 第 23 轮 A13/C5：付给供应商的货款必须记在「应付单」上，不能记成「支出」。
         以前网页只有「记支出」，老板顺手把 2 万材料款记成费用 → 现金对了、费用多一笔、
         应付那张单一分没减，月底桥接和催款清单全对不上。 -->
    <div id="fPay" class="form" style="display:none">
      <label>付哪一张（还欠钱的）<select id="pyDoc"></select></label>
      <label>付多少<input id="pyAmt" inputmode="decimal" placeholder="比如 4200"></label>
      <label>从哪个账户出<select id="pyAcc"></select></label>
      <label>哪天付的<input id="pyDate" type="date"></label>
      <label>&nbsp;<button class="btn" onclick="doPay(this)">记上</button></label>
      <div class="tip2" style="grid-column:1/-1">付货款、加工费、材料款都记在这里 —— <b>别用上面的「记支出」</b>：那样这笔欠款不会减，费用却多了一笔，月底对不上。当天现结的新料，也不用在这儿，直接记支出就行。</div>
    </div>
    <div id="fAdv" class="form" style="display:none">
      <label>哪个客户<input id="avName" placeholder="比如 恒达机械" autocomplete="off"></label>
      <label>收了多少<input id="avAmt" inputmode="decimal" placeholder="比如 5000"></label>
      <label>进哪个账户<select id="avAcc"></select></label>
      <label>哪天收的<input id="avDate" type="date"></label>
      <label>备注<input id="avNote" placeholder="选填，比如「定金」"></label>
      <label>&nbsp;<button class="btn" onclick="doAdv(this)">记上</button></label>
      <div class="tip2" style="grid-column:1/-1">这是<b>还没干的活先收的钱</b>：钱到账了、但还没抵到具体单子上。
        以后开单了，在手机上把这张单「抵预收」，两边才同时减。别用「记收款」——那条要挂在单子上。</div>
    </div>
    <div id="fBR" class="form" style="display:none">
      <label>哪一家（欠得多的排前面）<select id="brParty" onchange="brHint('ar')"></select></label>
      <label>收了多少<input id="brAmt" inputmode="decimal" placeholder="比如 50000"></label>
      <label>进哪个账户<select id="brAcc"></select></label>
      <label>哪天收的<input id="brDate" type="date"></label>
      <label>备注<input id="brNote" placeholder="选填，比如「11月货款」"></label>
      <label>&nbsp;<button class="btn" onclick="doBatchRecv(this)">整户收</button></label>
      <div class="tip2" id="brTip" style="grid-column:1/-1"></div>
    </div>
    <div id="fBP" class="form" style="display:none">
      <label>哪一家（欠得多的排前面）<select id="bpParty" onchange="brHint('ap')"></select></label>
      <label>付了多少<input id="bpAmt" inputmode="decimal" placeholder="比如 20000"></label>
      <label>从哪个账户出<select id="bpAcc"></select></label>
      <label>哪天付的<input id="bpDate" type="date"></label>
      <label>备注<input id="bpNote" placeholder="选填"></label>
      <label>&nbsp;<button class="btn" onclick="doBatchPay(this)">整户付</button></label>
      <div class="tip2" id="bpTip" style="grid-column:1/-1"></div>
    </div>
    <div id="fTX" class="form" style="display:none">
      <label>交了多少<input id="txAmt" inputmode="decimal" placeholder="比如 1300"></label>
      <label>什么税<select id="txKind">
        <option value="vat">增值税</option><option value="cit">所得税</option>
        <option value="stamp">印花税</option><option value="surtax">附加税</option>
        <option value="personal">个税</option><option value="other">其他税</option>
      </select></label>
      <label>从哪个账户出<select id="txAcc"></select></label>
      <label>哪天交的<input id="txDate" type="date"></label>
      <label>备注<input id="txNote" placeholder="选填，比如 11 月增值税"></label>
      <label>&nbsp;<button class="btn" onclick="doTax(this)">记上缴</button></label>
      <div class="tip2" id="txTip" style="grid-column:1/-1">交税不是做生意花掉的钱 —— 记在这里，利润不会被扣，但账户余额会减。</div>
    </div>
    <div class="tip2">记完上面的数字会自动跟着变。同一个按钮连点两下只会记一笔。</div>
  </div>

  <!-- 第 23 轮 C11：/reminders 早就算好「等你处理」的事（员工改单申请、未认领流水、
       待开发票、超 90 天欠款），电脑上一条都不显示 —— 员工在手机上干等老板点同意。 -->
  <div class="card" id="remCard" style="display:none">
    <div class="ct">等你处理<span id="remSum"></span></div>
    <div id="remBox"></div>
  </div>

  <!-- 第 23 轮 C6：刚记错的一笔（3000 打成 30000）以前网页上撤不掉，只能掏手机翻流水。 -->
  <div class="card" id="undoCard" style="display:none">
    <div class="ct">最近记的几笔<span id="undoSum"></span></div>
    <div id="undoBox"></div>
  </div>

  <!-- 第 23 轮 C4：后端 /next-step 早就算好了「现在先做这一件」，手机上有，电脑上一直没显示。
       老板打开电脑版看到 6 个数字，自己判断先动哪件，判断不出来就关掉。 -->
  <div class="card" id="nextCard" style="display:none">
    <div class="ct">现在先做这一件<span id="nextHint"></span></div>
    <div id="nextBox"></div>
  </div>

  <!-- 第 67 轮：应收 / 应付以前是两张独立的卡，中间还隔着「等你处理」「最近记的几笔」
      三张卡 —— 手机上量的结果是两张卡隔着 1,606px，加起来 2,847px（全页 47%），
      而且表格 7 列挤在 560px 里，「情况」「操作」两列（发确认 / 催过了 / 付了）
      整段在首屏之外，老板得先横着滑才知道右边还有按钮。现在合成一张卡，
      顶上两个页签切换，手机上每行改成两行卡片式（不横滑也能看见所有字段和按钮）。 -->
  <div class="card" id="billCard">
    <div class="bills">
      <button type="button" class="bt on" id="btAr" onclick="billTab('ar')">该收的钱</button>
      <button type="button" class="bt" id="btAp" onclick="billTab('ap')">该付的钱</button>
    </div>

    <div id="dueCard">
      <div id="dueSum" class="bsum"></div>
      <!-- 第 20 轮 C7/C11：找单位 + 按条件勾。放在 dueBox 外面 —— 表格重画时不能把
           正在输入的搜索框也一起换掉（那样每打一个字就失焦）。 -->
      <div class="row" style="margin-bottom:8px">
        <input id="dueQ" placeholder="找单位（打两个字就筛）" style="max-width:220px;padding:8px 10px;border:1px solid #d8dde3;border-radius:8px;font-size:16px" oninput="filterDue(this.value)">
        <button class="btn sm gray" onclick="checkOverdue(30)">只勾逾期 30 天以上</button>
        <button class="btn sm gray" onclick="toggleAll(false)">全不勾</button>
        <button class="btn sm gray" onclick="toggleAll(true)">全勾</button>
      </div>
      <div id="dueBox">正在取…</div>
      <div class="row">
        <label>账期 <input id="bm" type="month"></label>
        <button class="btn sm" id="bulkBtn" onclick="bulkPrint()">🖨 打印勾选的对账单</button>
        <button class="btn sm gray" onclick="openReport()">📄 看这个月的报表</button>
        <button class="btn sm gray" onclick="logout()">退出</button>
      </div>
      <!-- 第 19 轮 C3：这句话以前写着「链接 7 天有效，可以发给客户」，
           而它就在批量按钮底下 —— 批量链接一打开是几十家在一起，照做就把别家的
           欠款发给了客户。分开说清楚：单家的能发，批量的不能发。 -->
      <div class="tip2">每家后面「发确认」那条链接可以发给客户（只显示这一家）。<b>批量打印这条链接别外发</b>：它打开是几十家在一起，客户能看到别人的欠款。</div>
    </div>

    <!-- 第 23 轮 C5：电脑上一直只有「该催谁」，没有「该付谁」—— 付钱那半拉只能在手机上做。
         第 67 轮：并到同一张卡里当第二个页签，并且补上了搜索框和批量付款
         （以前应付没有搜索、只能一张张点「付了」，43 张单要来回翻好几屏）。 -->
    <div id="apCard" style="display:none">
      <div id="apSum" class="bsum"></div>
      <div class="row" style="margin-bottom:8px">
        <input id="apQ" placeholder="找供应商（打两个字就筛）" style="max-width:220px;padding:8px 10px;border:1px solid #d8dde3;border-radius:8px;font-size:16px" oninput="filterAp(this.value)">
        <button class="btn sm gray" onclick="apCheckAll(false)">全不勾</button>
        <button class="btn sm gray" onclick="apCheckAll(true)">全勾</button>
        <button class="btn sm" onclick="bulkPay(this)">💸 批量标记已付</button>
      </div>
      <div id="apBox">正在取…</div>
      <div class="tip2">点「付了」会把单号填到上面的「付供应商」里，填个金额就行；勾几行再点「批量标记已付」= 这几张都按还欠的数一次付清。</div>
    </div>
  </div>

  <div class="card">
    <div class="ct">最近的单<small>点单号看这一家的对账单</small></div>
    <div id="recent">正在取…</div>
  </div>

  <div class="card links">
    <div class="ct">其它</div>
    <a href="/pc">💻 电脑填表 / 导入导出 / 切账套</a>
    <a href="/guide">📖 使用教程</a>
    <a href="/">🏠 首页</a>
  </div>
</div>
</div>
<div id="qbar">
  <button class="btn" onclick="tab('recv')">💰 记收款</button>
  <button class="btn gray" onclick="tab('exp')">💸 记支出</button>
</div>
<script>window.__SRV_MONTH='${monthStr}';window.__SRV_TODAY='${todayStr}'</script>
<script src="/static/desk.js?v=${webVer}"></script>
</body></html>`
}

export function pcPageHtml({ favicon, monthStr, todayStr, webVer }) {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<meta name="color-scheme" content="light only"/>
${favicon}
<title>电脑端 · 填表 / 导入导出 / 账套</title>
<style>
 body{margin:0;font:15px/1.7 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;background:#f5f6f8;color:#222}
 .wrap{max-width:860px;margin:0 auto;padding:28px 20px 60px}
 h1{font-size:22px;margin:0 0 6px}
 .sub{color:#777;font-size:13px;margin-bottom:22px}
 .card{background:#fff;border-radius:12px;padding:20px 22px;margin-bottom:16px;box-shadow:0 1px 3px rgba(0,0,0,.06)}
 .card h2{font-size:16px;margin:0 0 12px}
 .row{display:flex;gap:10px;flex-wrap:wrap;align-items:center}
 input[type=password],input[type=text]{flex:1;min-width:220px;padding:9px 12px;border:1px solid #d8dbe0;border-radius:8px;font-size:16px}
 button{padding:9px 16px;border:1px solid #d8dbe0;background:#fff;border-radius:8px;font-size:15px;cursor:pointer}
 button.p{background:#2f6fed;border-color:#2f6fed;color:#fff}
 button:disabled{opacity:.55;cursor:default}
 .tip{color:#777;font-size:13px;margin-top:10px}
 .ok{color:#197a3a}.bad{color:#c0392b}
 table{width:100%;border-collapse:collapse;margin-top:12px;font-size:14px}
 th,td{border-bottom:1px solid #eef0f3;padding:8px 6px;text-align:left;vertical-align:top}
 th{color:#666;font-weight:500;font-size:13px}
 .hide{display:none}
 code{background:#f0f2f5;padding:1px 5px;border-radius:4px}
 /* 第 24 轮 C2：所有提示都走顶部固定条，滚到哪儿都看得见 */
 .toast{position:fixed;left:50%;transform:translateX(-50%);top:10px;z-index:99;display:none;
   max-width:92vw;padding:10px 16px;border-radius:10px;font-size:14px;line-height:1.5;
   background:#1f2937;color:#fff;box-shadow:0 6px 20px rgba(0,0,0,.18)}
 .mini{font-size:15px}
 .toast.ok{background:#12643a}
 .toast.bad{background:#a4262c}
 /* 第 24 轮 C10：手机上这一页以前完全没有断点，两个输入框各 min-width:220px 就撑出屏幕 */
 @media screen and (max-width:640px){
   .wrap{padding:16px 12px 48px}
   .card{padding:16px 14px;border-radius:10px}
   .row{gap:8px}
   input[type=password],input[type=text]{min-width:0;flex:1 1 100%}
   /* 第 63 轮：输入框 ≥16px，否则 iOS 一聚焦就整页放大且缩不回来 */
   input:not([type=checkbox]):not([type=radio]),select,textarea{font-size:16px;max-width:100%;box-sizing:border-box}
   /* 第 63 轮：三个 <input type=file> 默认宽度跟着浏览器走，320px 屏上是 302px，
      比卡片宽 6px，把整页顶宽 8px */
   input[type=file]{max-width:100%;box-sizing:border-box}
   .mini{font-size:16px}
   .row button{flex:1 1 auto}
   table{font-size:13px}
   th,td{padding:6px 4px}
   .tb{overflow-x:auto;-webkit-overflow-scrolling:touch}
 }
</style></head><body><div id="toast" class="toast"></div><div class="wrap">
<h1>电脑上填表，填完传回来</h1>
<div class="sub">下载 → 用 Excel / WPS 在电脑上填 → 保存成 xlsx → 在这里上传。手机上不用一个个敲。
  <a href="/guide" style="margin-left:6px">📖 使用教程（从建账套开始）</a>
  <a href="/desk" style="margin-left:6px">📊 电脑看账台</a>
  <!-- 第 19 轮 C11：以前这页没有「退出」—— 公用电脑上记过口令就一直在，
       下一个人打开就能导全量数据。 -->
  <button onclick="logoutPc()" style="margin-left:10px;padding:7px 12px;font-size:13px;min-height:34px">退出（清掉这台电脑上的口令）</button></div>

<div class="card">
  <h2>1. 口令</h2>
  <div class="row">
    <input type="password" id="key" placeholder="就是你记账用的那个口令"/>
    <button onclick="saveKey()">记住</button>
  </div>
  <div class="tip">只存在这台电脑的浏览器里。公用电脑用完请点上面的「退出」。</div>
</div>

<!-- 第 19 轮 C10：小程序里写着「忘记口令可以在这台电脑上打开 /pc 页最下面用恢复码重设」，
     而这一页根本没有恢复码入口 —— 用户照着做只能干瞪眼。现在真做出来了。 -->
<div class="card">
  <h2>1.1 忘记口令了？用恢复码重设</h2>
  <div class="tip">恢复码是当初设口令时给的那串 16 位（形如 <code>ABCD-EFGH-JKLM-NPQR</code>），抄在纸上的那个。</div>
  <div class="row">
    <input type="text" id="rc_code" placeholder="恢复码（16 位，带不带横杠都行）" autocomplete="off"/>
    <input type="password" id="rc_pw" placeholder="新口令（至少 8 位）" autocomplete="new-password"/>
    <button class="p" onclick="doRecover()">重设口令</button>
  </div>
  <div id="rc_msg" class="tip"></div>
  <div class="tip">重设成功后，这台电脑上记的口令会自动换成新的。已经发出去的打印链接不受影响（它们用的是另一把「链接密钥」）。</div>
</div>

<!-- 第 23 轮 C12：老板娘第一次开电脑版，不知道口令 → 点「第一次用」→ 要 16 位恢复码
     → 恢复码在手机里 → 掏手机。从来没设过口令的，这条路直接走不通。
     现在真做出来：设完当场显示一次性恢复码。部署配了 INSTALL_TOKEN 的，必须同时填令牌
     （否则谁先打开这个网址谁就成了老板）—— 密码学上这道闸不能拆。 -->
<div class="card">
  <h2>1.2 第一次用：在这儿设访问口令</h2>
  <div class="tip">只在这台机器<b>还没设过口令</b>时有用。设完会给你一串 16 位恢复码，抄到纸上放抽屉 —— 忘了口令只有它能救。</div>
  <div class="row">
    <input type="password" id="newk" placeholder="新的访问口令（至少 4 位）" autocomplete="new-password"/>
    <input type="password" id="newk2" placeholder="再输一遍" autocomplete="new-password"/>
  </div>
  <div class="row">
    <input type="text" id="newtok" placeholder="安装令牌（部署时配了才要填，没配就留空）" autocomplete="off"/>
    <button class="p" onclick="doSetup()">设口令</button>
  </div>
  <div id="setupMsg" class="tip"></div>
</div>

<div class="card" id="quickCard">
  <h2>★ 快捷面板（今天要盯的数，一屏看完）</h2>
  <div class="row">
    <button class="p" onclick="quickLoad()">刷新数据</button>
    <button onclick="quickMonth()">一键出本月月报 Excel</button>
    <button onclick="quickDue('ar')">下应收到期表</button>
    <button onclick="quickDue('ap')">下应付到期表</button>
  </div>
  <div id="quick_msg" class="tip"></div>
  <div id="quick_nums" class="tip">填好上面的口令点「刷新数据」：本月收 / 付 / 剩、应收应付、逾期单数一屏看完。</div>
  <div id="quick_top"></div>
  <div id="quick_recon"></div>
</div>

<div class="card">
  <h2>2. 下载模板</h2>
  <div class="row">
    <button class="p" onclick="dl('open')">开账全套（7 页签）</button>
    <button class="p" onclick="dl('daily')">日常台账（6 页签）</button>
    <button onclick="dlSheet('ar_recon')">只下应收对账</button>
    <button onclick="dlSheet('ap_recon')">只下应付对账</button>
  </div>
  <label class="tip"><input type="checkbox" id="fill" checked/> 把系统里已有的客户 / 供应商名字先填好（你只填金额）</label>
  <div class="tip">页签名别改 · 一家一行只填金额 · 月份可以留空（留空算当月）· 没填金额的行会自己跳过<br/>只认 <b>.xlsx</b>（Excel 2007 以后）；如果你的文件是 .xls，用 Excel 打开后「另存为」选 .xlsx 再传。单个文件上限 12MB。</div>
</div>

<div class="card">
  <h2>3. 上传填好的表</h2>
  <div class="row">
    <input type="file" id="f" accept=".xlsx,.xls"/>
    <button class="p" id="btn1" onclick="preview()">先看看要导什么</button>
  </div>
  <div id="msg" class="tip"></div>
  <div id="res"></div>
  <div class="row" id="confirmRow" style="margin-top:14px">
    <button class="p hide" id="btn2" onclick="doImport()">确认导入</button>
    <button class="hide" id="btn0" onclick="reset()">重选文件</button>
  </div>
  <label class="tip" style="display:block;margin-top:8px"><input type="checkbox" id="force1"/> 这份表我确实要再导一遍（同一份文件默认只导一次，防止手抖翻倍）</label>
</div>

<!-- 第 23 轮 C9：账单只能手机上「粘贴文本」再一笔笔认领。电脑上导出的 xlsx
     传不进来 —— 后端 /import-xlsx 早就支持 type:'bank'，只是没人接。 -->
<div class="card">
  <h2>3.1 导入账单（微信 / 支付宝 / 银行）</h2>
  <div class="row">
    <input type="file" id="bf" accept=".xlsx,.xls,.csv"/>
    <button class="p" onclick="bankPreview()">先看看认出几笔</button>
  </div>
  <div id="bankMsg" class="tip"></div>
  <div id="bankRes"></div>
  <div class="row" id="bankRow" style="margin-top:10px">
    <button class="p hide" id="bankGo" onclick="bankImport()">确认入库</button>
    <button class="hide" id="bankRe" onclick="bankReset()">重选文件</button>
    <button class="hide" id="bankAuto" onclick="bankAuto()">一键自动认领</button>
  </div>
  <div class="tip">从微信 / 支付宝 / 银行导出的对账单 Excel 直接传上来，认出多少笔、收多少付多少先给你看，你点「确认入库」才真的写进账。<br/>入库以后还要一笔笔认到单子上（认领在下面这块）。</div>
</div>

<div class="card">
  <h2>3.2 还没认领的流水</h2>
  <div class="row">
    <button onclick="bankUnmatched()">看看还有多少笔</button>
  </div>
  <div id="umMsg" class="tip"></div>
  <div id="umBox"></div>
</div>

<!-- 第 23 轮 C8：月底收尾七件事、能不能结账，后端 /month-end 与 /close-precheck 都写好了，
     电脑上一直看不见 —— 月初想结账只能掏手机一条条看。
     按方案的风险提示，这里只做「看七件事 + 看能不能结」，真结账仍回手机（点错要解锁，代价大）。 -->
<div class="card">
  <h2>3.3 本月收尾（七件事 · 能不能结账）</h2>
  <div class="row">
    <input type="month" id="meM" style="padding:9px 12px;border:1px solid #d8dbe0;border-radius:8px;font-size:16px"/>
    <button class="p" onclick="monthEnd()">看看还差什么</button>
  </div>
  <div id="meMsg" class="tip"></div>
  <div id="meBox"></div>
  <div class="tip">真结账回手机做（报表 → 月结）：结完这个月就锁死，网页上点错要解锁，代价比省这几步大。</div>
</div>

<!-- 第 24 轮 C7：以前电脑上一个写操作都没有 —— /desk 的空账套引导偏偏让人
     「去电脑上记第一张单」，点过去却发现电脑上根本开不了单。这里补一个最小表单：
     客户、做什么、多少钱、什么时候结，四个框（跟小程序里开单最常用的那四个一模一样）。 -->
<div class="card">
  <h2>3.4 记一张单（应收 · 开单）</h2>
  <div class="row">
    <input type="text" id="noCust" placeholder="客户名（比如 恒达机械）" autocomplete="off"/>
    <input type="text" id="noItem" placeholder="做什么（比如 法兰盘，可不填）" autocomplete="off"/>
  </div>
  <div class="row" style="margin-top:10px">
    <input type="text" id="noAmt" placeholder="金额（比如 12500 或 12500.50）" inputmode="decimal"/>
    <input type="date" id="noDue" style="padding:9px 12px;border:1px solid #d8dbe0;border-radius:8px;font-size:16px"/>
  </div>
  <div class="row" style="margin-top:10px">
    <button class="p" onclick="newOrder(this)">记上这张单</button>
    <span class="tip" style="margin:0">收款日不填就按这家设的账期自动算</span>
  </div>
  <div id="noMsg" class="tip"></div>
  <div class="tip">这里的「金额」是<b>报价/开单额</b>（不含税也行，税在手机上补），不是收到的钱。
    收到钱用 <a href="/desk">看账台</a> 的「快速记一笔 → 记收款」。开完单想改、想删、想记成本，回手机小程序。</div>
</div>

<!-- 第 24 轮 C11：报价单后端四个接口（建/列/发/转单）全在，网页上零入口。
     老板常在电脑上算价、发报价，这里给最常用的两件事：发链接给客户、客户点头后转成单。 -->
<div class="card">
  <h2>3.5 报价单（发出去 · 客户点头就转成单）</h2>
  <div class="row">
    <button class="p" onclick="qList()">看报价单</button>
    <span class="tip" style="margin:0">新建报价还在手机小程序里（要算成本、挑价）</span>
  </div>
  <div id="qBox"></div>
  <div class="tip">「发给客户」生成的链接 7 天有效，客户在手机上点「这个价可以」你这边就能看到；
    他点头之后点「转成单子」，会自动开一张应收单（金额 = 单价 × 数量）。</div>
</div>

<div class="card">
  <h2>4. 整账套（换公司 / 换电脑）</h2>
  <div class="row">
    <select id="bk" class="mini" style="padding:9px 12px;border:1px solid #d8dbe0;border-radius:8px">
      <option value="1">主账套</option>
    </select>
    <button class="p" onclick="bookOut()">导出这本账（下载 JSON）</button>
  </div>
  <div class="row" style="margin-top:10px">
    <input type="file" id="bfJson" accept=".json,application/json"/>
    <button class="p" onclick="bookIn()">导入到这本账（整本覆盖）</button>
  </div>
  <div class="tip">导出的是账目本身（单据、流水、客户档案、材料、工资…），<b>不含</b>口令，也不含单据照片。换电脑、换账套、留个底都用它；导入会先自动备份现在的数据，再整本覆盖。</div>
  <hr style="border:none;border-top:1px solid #eef0f3;margin:16px 0"/>
  <div class="row">
    <input type="text" id="rs" placeholder="要清空就输入两个字：清空"/>
    <button onclick="bookReset()">一键初始化（清空重来）</button>
  </div>
  <div class="tip">换公司、或者试用完想从头来时用。清空的是<b>上面选中的这本账</b>：单据、流水、客户、材料、工资、备份、照片全清，账户和分类回到默认；<b>口令和账本名留着</b>；清空前会自动备份一份，点错了还能退回去。</div>
  <!-- 第 24 轮 C9：上面这句「点错了还能退回去」以前在网页上做不到 ——
       网页既不列备份、也不能恢复，只有手机上能。承诺写在这儿就得给按钮。 -->
  <hr style="border:none;border-top:1px solid #eef0f3;margin:16px 0"/>
  <div class="row">
    <button class="p" onclick="bkList()">看这台账上的备份（能不能退回去）</button>
  </div>
  <div id="bkBox"></div>
  <div class="tip">每份备份点「回到这一份」就整本恢复（恢复前会再自动留一份，退错还能回来）。备份是每次清空/导入前、以及每天凌晨自动留的，最近 30 份。</div>
</div>

<div class="card">
  <h2>5. 报表存档（存成 Excel，随时能翻）</h2>
  <div class="row">
    <select id="ak" class="mini" onchange="kindChg()" style="padding:9px 12px;border:1px solid #d8dbe0;border-radius:8px">
      <option value="daily">日报（某一天）</option>
      <option value="monthly" selected>月报（某个月，全套 8 张表）</option>
      <option value="yearly">年报（某一年）</option>
      <option value="ar">应收台账</option>
      <option value="ap">应付台账</option>
      <option value="ledger">明细账（按科目）</option>
      <option value="trial">科目余额表</option>
    </select>
    <input type="date" id="a_d" class="hide" style="max-width:180px"/>
    <input type="month" id="a_m" style="max-width:180px"/>
    <input type="text" id="a_y" class="hide" placeholder="2026" style="max-width:110px"/>
    <input type="date" id="a_f" class="hide" style="max-width:170px"/>
    <span id="a_sep" class="hide">~</span>
    <input type="date" id="a_t" class="hide" style="max-width:170px"/>
    <button class="p" onclick="arcDown()">下载 Excel</button>
  </div>
  <div class="tip" id="a_tip">月报：总览 / 利润表 / 资产负债表 / 应收明细 / 应付明细 / 收付流水 / 账龄 / 应收到期表。</div>
</div>

<div class="card">
  <h2>6. 账套（可以开几本 / 改名字）</h2>
  <div class="row">
    <button onclick="booksAll()">看我的账套</button>
    <span class="tip" style="margin:0">一本账 = 一个数据库，默认开 3 本，最多 9 本。</span>
  </div>
  <div id="bk_msg" class="tip"></div>
  <div id="bk_list"></div>
  <div class="tip">改名不用切账套：看到哪本改哪本。要操作某一本（导出 / 导入 / 初始化 / 看报表）先点「用这本」，如果那本有自己的口令，重新填一下再点「记住」。</div>

  <h2 style="font-size:15px;margin-top:18px">6.1 超级管理员（一个口令管所有账套）</h2>
  <div class="tip">每个账套都可以有自己的管理员口令（上面表格里「还没设口令」的那几本，用超级管理员给它设一个）。超级口令是给「所有账套都要管的人」用的：拿着它，进哪一本都是老板权限。</div>
  <div class="row">
    <input id="sup_pw" class="inp" type="password" placeholder="超级口令（至少 6 位）" autocomplete="new-password">
    <button onclick="setSuper()">设 / 改超级口令</button>
    <button onclick="setSuper(true)">关掉</button>
  </div>
  <div id="sup_msg" class="tip"></div>
  <div class="tip">存档建议：每个月结完账下一份月报，年底下一份年报，跟整账套 JSON 一起放文件夹；这些表是给人看和打印的，恢复数据还是用上面的整账套。</div>
</div>

<div class="card">
  <h2>7. 人员与权限（员工账号）</h2>
  <div class="tip">员工用<b>自己的 4 位口令</b>登录，记的账自动记上名字；能做什么按「权限」勾。员工永远不能删改单据、看不到毛利和金额类分析。<br>
  <b>员工是按账套分开的</b>：现在列的是「<span id="st_book">当前</span>」这本账的人。要在别的账套加人，先把上面的账套切过去，再加一次（同一个人可以只在一本账里有账号）。</div>
  <div class="row">
    <button onclick="loadStaff()">看员工账号</button>
    <label class="tip" style="margin:0"><input type="checkbox" id="sp_self_own"> 员工只能看自己录的单</label>
    <label class="tip" style="margin:0"><input type="checkbox" id="sp_scope_own"> 员工只能看自己负责的客户</label>
    <button onclick="saveStaffPerms()">保存这两项</button>
  </div>
  <div id="st_msg" class="tip"></div>
  <div id="st_pinbox" class="row hide" style="margin:8px 0">
    <input id="st_pinval" type="text" readonly style="max-width:180px;font-weight:700"/>
    <button onclick="copyPin()">复制口令</button>
    <span class="tip" style="margin:0">只显示这一次，抄好再关掉</span>
  </div>
  <div id="st_list"></div>

  <h2 style="font-size:15px;margin-top:18px">7.1 加一个人</h2>
  <div class="row">
    <input id="st_name" class="inp" type="text" placeholder="名字（如 小王）">
    <input id="st_pin" class="inp" type="text" placeholder="4 位口令（留空自动生成）">
  </div>
  <div id="st_mods" class="tip">模块权限：</div>
  <div class="row"><button onclick="addStaff()">加这个员工</button></div>
</div>

<script>window.__SRV_MONTH='${monthStr}';window.__SRV_TODAY='${todayStr}'</script>
<script src="/static/pc.js?v=${webVer}"></script>
</div></body></html>`
}
