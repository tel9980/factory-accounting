// backend/web.js
// 第 30 轮：网页端补页面 + 404 + PWA + 静态资源分片。
//
// 为什么单独一个文件：index.js 已经 2.7 万行，再往里塞 5 个页面会让「改一处、重跑全量」
// 的成本继续变高。这里只依赖 Hono 的 app 实例，不 import index.js 里的任何东西
// （避免循环 import：index.js → web.js → index.js 会把 helpers 变成 undefined）。
// 所以 esc / 金额格式化 / 样式都在这里自带一份，代价是几十行重复，换来的是可以单独测。
//
// 页面一律是「白壳 + 客户端拉 JSON」：口令走 localStorage（跟 /desk 一致），
// 浏览器导航没法带 x-access-key 头，服务端渲染就只能把口令塞进 URL —— 那会留在历史记录里。

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

// 与浏览器侧的 W.money 同一套口径：后端有些字段本身就是格式化好的字符串（"1,122,037.82"），
// 直接 Number() 会得 NaN → 服务端渲染的地方也会变成「—」。
const numOf = (n) => {
  if (n == null || n === '') return NaN
  if (typeof n === 'number') return n
  const t = String(n).replace(/[,，\s￥¥%]/g, '')
  return t === '' ? NaN : Number(t)
}
const fmt = (n) => {
  const v = numOf(n)
  if (!isFinite(v)) return '—'
  return v.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

// 版本号参与静态资源 URL，改一次内容就换一次，浏览器长缓存不会拿到旧代码
import { DESK_JS } from './desk_client.js'
import { PC_JS } from './pc_client.js'

const WEB_VER = '30.8.24'

const W_CSS = `
:root{--bg:#f4f6f8;--card:#fff;--ink:#1f2329;--dim:#6b7280;--line:#e3e6ea;--brand:#2563eb;--ok:#0f9d58;--warn:#d97706;--bad:#dc2626;--soft:#f8fafc}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif}
a{color:var(--brand);text-decoration:none}
a:hover{text-decoration:underline}
.wrap{max-width:1180px;margin:0 auto;padding:14px 16px 60px}
header.top{position:sticky;top:0;z-index:20;background:#fff;border-bottom:1px solid var(--line);box-shadow:0 1px 2px rgba(16,24,40,.04)}
.topin{max-width:1180px;margin:0 auto;display:flex;align-items:center;gap:10px;padding:9px 16px;flex-wrap:wrap}
.brand{font-weight:700;font-size:16px;margin-right:4px;white-space:nowrap}
nav.tabs{display:flex;gap:2px;flex-wrap:wrap;flex:1}
nav.tabs a{padding:6px 11px;border-radius:8px;color:#374151;font-size:14px;white-space:nowrap}
nav.tabs a:hover{background:#f1f3f5;text-decoration:none}
nav.tabs a.on{background:#e8f0fe;color:#1a56db;font-weight:600}
.topact{display:flex;gap:8px;align-items:center}
select,input,button{font:inherit}
select,input[type=text],input[type=date],input[type=number]{padding:6px 9px;border:1px solid var(--line);border-radius:8px;background:#fff;color:var(--ink)}
button{padding:6px 12px;border:1px solid var(--line);border-radius:8px;background:#fff;cursor:pointer}
button.mini{padding:6px 10px;font-size:12px;line-height:1.5;border-radius:6px;color:#6b7280;min-height:34px}
button.primary{background:var(--brand);border-color:var(--brand);color:#fff}
button:hover{border-color:#c7ccd3}
button.primary:hover{background:#1d4ed8}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px 16px;margin-bottom:14px;overflow-x:auto;-webkit-overflow-scrolling:touch}
.card h2{margin:0 0 10px;font-size:15px;font-weight:650;display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.card h2 .sub{font-weight:400;color:var(--dim);font-size:13px}
.grid{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(180px,1fr))}
.kpi{background:#fff;border:1px solid var(--line);border-radius:12px;padding:12px 14px}
.kpi .k{color:var(--dim);font-size:13px;margin-bottom:4px}
.kpi .v{font-size:22px;font-weight:700;font-variant-numeric:tabular-nums;letter-spacing:-.3px}
.kpi .n{color:var(--dim);font-size:12px;margin-top:3px}
.v.ok{color:var(--ok)}.v.warn{color:var(--warn)}.v.bad{color:var(--bad)}
table.t{width:100%;border-collapse:collapse;font-size:14px}
table.t th,table.t td{padding:7px 9px;border-bottom:1px solid #eef0f3;text-align:left;vertical-align:top}
table.t th{color:var(--dim);font-weight:600;font-size:13px;background:var(--soft);position:sticky;top:0}
table.t td.num,table.t th.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
table.t tr:hover td{background:#fcfcfd}
.scroll{overflow:auto;max-height:62vh;border:1px solid var(--line);border-radius:10px}
.badge{display:inline-block;padding:1px 8px;border-radius:999px;font-size:12px;border:1px solid transparent;white-space:nowrap}
.badge.ok{background:#e7f6ec;color:#0b7a43;border-color:#bfe6cd}
.badge.warn{background:#fdf3e3;color:#9a5b06;border-color:#f3ddb5}
.badge.bad{background:#fdecec;color:#a51b1b;border-color:#f6c9c9}
.badge.dim{background:#f1f3f5;color:#4b5563;border-color:#e3e6ea}
.note{color:var(--dim);font-size:13px;margin:8px 0 0}
.line{background:#f0f7ff;border:1px solid #cfe3ff;border-radius:10px;padding:10px 12px;margin:0 0 12px;font-size:14px}
.line.warn{background:#fff8ec;border-color:#f6e0b8}
.line.bad{background:#fff1f1;border-color:#f7cccc}
.verdict{font-size:15px;line-height:1.7}
.empty{color:var(--dim);text-align:center;padding:26px 10px;font-size:14px}
.gate{max-width:380px;margin:12vh auto;background:#fff;border:1px solid var(--line);border-radius:14px;padding:22px}
.gate h1{font-size:18px;margin:0 0 6px}
.gate p{color:var(--dim);font-size:13px;margin:0 0 14px}
.gate input{width:100%;margin-bottom:10px;padding:9px 11px}
.gate button{width:100%;padding:9px}
.err{color:var(--bad);font-size:13px;min-height:18px}
.hint{color:var(--dim);font-size:12px}
.chart{width:100%;height:auto;display:block}
.legend{display:flex;gap:14px;flex-wrap:wrap;font-size:12px;color:var(--dim);margin-top:6px}
.legend i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:4px;vertical-align:-1px}
.heat td.h{text-align:right;font-variant-numeric:tabular-nums;font-size:12.5px;padding:5px 7px;border:1px solid #fff}
.heat td.h.z{color:#b9bec6}
.rowbtns{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}
@media(max-width:640px){
 /* 第 63 轮：输入框 ≥16px —— 小于 16px 时 iOS 一聚焦就把整页放大，缩不回来 */
 input:not([type=checkbox]):not([type=radio]),select,textarea{font-size:16px}
 .wrap{padding:10px 10px 50px}
 .kpi .v{font-size:19px}
 nav.tabs{order:3;width:100%;overflow-x:auto;flex-wrap:nowrap}
 table.t{font-size:13px}
}
@media print{
 header.top,.topact,nav.tabs,.rowbtns,.noprint{display:none!important}
 body{background:#fff}
 .card{border:0;padding:0;margin:0 0 10px;break-inside:avoid}
 .wrap{max-width:none;padding:0}
 .scroll{max-height:none;border:0;overflow:visible}
}
`

// 客户端公共库：口令 / 请求 / 格式化 / SVG 图表 / 下载。
// 注意：这段是**字符串**，里面不能出现反引号和 ${，否则会被外层模板吃掉。
const W_JS = `
(function(){
  var LS_KEY='fa_key', LS_BOOK='fa_book';
  window.W = {};
  W.key=function(){try{return localStorage.getItem(LS_KEY)||''}catch(e){return ''}};
  W.setKey=function(v){try{localStorage.setItem(LS_KEY,v)}catch(e){}};
  W.book=function(){try{return localStorage.getItem(LS_BOOK)||''}catch(e){return ''}};
  W.setBook=function(v){try{v?localStorage.setItem(LS_BOOK,v):localStorage.removeItem(LS_BOOK)}catch(e){}};
  // 第 33 轮（用演示账套跑网页端才暴露）：/boss-board 的 t.profit / t.cash 这些字段是
  // **后端已经格式化好的字符串**（"1,122,037.82"），Number() 一遇千分位逗号就是 NaN。
  // 以前 page 里凡是走 W.money(t.xxx) 的地方全都渲染成「—」，页面看着能开、数字全是横线。
  // 现在统一先剥掉千分位、百分号、货币符号、全角逗号，再 Number。
  var numOf=function(n){
    if(n===null||n===undefined||n==='')return NaN;
    if(typeof n==='number')return n;
    var t=String(n).replace(/[,，\s￥¥%]/g,'');
    return t===''?NaN:Number(t);
  };
  W.num=numOf;
  // 「比上月多/少 ¥x」这一句，主数字变动时一起用，避免卡片里句子各写一份
  // 第 52 轮：月初打开老板屏，本月才过 1 天，「比上月少 ¥1,345,638」是必然的 ——
  // 老板看到会以为出事了。当月且不到 8 号时补一句「本月才过 N 天」，别跟整月比。
  W.dom=function(){ var t=String((typeof window!=='undefined'&&window.__SRV_TODAY)||''); var n=Number(t.slice(8,10)); return n>0?n:0 };
  W.fxUpDown=function(t){t=t||{};
    var s='；比上月'+(t.up?'多':'少')+' ¥'+(W.money0(t.delta)||'0');
    var dm=W.dom();
    if(t.month&&String(t.month)===W.month()&&dm>=1&&dm<=7) s+='（本月才过 '+dm+' 天，别跟整月比）';
    return s};
  W.money=function(n){var v=numOf(n);if(!isFinite(v))return '—';
    return v.toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2})};
  W.money0=function(n){var v=numOf(n);if(!isFinite(v))return '—';
    return v.toLocaleString('zh-CN',{maximumFractionDigits:0})};
  W.wan=function(n){var v=numOf(n);if(!isFinite(v))return '—';
    if(Math.abs(v)>=10000)return (v/10000).toFixed(Math.abs(v)>=1000000?0:1)+'万';
    return W.money0(v)};
  W.esc=function(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){
    return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})};
  // 第 31 轮 S1：网页端请求统一加超时（12 秒）并自动重试一次。
  // 以前裸 fetch，网慢的时候页面永远停在「正在取…」，什么都没有提示。
  W.req=function(p,opt,ms){
    opt=opt||{};
    var ctl=(typeof AbortController!=='undefined')?new AbortController():null;
    if(ctl)opt.signal=ctl.signal;
    var tid=ctl?setTimeout(function(){try{ctl.abort()}catch(e){}},ms||12000):0;
    var pr=fetch(p,opt);
    if(!tid)return pr;
    return pr.then(function(r){clearTimeout(tid);return r},function(e){clearTimeout(tid);throw e});
  };
  W.retry=function(fn,n){n=(n==null)?1:n;
    return fn().catch(function(e){
      if(!e||e.auth||n<=0)throw e;
      return new Promise(function(res){setTimeout(res,600)}).then(function(){return W.retry(fn,n-1)});
    });
  };
  // 第 71 轮 P1-2 补：统一把后端返回的 code 挂到 Error 上。
  // 以前只有部分分支挂了 code，非 JSON 的失败（网关 502 的 HTML）直接变成「JSON 解析异常」，
  // 前端就永远翻译不出 bad_amount 这种具体原因。
  W._err=function(r,j,extra){
    var e=new Error((j&&j.error)||('HTTP '+r.status));
    e.code=(j&&j.code)||''; e.status=r.status;
    if(extra) for(var k in extra) e[k]=extra[k];
    return e;
  };
  // 失败响应统一出 Error：是 JSON 就带上 code，不是 JSON 也给出 status（别让它变成解析异常）。
  W._fail=function(r){
    return r.text().catch(function(){return ''}).then(function(t){
      var j=null; try{j=JSON.parse(t)}catch(x){}
      if(j) return W._err(r,j);
      var e=new Error('HTTP '+r.status+'：'+String(t||'').slice(0,160)); e.status=r.status; e.code='';
      return e;
    });
  };
  W.api=function(p){
    var h={'x-access-key':W.key()};var b=W.book();if(b)h['x-book']=b;
    return W.retry(function(){return W.req(p,{headers:h})}).then(function(r){
      if(r.status===401||r.status===403){
        return r.json().catch(function(){return {}}).then(function(j){
          // 第 47 轮：403 和 401 以前都标成 e.auth，于是员工打开老板屏、
          // 接口回 403「员工看不到毛利」时，页面上写的是「口令不对或已失效」——
          // 员工会以为自己的口令坏了，反复退出重输。403 是「你身份没问题，但这页不给你看」。
          var staff=(j.code==='staff_denied')||(j.code==='demo_readonly');
          var msg=j.error||('HTTP '+r.status);
          if(staff) msg=(j.code==='demo_readonly')
            ? '演示账套不能导出、不能备份。要导出请用自己的口令进来。'
            : '这一页只有老板能看（毛利、现金余额、年度结算）。记单、收款、报支出请用「看账台」。';
          var e=new Error(msg);
          e.auth=(r.status===401);e.code=j.code;e.staff=staff;throw e});
      }
      if(!r.ok)return W._fail(r).then(function(e){throw e});
      return r.json();
    });
  };
  W.post=function(p,body){
    var h={'x-access-key':W.key(),'content-type':'application/json'};var b=W.book();if(b)h['x-book']=b;
    return W.req(p,{method:'POST',headers:h,body:JSON.stringify(body||{})}).then(function(r){
      if(r.status===401||r.status===403)return r.json().catch(function(){return {}}).then(function(j){
        var e=new Error(j.error||('HTTP '+r.status));e.auth=true;e.code=j.code;e.status=r.status;throw e});
      return W._send(r);
    });
  };
  W.patch=function(p,body){
    var h={'x-access-key':W.key(),'content-type':'application/json'};var b=W.book();if(b)h['x-book']=b;
    return W.req(p,{method:'PATCH',headers:h,body:JSON.stringify(body||{})}).then(function(r){
      if(r.status===401||r.status===403)return r.json().catch(function(){return {}}).then(function(j){
        var e=new Error(j.error||('HTTP '+r.status));e.auth=true;e.code=j.code;e.status=r.status;throw e});
      return W._send(r);
    });
  };
  // POST / PATCH 共用：先把 body 当文本读，是 JSON 就解析；失败时绝不抛「JSON 解析异常」，
  // 而是给出带 status/code 的错 —— 老板的提示条上才能写人话。
  W._send=function(r){
    return r.text().then(function(t){
      var j=null; try{j=JSON.parse(t)}catch(x){}
      if(!r.ok){ if(j) return Promise.reject(W._err(r,j)); var e=new Error('HTTP '+r.status+'：'+String(t||'').slice(0,160)); e.status=r.status; throw e }
      if(!j){ var e2=new Error('服务返回的不是 JSON（HTTP '+r.status+'）'); e2.status=r.status; throw e2 }
      return j
    })
  };
  // 第 71 轮 P1-2：后端把金额认不出的原因说清楚了（code:'bad_amount'），
  // 但以前前端一律弹「HTTP 400：{...}」，老板看到的是一串英文和括号。
  // 这里把已知 code 翻成人话，并把光标停回出问题的那个输入框 —— 后端的好意得真到用户眼前。
  W.explain=function(e,sel){
    var code=(e&&e.code)||'';
    var msg=(e&&e.message)||'';
    if(code==='bad_amount'){
      // 后端给的原文就是「金额没看懂，填数字就行（比如 3000 或 3,000）」
      if(sel)try{var el=document.querySelector(sel);if(el){el.focus();if(el.select)el.select()}}catch(x){}
      return msg||'金额没看懂，填数字就行（比如 3000 或 3,000）';
    }
    if(code==='bad_opening')  return msg||'期初要填正常数字（比如 5000 或 0）';
    if(code==='bad_tax')      return msg||'税率要填 0 到 100 之间的数字（13 表示 13%）';
    if(code==='has_flow')     return msg||'这个账户已经记过账了，期初不能再改；要补差额请记一笔「调整」';
    if(code==='month_locked') return msg||'这个月已经结账锁定了，先解锁再改';
    if(code==='dup_soon')     return (msg||'刚刚记过一笔一样的')+' —— 确实又记一笔就改一下金额或等两分钟';
    return msg||('没成功（' + (e&&e.status||'') + '）');
  };
  // 第 45 轮：年度结算页一次要 5 个接口，厂里弱网下就是 5 个来回。
  // 后端早有 /batch 一次转发多条 GET（小程序在用），这里接上；失败就退回逐个发，不影响可用性。
  W.batch=function(paths){
    return W.post('/batch',{qs:paths}).then(function(d){
      if(!d||!Array.isArray(d.results)||d.results.length!==paths.length) throw new Error('batch shape');
      return d.results.map(function(x){ return (x&&x.ok===false)?{}:(x||{}) });
    }).catch(function(){
      return Promise.all(paths.map(function(p){return W.api(p).catch(function(){return {}})}));
    });
  };
  W.month=function(){ if(typeof window!=='undefined' && window.__SRV_MONTH) return String(window.__SRV_MONTH); var d=new Date();return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')};
  W.addMonth=function(mm,n){var p=mm.split('-');var d=new Date(Number(p[0]),Number(p[1])-1+n,1);
    return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')};
  // 身份到了就回调一次（立刻知道就立刻回调）。
  W.onRole=function(fn){ try{ if(W.role){ fn(W.role); return } (W.ROLE_CB=W.ROLE_CB||[]).push(fn) }catch(e){} };
  W.gate=function(onok){
    var host=document.getElementById('gate');
    if(!host)return;
    // 第 34 轮真机：以前口令已经存在就直接 return，于是「演示条」「导出禁用」只有输口令那一页生效，
    // 换到别的页就全丢了。现在两条路都去问一次 /me（很轻，一次请求），把身份补上。
    function mark(me,books){
      W.role=(me&&me.role)||'';
      // 第 65 轮：有的页面要按身份决定能不能看（体检页会把全公司开单额摊开），
      // 而身份是并发拿的（不能挡住取数）。这里把「身份到了」广播出去，
      // 页面自己决定画什么，不必各自再问一次 /me（那就又多一趟往返）。
      try { var _cb=W.ROLE_CB||[]; W.ROLE_CB=[]; for(var _i=0;_i<_cb.length;_i++){ try{ _cb[_i](W.role) }catch(e){} } } catch(e) {}
      // 账套下拉只有老板能拿（/books-all 对员工/演示是 403）。在这里一次决定，
      // 别让每个页面自己调 W.books —— 少一次请求，也不会在控制台留一条红色 403。
      if(W.role==='owner') W.books(document.getElementById('wbk'), books);
      // （books 是合批带回来的 /books-all，拿不到就让 W.books 自己再问一次）
      else { var bs=document.getElementById('wbk'); if(bs) bs.style.display='none' }
      if(W.role==='demo'){
        var b=document.getElementById('wexp');
        if(b){b.disabled=true;b.title='演示账套不能导出（要导出请用自己的口令进来）';
          b.style.opacity='.45';b.style.cursor='not-allowed'}
        var bar=document.getElementById('wbar');
        if(bar)bar.style.display='block';
      }
      // 第 44 轮：员工口令打开老板屏、税费台账、年度结算只会得到一片空白（接口 403 被吞了）。
      // 与其让人以为坏了，不如直接说清楚，并把只有老板能看的导航项藏掉。
      if(W.role==='staff'){
        var sb=document.getElementById('wbar');
        if(sb){ sb.style.background='#e8f0fe'; sb.style.borderBottomColor='#bfdbfe'; sb.style.color='#1e3a8a'; sb.style.display='block';
          sb.innerHTML='👤 <b>你是员工口令</b>：记单、收款、报支出都能用；毛利、现金余额、年度结算这些只有老板能看。' }
        var OWNER_ONLY={ boss:1, audit:1, precheck:1, tax:1, year:1, dates:1, ar:1, ap:1 };
        var links=document.querySelectorAll('nav.tabs a');
        for(var i=0;i<links.length;i++){
          var href=String(links[i].getAttribute('href')||'');
          var k=href.indexOf('/web/')===0?href.slice(5):'';
          if(OWNER_ONLY[k]) links[i].style.display='none';
        }
      }
    }
    if(W.key()){
      host.style.display='none';
      // 第 45 轮真机抓到的：这条「已经记住口令」的分支以前只调 mark() 就 return，
      // 从不调 onok —— 于是「输过一次口令以后，刷新任何 /web/* 页面都是空白」，
      // 只有第一次输口令那一次（走 go()）才正常。加载数据的入口全在 onok 里。
      // 第 46 轮：以前是「等 /me 回来 → 再 onok → 页面才开始拉数据」，
      // 弱网下一趟往返 400ms 全白等。身份只影响导航显隐和演示条，
      // 不影响页面数据，所以两边同时发。
      // 第 47 轮：/me 和 /books-all 合成一次 /batch（弱网下一趟往返），
      // 但仍然不让它挡着页面拉数据 —— 身份只影响导航和账套下拉。
      W.batch(['/me','/books-all']).then(function(rs){
        mark((rs&&rs[0])||{}, (rs&&rs[1])||null);
      }).catch(function(){});
      onok&&onok();
      return;
    }
    host.style.display='block';
    host.innerHTML='<div class="gate"><h1>输入口令</h1>'+
      '<p>跟「看账台」同一个口令。输一次这台电脑就记住了。</p>'+
      '<input id="gk" type="password" placeholder="口令" autocomplete="current-password">'+
      '<button class="primary" id="gb">进去</button><div class="err" id="ge"></div>'+
      '<p class="hint" style="margin-top:10px">忘了？在手机上打开「设置 → 口令」重置。</p></div>';
    var k=document.getElementById('gk');
    k.focus();
    function go(){
      var v=(k.value||'').trim();if(!v){document.getElementById('ge').textContent='先输口令';return}
      W.setKey(v);
      fetch('/me',{headers:{'x-access-key':v}}).then(function(r){
        if(r.status===401){W.setKey('');document.getElementById('ge').textContent='口令不对';return}
        return r.json().catch(function(){return {}}).then(function(me){
          mark(me);
          // 第 34 轮真机才发现的：口令输对了、数据也拉回来了（#app 已经填满），
          // 但口令框本身没人把它关掉 —— 只有刷新后才藏。老板输完口令看到还停在
          // 「输入口令」这一屏，会以为没进去，一直重复输。
          host.style.display='none';
          onok&&onok();
        });
      }).catch(function(){document.getElementById('ge').textContent='连不上服务器'});
    }
    document.getElementById('gb').onclick=go;
    k.onkeydown=function(e){if(e.key==='Enter')go()};
  };
  // 账套切换：只有老板能拿到列表，员工/老板视角口令会 403，静默隐藏
  // pre：已经拿到的 /books-all 结果（第 47 轮起由 W.gate 的合批顺带带回来，省一趟往返）
  W.books=function(sel,pre){
    if(!sel)return;
    // 没口令就别问：第一次进页面时口令还没输，这时候打 /books-all 只会换回一个 401，
    // 控制台里多一条红字，看着像坏了。chars 同上，非老板也不问（/books-all 对他们 403）。
    if(!W.key()){sel.style.display='none';return}
    function draw(j){
      var list=(j&&j.books)||[];if(list.length<2){sel.style.display='none';return}
      var cur=W.book()||String(j.current||list[0].id);
      sel.innerHTML=list.map(function(b){
        return '<option value="'+b.id+'"'+(String(b.id)===String(cur)?' selected':'')+'>'+
          W.esc(b.name||('第'+b.id+'本账'))+'</option>'}).join('');
      sel.style.display='';
      sel.onchange=function(){W.setBook(sel.value);location.reload()};
    }
    if(pre&&Array.isArray(pre.books)){ draw(pre); return }
    W.api('/books-all').then(draw).catch(function(){sel.style.display='none'});
  };
  // 导出 Excel：接口回 {ok,name,b64}
  W.exportXlsx=function(){
    // 第 33 轮：跟着页面上的账期导出（以前不带 month，后端用服务器当月，
    // 11 月的账导出来是 12 月的空表）
    var bm=document.getElementById('bm');var mm=(bm&&bm.value)||W.month();
    W.api('/export-xlsx'+ (mm?('?month='+encodeURIComponent(mm)):'')).then(function(j){
      if(!j||!j.b64)throw new Error('导出没拿到文件');
      var bin=atob(j.b64);var u8=new Uint8Array(bin.length);
      for(var i=0;i<bin.length;i++)u8[i]=bin.charCodeAt(i);
      var blob=new Blob([u8],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
      var a=document.createElement('a');a.href=URL.createObjectURL(blob);
      a.download=j.name||'记账导出.xlsx';document.body.appendChild(a);a.click();
      setTimeout(function(){URL.revokeObjectURL(a.href);a.remove()},1500);
    }).catch(function(e){alert('导出失败：'+e.message)});
  };
  // 柱+线图：items=[{label,bar,line}]；bar/line 都按同一比例尺
  // 柱+线。第 38 轮重写：以前全程用 Math.abs(值) 算高度，
  // 到手是负数的月份（收得比付得少）会被画成「和赚了一样高的一根」，亏 1.5 万看着像赚 1.5 万。
  // 现在按 [lo,hi] 真实区间映射：0 有一条基线，负值柱画到基线下面、标红。
  W.bars=function(items,opt){
    opt=opt||{};
    var W0=opt.w||640,H0=opt.h||190,padL=opt.padL==null?46:opt.padL,padB=26,padT=12;
    var N=W.num||function(x){return Number(x)};
    var vals=[];
    items.forEach(function(it){vals.push(N(it.bar)||0);if(it.line!=null)vals.push(N(it.line)||0)});
    var hi=Math.max.apply(null,vals.concat([0])),lo=Math.min.apply(null,vals.concat([0]));
    if(!isFinite(hi))hi=0; if(!isFinite(lo))lo=0;
    if(hi===lo){hi=hi+1;lo=lo-1}
    var span=hi-lo,iw=W0-padL-10,ih=H0-padB-padT,n=items.length||1;
    var yOf=function(v){return padT+ih*(hi-v)/span};
    var y0=yOf(0);
    var bw=Math.max(3,Math.min(34,iw/n*0.62));
    var s='<svg class="chart" viewBox="0 0 '+W0+' '+H0+'" role="img">';
    // 三条网格：上界 / 0 基线 / 下界
    [[hi,'#eef0f3'],[0,'#cfd4da'],[lo,'#eef0f3']].forEach(function(g){
      var y=yOf(g[0]);
      s+='<line x1="'+padL+'" y1="'+y+'" x2="'+(W0-6)+'" y2="'+y+'" stroke="'+g[1]+'"/>';
      s+='<text x="'+(padL-6)+'" y="'+(y+4)+'" font-size="10" fill="#9aa1ab" text-anchor="end">'+W.wan(g[0])+'</text>';
    });
    var pts=[];
    items.forEach(function(it,i){
      var cx=padL+iw*(i+0.5)/n;
      var v=N(it.bar)||0;
      var yv=yOf(v),bh=Math.abs(yv-y0);
      var yTop=Math.min(yv,y0);
      s+='<rect x="'+(cx-bw/2)+'" y="'+yTop+'" width="'+bw+'" height="'+Math.max(0,bh)+'" rx="2" fill="'+(v<0?'#f2a3a3':(opt.color||'#93b4f7'))+'"/>';
      if(i%2===0||n<=12)s+='<text x="'+cx+'" y="'+(H0-8)+'" font-size="10" fill="#9aa1ab" text-anchor="middle">'+W.esc(String(it.label).length===7?String(it.label).slice(5):String(it.label))+'</text>';
      if(it.line!=null)pts.push([cx,yOf(N(it.line)||0)]);
    });
    if(pts.length>1)s+='<polyline fill="none" stroke="'+(opt.lineColor||'#f59e0b')+'" stroke-width="2" points="'+pts.map(function(p){return p[0].toFixed(1)+','+p[1].toFixed(1)}).join(' ')+'"/>';
    // 负值点补红点，一眼看出哪几个月是倒贴的
    items.forEach(function(it,i){
      if(it.line==null)return;
      if((N(it.line)||0)<0){var cx=padL+iw*(i+0.5)/n;s+='<circle cx="'+cx.toFixed(1)+'" cy="'+yOf(N(it.line)).toFixed(1)+'" r="3" fill="#e5484d"/>'}
    });
    s+='</svg>';
    return s;
  };
  // 横向堆叠条：parts=[{label,value,color}]
  W.stack=function(parts,opt){
    opt=opt||{};var tot=parts.reduce(function(a,p){return a+Math.max(0,p.value||0)},0)||1;
    var s='<div style="display:flex;height:26px;border-radius:6px;overflow:hidden;border:1px solid #e3e6ea">';
    parts.forEach(function(p){
      var w=Math.max(0,(p.value||0)/tot*100);
      if(w<=0)return;
      s+='<div title="'+W.esc(p.label)+' '+W.money(p.value)+'" style="width:'+w.toFixed(3)+'%;background:'+p.color+'"></div>';
    });
    s+='</div><div class="legend">';
    parts.forEach(function(p){
      s+='<span><i style="background:'+p.color+'"></i>'+W.esc(p.label)+' '+W.money0(p.value)+
        '（'+(tot?((p.value||0)/tot*100).toFixed(1):'0')+'%）</span>';
    });
    return s+'</div>';
  };
  W.monthPick=function(el,val,onch){
    if(!el)return;
    el.value=val||W.month();
    el.onchange=function(){onch(el.value)};
  };
  W.setNav=function(id){var a=document.querySelectorAll('nav.tabs a');
    for(var i=0;i<a.length;i++){if(a[i].getAttribute('data-k')===id)a[i].className='on'}};
})();
`

const NAV_ITEMS = [
  { k: 'boss', href: '/web/boss', label: '老板屏' },
  { k: 'audit', href: '/web/audit', label: '月度体检' },
  { k: 'precheck', href: '/web/precheck', label: '结账前' },
  { k: 'acks', href: '/web/acks', label: '客户确认' },
  { k: 'ar', href: '/web/ar', label: '应收' },
  { k: 'ap', href: '/web/ap', label: '应付' },
  { k: 'matrix', href: '/web/matrix', label: '客户×月' },
  { k: 'tax', href: '/web/tax', label: '税费台账' },
  { k: 'year', href: '/web/year', label: '年度结算' },
  { k: 'dates', href: '/web/dates', label: '日期修正' },
  { k: 'desk', href: '/desk', label: '看账台' },
  { k: 'pc', href: '/pc', label: '电脑填表' }
]

function navHtml(active) {
  return '<nav class="tabs">' + NAV_ITEMS.map((n) =>
    `<a href="${n.href}" data-k="${n.k}"${n.k === active ? ' class="on"' : ''}>${esc(n.label)}</a>`).join('') + '</nav>'
}


function shell({ title, active, body, script = '', desc = '' }) {
  return `<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#ffffff">
<meta name="robots" content="noindex,nofollow">
<title>${esc(title)} · 加工费记账</title>
${desc ? `<meta name="description" content="${esc(desc)}">` : ''}
<link rel="manifest" href="/manifest.webmanifest?v=${WEB_VER}">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='7' fill='%232563eb'/%3E%3Ctext x='16' y='22' font-size='16' font-family='sans-serif' fill='%23fff' text-anchor='middle'%3E%E8%AE%B0%3C/text%3E%3C/svg%3E">
<link rel="stylesheet" href="/static/w.css?v=${WEB_VER}">
<style>${W_CSS}</style>
</head><body>
<header class="top"><div class="topin">
  <span class="brand">加工费记账</span>
  ${navHtml(active)}
  <div class="topact">
    <select id="wbk" style="display:none" title="换一本账"></select>
    <button type="button" id="wexp" title="导出整本账到 Excel">导出</button>
  </div>
</div></header>
<!-- 演示身份专用提示：这些页上的数字是示例数据，不是老板自己的账 -->
<div id="wbar" style="display:none;background:#fef3c7;border-bottom:1px solid #fcd34d;color:#78350f;padding:7px 14px;font-size:13px">
  👀 <b>演示账套</b>：下面是示例数据，不是你的账。可以随便试记，导出和备份是关掉的。
</div>
<div class="wrap">
  <div id="gate"></div>
  ${body}
  <div id="app"></div>
</div>
<script>window.__SRV_MONTH='${SRV_MONTH()}';window.__SRV_TODAY='${SRV_TODAY()}'</script>
<script src="/static/w.js?v=${WEB_VER}"></script>
<script>
W.setNav(${JSON.stringify(active)});
document.getElementById('wexp').onclick=W.exportXlsx;
W.gate(function(){ if(window.PAGE_INIT) PAGE_INIT(); else location.reload() });
${script}
</script>
</body></html>`
}

// ---------------------------------------------------------------- 应收 / 应付 管理
// 第 67 轮：以前网页端没有「应收」「应付」这两个页面 —— 只在老板屏底部各有一张
// 「欠最多的 3 家」，明细要回 /desk 那两张挤在 560px 表格里、手机上还得横滑的卡片。
// 这一页把四件事放在一起：一眼看多少（KPI）/ 钱压在哪个账龄段（分布条）/
// 哪几家最该催（Top 20）/ 逐张明细（可搜、可筛、可排序、可翻页、可导出）。
function billPage(type) {
  const T = type === 'ap' ? 'ap' : 'ar'
  const isAp = T === 'ap'
  const zh = isAp ? '应付' : '应收'
  const partyWord = isAp ? '供应商' : '客户'
  const body = `
<div class="card" id="bar">
  <div class="rowbtns" style="margin:0 0 10px">
    <a href="/web/ar" class="btn ${isAp ? '' : 'on'}" style="padding:7px 14px;border:1px solid var(--line);border-radius:8px;${isAp ? '' : 'background:#e8f0fe;color:#1a56db;font-weight:600'}">💰 应收（该收的钱）</a>
    <a href="/web/ap" class="btn" style="padding:7px 14px;border:1px solid var(--line);border-radius:8px;${isAp ? 'background:#e8f0fe;color:#1a56db;font-weight:600' : ''}">💸 应付（该付的钱）</a>
    <span style="flex:1"></span>
    <button type="button" id="exp" title="导出这份${zh}到期表（Excel）">⬇ 导出 Excel</button>
  </div>
  <div class="rowbtns" style="margin:0">
    <input type="text" id="kw" placeholder="搜${partyWord} / 品名 / 单号" style="min-width:180px;flex:0 0 auto">
    <select id="st">
      <option value="open">未结清</option>
      <option value="overdue">拖过 30 天</option>
      <option value="due">7 天内到期</option>
      <option value="closed">已结清</option>
      <option value="all">全部</option>
    </select>
    <select id="so">
      <option value="days">拖得最久在前</option>
      <option value="amount">金额大的在前</option>
      <option value="due">快到期的在前</option>
      <option value="new">最新开单在前</option>
    </select>
    <button type="button" class="primary" id="go">查</button>
    <span class="hint" id="sum"></span>
  </div>
</div>
<div id="kpis" class="grid" style="margin-bottom:14px"></div>
<div class="card" id="agingCard" style="display:none">
  <h2>钱压在哪个账龄段 <span class="sub" id="agingSum"></span></h2>
  <div id="aging"></div>
</div>
${isAp ? '' : `<div class="card" id="nodueCard" style="display:none">
  <h2>没填到期日的单 <span class="sub">不填到期日，这一屏和催收都算不准</span></h2>
  <p class="note" id="nodueTip" style="margin-top:0"></p>
  <div class="rowbtns" style="margin:0">
    <input type="date" id="nodueDate"><button type="button" id="nodueGo">按这个日期批量补上</button>
  </div>
</div>`}
<div class="card" id="riskCard" style="display:none">
  <h2>最该先处理的 ${partyWord} <span class="sub">按拖得最久排，前 20 家</span></h2>
  <div id="risk"></div>
</div>
<div class="card">
  <h2>逐张明细 <span class="sub" id="listSum"></span></h2>
  <div id="list"><div class="empty">加载中…</div></div>
  <div class="rowbtns" style="margin-top:10px">
    <button type="button" id="prev">← 上一页</button>
    <button type="button" id="next">下一页 →</button>
    <span class="hint" id="page"></span>
  </div>
</div>
`
  const script = `
var TY='${T}';
var OFF=0, LIM=50, TOTAL=0;
function PAGE_INIT(){
  document.getElementById('go').onclick=function(){ OFF=0; load() };
  document.getElementById('prev').onclick=function(){ if(OFF>0){ OFF=Math.max(0,OFF-LIM); loadList() } };
  document.getElementById('next').onclick=function(){ if(OFF+LIM<TOTAL){ OFF+=LIM; loadList() } };
  document.getElementById('st').onchange=function(){ OFF=0; loadList() };
  document.getElementById('so').onchange=function(){ OFF=0; loadList() };
  var kwEl=document.getElementById('kw');
  var t=null; kwEl.oninput=function(){ if(t)clearTimeout(t); t=setTimeout(function(){ OFF=0; loadList() },280) };
  document.getElementById('exp').onclick=dlXlsx;
  (function(){ var nd=document.getElementById('nodueDate'); if(nd&&!nd.value){
    var t=new Date(Date.now()+30*86400000); nd.value=t.toISOString().slice(0,10) } })();
  ${isAp ? '' : "document.getElementById('nodueGo').onclick=nodueGo;"}
  load()
}
function q(){
  var kw=document.getElementById('kw').value||'';
  var st=document.getElementById('st').value||'open';
  var so=document.getElementById('so').value||'days';
  return '/ar?status='+st+'&sort='+so+'&lim='+LIM+'&off='+OFF+(kw?('&kw='+encodeURIComponent(kw)):'') + (TY==='ap'?'&type=ap':'');
}
function load(){ loadKpi(); loadAging(); loadList() }
function loadKpi(){
  W.api('/ar-summary?type='+TY).then(function(d){
    var h='';
    h+=kpiBox('还欠着（未结清）',W.money(d.open_amount),(d.open_count||0).toLocaleString('zh-CN')+' 张单');
    h+=kpiBox('其中已逾期',W.money(d.overdue_amount),(d.overdue_count||0).toLocaleString('zh-CN')+' 张',W.num(d.overdue_amount)>0?'bad':'');
    h+='<div class="kpi"><div class="k">这个月新开 / 已结</div><div class="v">'+W.money(d.month_new)+'</div><div class="n">已结 '+W.money(d.month_settled)+'</div></div>';
    document.getElementById('kpis').innerHTML=h;
    document.getElementById('sum').textContent='';
  }).catch(function(e){ document.getElementById('kpis').innerHTML='<div class="card"><div class="empty">'+W.esc(e.message||'加载失败')+'</div></div>' });
}
function kpiBox(k,v,n,cls){
  return '<div class="kpi"><div class="k">'+W.esc(k)+'</div><div class="v '+(cls||'')+'">'+v+'</div><div class="n">'+W.esc(n||'')+'</div></div>';
}
function loadAging(){
  W.api('/aging?type='+TY).then(function(d){
    var bs=d.buckets||[];
    if(!bs.length||!W.num(d.total)){ return }
    var max=0; bs.forEach(function(b){ if(W.num(b.amount)>max)max=W.num(b.amount) });
    var h='<div style="display:flex;flex-direction:column;gap:8px">';
    bs.forEach(function(b){
      var pct=max>0?(W.num(b.amount)/max*100):0;
      var col=[ '#93c5fd','#7dd3fc','#fcd34d','#fb923c','#ef4444' ][bs.indexOf(b)]||'#93c5fd';
      h+='<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">'+
        '<span style="flex:0 0 108px;font-size:13px;color:#6b7280">'+W.esc(b.label)+'</span>'+
        '<span style="flex:1;min-width:120px;background:#f1f3f5;border-radius:6px;height:18px;overflow:hidden"><span style="display:block;height:18px;width:'+pct.toFixed(1)+'%;background:'+col+'"></span></span>'+
        '<span style="flex:0 0 auto;font-variant-numeric:tabular-nums;font-size:13px;min-width:150px;text-align:right">'+W.money(b.amount)+' <span class="hint">'+(b.cnt||0)+' 笔 · '+(b.pct||0)+'%</span></span></div>';
    });
    h+='</div>';
    var extra='';
    if(W.num(d.provision)>0)extra=' · 按账龄粗算的坏账准备 '+W.money(d.provision);
    if(W.num(d.risky)>0)extra+=' · 超 90 天 '+(d.risky_pct||0)+'%';
    document.getElementById('aging').innerHTML=h;
    document.getElementById('agingSum').textContent='合计 '+W.money(d.total)+'（'+(d.count||0)+' 笔）'+extra;
    document.getElementById('agingCard').style.display='';
    ${isAp ? '' : "if(W.num(d.future_amount)>0||d.future_count>0){ var nc=document.getElementById('nodueCard'); document.getElementById('nodueTip').textContent='有 '+(d.future_count||0)+' 张单压根没填到期日'+(W.num(d.future_amount)>0?('，共 '+W.money(d.future_amount)):'')+' —— 它们没进上面任何一档。选一个日期，一键给这些单补上到期日（默认 30 天后）。'; nc.style.display=''; }"}
    var ps=(d.parties||[]).slice(0).sort(function(a,b){
      var wa=(a.worst!=null?a.worst:a.oldest_days)||0, wb=(b.worst!=null?b.worst:b.oldest_days)||0; return wb-wa
    }).slice(0,20);
    if(ps.length){
      var t='<table class="t"><thead><tr><th>'+(${isAp ? "'供应商'" : "'客户'"})+'</th><th class="num">还欠</th><th class="num">几笔</th><th class="num">最久</th><th>账龄分布</th></tr></thead><tbody>';
      ps.forEach(function(p){
        var w=p.worst!=null?p.worst:p.oldest_days;
        t+='<tr><td>'+W.esc(p.party||'（未填）')+'</td><td class="num">'+W.money(p.total)+'</td><td class="num">'+(p.cnt||0)+'</td>'+
          '<td class="num" style="color:'+(W.num(w)>90?'#dc2626':'')+'">'+(w==null?'—':w+' 天')+'</td>'+
          '<td class="hint">'+(p.b||[]).map(function(x,i){ return x>0?(['≤30','31-60','61-90','91-180','180+'][i]+':'+W.money(x)):null }).filter(Boolean).join('、')+'</td></tr>';
      });
      t+='</tbody></table>';
      document.getElementById('risk').innerHTML=t;
      document.getElementById('riskCard').style.display='';
    }
  }).catch(function(e){});
}
function loadList(){
  var host=document.getElementById('list');
  host.innerHTML='<div class="empty">查…</div>';
  W.api(q()).then(function(rows){
    rows=rows||[];
    if(!rows.length){
      host.innerHTML='<div class="empty">'+(OFF>0?'这一页没有更多了。':'没有符合条件的单。')+'</div>';
      document.getElementById('listSum').textContent='';
      document.getElementById('page').textContent='';
      return;
    }
    var t='<div class="scroll"><table class="t"><thead><tr><th>'+(${isAp ? "'供应商'" : "'客户'"})+'</th><th>单号 / 什么钱</th><th class="num">${isAp ? '应付' : '开单'}</th><th class="num">还欠</th><th>到期</th><th class="num">拖了</th></tr></thead><tbody>';
    rows.forEach(function(r){
      var who = ${isAp ? 'r.supplier' : 'r.customer'};
      var amt = ${isAp ? 'r.amount' : 'r.price'};
      var item = ${isAp ? "(r.remark||'')" : "(r.item_name||'')"};
      var dd=r.due_short||'';
      var ddTxt = dd?W.esc(dd):'<span class="hint">没填</span>';
      var dcol = dd&&dd<window.__SRV_TODAY&&W.num(r.unpaid)>0?'#dc2626':'';
      t+='<tr><td>'+W.esc(who||'（未填）')+'</td><td>#'+W.esc(String(r.id))+' '+W.esc(String(item).slice(0,18))+'</td>'+
        '<td class="num">'+W.money(amt)+'</td><td class="num">'+W.money(r.unpaid)+'</td>'+
        '<td style="color:'+dcol+'">'+ddTxt+'</td><td class="num">'+(r.days==null?'—':r.days+' 天')+'</td></tr>';
    });
    t+='</tbody></table></div>';
    host.innerHTML=t;
    document.getElementById('listSum').textContent='第 '+(OFF+1)+'–'+(OFF+rows.length)+' 张';
    document.getElementById('page').textContent = rows.length>=LIM ? '还有更多，点下一页' : '到底了';
    document.getElementById('prev').disabled = OFF<=0;
    document.getElementById('next').disabled = rows.length<LIM;
  }).catch(function(e){
    host.innerHTML='<div class="empty">'+(e&&e.auth?'口令不对或已失效，刷新重输。':'加载失败：'+W.esc(e&&e.message||''))+'</div>';
  });
}
function dlXlsx(){
  var btn=document.getElementById('exp');
  if(btn.disabled)return; btn.disabled=true; var o=btn.textContent; btn.textContent='导出中…';
  fetch('/due-schedule-xlsx?type='+TY,{headers:{'x-access-key':W.key()}}).then(function(r){
    if(r.status===401||r.status===403) throw new Error('这个口令不能导出。');
    return r.json()
  }).then(function(j){
    if(!j||!j.b64) throw new Error('导出没拿到文件');
    var bin=atob(j.b64);var u8=new Uint8Array(bin.length);
    for(var i=0;i<bin.length;i++)u8[i]=bin.charCodeAt(i);
    var blob=new Blob([u8],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
    var a=document.createElement('a');a.href=URL.createObjectURL(blob);
    a.download=j.name||('${zh}到期表.xlsx');document.body.appendChild(a);a.click();
    setTimeout(function(){URL.revokeObjectURL(a.href);a.remove()},1500);
    btn.disabled=false;btn.textContent=o;
  }).catch(function(e){ btn.disabled=false;btn.textContent=o; alert('导出失败：'+(e.message||'')) });
}
${isAp ? '' : `function nodueGo(){
  var d=document.getElementById('nodueDate').value;
  if(!d){ alert('先选一个日期'); return }
  W.post('/ar/fix-no-due',{due:d,dry:true}).then(function(p){
    if(!p.count){ alert('没有需要补到期日的单'); return }
    var locked=(p.locked_months||[]);
    if(locked.length){ alert('这些月份已结账锁定，先解锁再补：'+locked.join('、')); return }
    if(!window.confirm('给 '+p.count+' 张没到期日的单统一填上到期日 '+d+'？'+(p.amount?('\\n（涉及金额 '+W.money(p.amount)+'）'):'')+'')) return;
    W.post('/ar/fix-no-due',{due:d,dry:false}).then(function(r){
      alert('改好了，'+r.changed+' 张。'); load();
    }).catch(function(e){ alert('没改成：'+(e.message||'')) });
  }).catch(function(e){ alert('没查到：'+(e.message||'')) });
}`}
`
  return shell({ title: zh + '管理', active: T, body, script, desc: zh + '一盘棋：账龄、最该催的、逐张明细' })
}

// ---------------------------------------------------------------- 老板屏
function bossPage() {
  const body = `
<div class="card" style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
  <label>看哪个月 <input type="month" id="bm"></label>
  <span class="hint" id="basis"></span>
  <span style="flex:1"></span>
  <a href="/web/precheck" class="hint">这个月能结账吗 →</a>
</div>
`
  const script = `
function PAGE_INIT(){ load() }
function load(){
  var m=document.getElementById('bm').value||W.month();
  var host=document.getElementById('app');
  host.innerHTML='<div class="empty">加载中…</div>';
  W.api('/boss-board?month='+encodeURIComponent(m)).then(function(d){
    var t=d.t||{},v=d.verdict||{},ar=d.ar||{},ap=d.ap||{},cash=d.cash||{},tg=d.target||{};
    var h='';
    h+='<div class="line'+(v.short_count?' warn':'')+'">'+W.esc(v.line||'')+'</div>';
    h+='<div class="grid">';
    // 第 33 轮：这张卡的三个数必须同一个口径。以前副标题拿「这个月开了多少单」
    // 和「付出去多少」去凑「到手多少」（收付实现制），20,200 − 4,400 根本不等 2,400。
    // 现在副标题用 cash_in / cash_out，和主数字 profit 是同一个口径（都来自 plOf 的现金口径）。
    h+=kpi('这个月到手',t.profit,'收 '+W.money0(t.cash_in)+' − 付 '+W.money0(t.cash_out)+W.fxUpDown({up:t.up,delta:t.delta,month:m}),W.num(t.profit)>=0?'ok':'bad');
    // 毛利率也分两种：卡上这个跟「到手」同口径；开单口径的放在小字里说清楚，免得被当成同一个数。
    h+=kpi('现金毛利率',W.num(t.margin_cash).toFixed(2)+'%','按开单额算另为 '+W.num(t.margin).toFixed(2)+'%',W.num(t.margin_cash)>=30?'ok':'warn',true);
    // 近三个月一笔支出都没记时，months_left 会被算成 0 —— 卡片上就成了「能撑 0 个月」，
    // 旁边却写着账上有上千万，自相矛盾。没有花销数据就直说算不出来。
    h+=kpi('账上现金',t.cash, W.num(t.avg_out)>0 ? ('按近三个月花法能撑 '+(t.months_left||0)+' 个月') : '近三个月没记支出，算不出能撑多久',
      W.num(t.avg_out)>0 ? (W.num(t.months_left)>=3?'ok':'bad') : '');
    h+=kpi('没收回来',t.ar,(t.ar_count||0)+' 笔，其中超 90 天 '+W.money0(t.ar_over90),'warn');
    h+=kpi('还没付出去',t.ap,(t.ap_count||0)+' 笔，7 天内到期 '+W.money0(t.ap_due7),'warn');
    h+='</div>';
    // 三个月资金
    var ms=(v.months||[]);
    if(ms.length){
      h+='<div class="card"><h2>本月到往后三个月，钱够不够 <span class="sub">按已开单的到期日粗算（本月含已逾期）</span></h2>';
      // 五列钱在手机上放不下（390px 实测表头被截掉），给一句「左右滑」的提示，
      // 不然老板以为「净」那列就是全部。
      h+='<div class="scroll" style="max-height:none"><table class="t"><thead><tr><th>月份</th><th class="num">要收</th><th class="num">要付</th><th class="num">净</th><th class="num">月底现金</th></tr></thead><tbody>';
      ms.forEach(function(x){
        h+='<tr><td>'+W.esc(x.month)+'</td><td class="num">'+W.money(x.collect)+'</td><td class="num">'+W.money(x.pay)+
          '</td><td class="num" style="color:'+(x.net<0?'#dc2626':'#0f9d58')+'">'+W.money(x.net)+
          '</td><td class="num">'+W.money(x.cash)+'</td></tr>';
      });
      h+='</tbody></table></div>';
      h+='<p class="note">表宽了，手机上左右滑一下能看全五列。</p>';
      if(v.no_due)h+='<p class="note">另有 '+(v.no_due_count||0)+' 笔共 '+W.money(v.no_due)+' 没填到期日，没算进这三个月 —— 补上到期日这一屏才准。</p>';
      h+='</div>';
    }
    // 趋势
    var tr=(d.trend||[]).slice(-12);
    if(tr.length){
      h+='<div class="card"><h2>近 12 个月 <span class="sub">柱子=收入，黄线=到手</span></h2>';
      h+=W.bars(tr.map(function(x){return {label:x.month,bar:x.income,line:x.net}}),{h:200});
      h+='<div class="legend"><span><i style="background:#93b4f7"></i>收入</span><span><i style="background:#f59e0b"></i>到手</span></div>';
      h+='</div>';
    }
    // 应收 / 应付
    // 第 63 轮：minmax(320px,…) 在 320px 窄屏上比容器还宽（容器只有 300），
    // 两张「欠最多的客户/供应商」卡片把整页顶宽 10px。min() 里套 100% 就自动让到容器宽。
    h+='<div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(min(320px,100%),1fr))">';
    h+=topTable('欠最多的客户', ar.top, 'party', 'unpaid', 'days', '天', ar.total, ar.over90, ar.count, '应收', '/web/ar');
    h+=topTable('欠最多的供应商', ap.top, 'party', 'unpaid', 'due', '到期', ap.total, 0, ap.count, '应付', '/web/ap');
    h+='</div>';
    if((d.alerts||[]).length){
      h+='<div class="card"><h2>要留意的</h2><ul style="margin:0;padding-left:20px">'+
        d.alerts.map(function(a){return '<li>'+W.esc(typeof a==='string'?a:(a.text||a.label||JSON.stringify(a)))+'</li>'}).join('')+'</ul></div>';
    }
    if((d.lines||[]).length){
      h+='<div class="card"><h2>这一段的大白话 <span class="sub">可以直接发给家里人看</span></h2>'+
        d.lines.map(function(x){return '<p style="margin:0 0 8px">'+W.esc(x)+'</p>'}).join('')+'</div>';
    }
    host.innerHTML=h;
    var basis=document.getElementById('basis');
    if(basis)basis.textContent=(d.basis==='cash'?'按收付实现制（收到钱才算赚）':'按权责发生制');
  }).catch(function(e){
    host.innerHTML='<div class="card"><div class="empty">'+(e.auth?'口令不对或已失效，刷新重输':'加载失败：'+W.esc(e.message))+'</div></div>';
  });
}
// raw=true 表示 v 已经是拼好的文本（比如「90.05%」），不要再过一遍金额格式化
// —— W.money 会剥掉百分号，毛利率就变成光秃秃的 90.05。
function kpi(k,v,n,cls,raw){
  var show = raw ? String(v==null?'':v) : W.money(v)
  return '<div class="kpi"><div class="k">'+W.esc(k)+'</div><div class="v '+(cls||'')+'">'+show+
    '</div><div class="n">'+W.esc(n||'')+'</div></div>';
}
function topTable(title,rows,kn,vn,dn,dunit,total,over90,count,where,href){
  // 第 59 轮：以前表头写「合计 ¥555,334,966.34」，下面却只列 3 家 —— 老板会以为「这 3 家
  // 欠了 5.5 亿」。合计是整本账的，不是这 3 家的。现在表头把「几笔没结清」写出来，
  // 下面再补一句「只列欠得最多的 N 家」。
  var cnt=Number(count||0)||0;
  var h='<div class="card"><h2>'+W.esc(title)+' <span class="sub">合计 '+W.money(total)+(cnt?'（'+cnt.toLocaleString('zh-CN')+' 笔没结清）':'')+'</span></h2>';
  // 第 67 轮：这里只有 3 家，老板想往下看没有出口 —— 给一条「看全部」进专页。
  if(href)h+='<div class="rowbtns" style="margin:-2px 0 10px"><a href="'+href+'" style="font-size:13px">看全部、按账龄分档 →</a></div>';
  if(over90)h+='<div class="line warn" style="margin-bottom:10px">其中超 90 天 '+W.money(over90)+' —— 这部分最该催。</div>';
  if(!rows||!rows.length)return h+'<div class="empty">没有欠款</div></div>';
  if(cnt>rows.length)h+='<div class="note" style="margin:-4px 0 8px">下面只列欠得最多的 '+rows.length+' 家；全部未结清单在「电脑看账台」的「'+(where||'应收')+'」里。</div>';
  h+='<table class="t"><thead><tr><th>单位</th><th class="num">欠</th><th class="num">'+W.esc(dunit)+'</th></tr></thead><tbody>';
  rows.forEach(function(r){
    var d=r[dn];
    var txt=dn==='due'?(d?W.esc(String(d).slice(0,10)):'没填'):(d==null?'—':d);
    var col=(dn==='days'&&d>90)||(dn==='due'&&d&&String(d).slice(0,10)<new Date().toISOString().slice(0,10))?'#dc2626':'';
    h+='<tr><td>'+W.esc(r[kn]||'（未填）')+'</td><td class="num">'+W.money(r[vn])+
      '</td><td class="num" style="color:'+col+'">'+txt+'</td></tr>';
  });
  return h+'</tbody></table></div>';
}
document.addEventListener('DOMContentLoaded',function(){
  var el=document.getElementById('bm');
  W.monthPick(el,W.month(),function(){load()});
  // 第 52 轮：这里原来还有一句 if(W.key())load()。PAGE_INIT 已经被 W.gate 调过一次
  // （第 45 轮修好了「记住口令时 gate 不调 onok」），刷新页面时两个入口都跑 ——
  // /web/tax 会把「上缴记录」那张表 append 两次，看起来像重复记账。
  if(!W.key())document.getElementById('app').innerHTML='';
});
`
  return shell({ title: '老板屏', active: 'boss', body, script, desc: '这个月赚没赚、账上还有多少钱、谁欠我钱' })
}

// ---------------------------------------------------------------- 月度体检
function auditPage() {
  const body = `
<div class="card" id="audCtl" style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
  <label>体检哪个月 <input type="month" id="bm"></label>
  <button type="button" id="prev">← 上个月</button>
  <button type="button" id="next">下个月 →</button>
  <button type="button" id="prn">打印这一页</button>
  <span class="hint" id="sum"></span>
</div>
`
  const script = `
// 第 65 轮：这一页会把全公司的开单额摊开（「53 家上个月还在做（合计 ¥237 万）」），
// 导航里本来就对员工藏了它，但地址栏直达还能看全 —— 而且「打印这一页」点下去才弹 403。
// 现在按身份挡在渲染之前：身份还没到就先别画（宁可晚 0.4 秒，也不能先闪一下营收）。
var DREW=0;
function PAGE_INIT(){
  if(W.role){ DREW=1; if(W.role==='staff') return blockStaff(); return load() }
  W.onRole(function(r){ DREW=1; if(r==='staff') blockStaff(); else load() });
  // /me 万一没回来（网络抖），别让人对着空白页 —— 兜底照常取数
  setTimeout(function(){ if(!DREW){ DREW=1; load() } }, 3000);
}
function blockStaff(){
  var c=document.getElementById('audCtl'); if(c) c.style.display='none';
  var host=document.getElementById('app');
  if(host) host.innerHTML='<div class="card"><div class="empty">这一页只有老板能看 —— 这里会把全公司的开单额、'+
    '利润异常摊在一起。<br>你能看的是「<a href="/web/matrix">客户×月</a>」和「<a href="/web/acks">客户确认</a>」；'+
    '记单、收款、报支出用「<a href="/desk">看账台</a>」或手机小程序。</div></div>';
}
var cur='';
// 第 52 轮：体检页以前把查出来的每一条都铺出来。2 万单的库上有 251 家客户被点名，
// 手机上就是 5 万像素长的一页 —— 老板不会翻到第 80 行。现在每档先给 20 条，
// 底部「还有 N 条，点这里全展开」，数据早就在内存里，展开不重新请求。
var LAST=[]; var OPEN={};
var PER_TONE=10;
function render(){
  var host=document.getElementById('app');
  var c=COUNTS||{};
  var h='';
  if(!LAST.length){
    h='<div class="card"><div class="empty">这个月没查出异常。要么真的稳，要么这月还没录单。</div></div>';
    host.innerHTML=h; return;
  }
  ['bad','warn','ok'].forEach(function(tone){
    var list=LAST.filter(function(x){return x.tone===tone});
    if(!list.length)return;
    var title=tone==='bad'?'要立刻看':(tone==='warn'?'留意':'正常');
    var cap=OPEN[tone]?list.length:Math.min(list.length,PER_TONE);
    h+='<div class="card"><h2>'+title+' <span class="sub">'+list.length+' 条</span></h2>';
    h+='<table class="t"><thead><tr><th style="width:34%">单位</th><th>怎么回事</th><th class="num" style="width:90px">本月</th><th class="num" style="width:90px">上月</th></tr></thead><tbody>';
    list.slice(0,cap).forEach(function(x){
      // 月初那条汇总是「全部单位合起来」的提示，没有单位名 —— 印「（未填）」像是在说漏填了
      var who = x.party ? x.party : (x.kind === 'early' ? '（全部）' : '（未填）');
      h+='<tr><td>'+W.esc(who)+'</td><td>'+W.esc(x.text||'')+'</td>'+
        '<td class="num">'+(x.cur==null?'—':W.money0(x.cur))+'</td>'+
        '<td class="num">'+(x.prev==null?'—':W.money0(x.prev))+'</td></tr>';
    });
    h+='</tbody></table>';
    if(list.length>cap){
      h+='<div style="padding:10px 0"><button type="button" class="btn sm" data-more="'+tone+'">还有 '+(list.length-cap)+' 条，点这里全展开</button></div>';
    }
    h+='</div>';
  });
  host.innerHTML=h;
  var btns=host.querySelectorAll('[data-more]');
  for(var i=0;i<btns.length;i++){
    btns[i].onclick=function(){ OPEN[this.getAttribute('data-more')]=1; render() };
  }
}
var COUNTS={};
function load(){
  var m=document.getElementById('bm').value||W.month();
  cur=m; OPEN={};
  var host=document.getElementById('app');
  host.innerHTML='<div class="empty">正在比前几个月…</div>';
  W.api('/month-audit?month='+encodeURIComponent(m)).then(function(d){
    var c=d.counts||{}; COUNTS=c;
    document.getElementById('sum').textContent=d.summary||'';
    var h='<div class="grid" style="margin-bottom:14px">';
    h+=box('要立刻看',c.bad,'bad');
    h+=box('留意',c.warn,'warn');
    h+=box('比对了多少家',d.checked||0,'dim');
    h+='</div>';
    LAST=(d.items||[]);
    render();
  }).catch(function(e){
    host.innerHTML='<div class="card"><div class="empty">'+(e.auth?'口令不对或已失效，刷新重输':'加载失败：'+W.esc(e.message))+'</div></div>';
  });
}
function box(k,v,cls){
  return '<div class="kpi"><div class="k">'+W.esc(k)+'</div><div class="v '+(cls==='dim'?'':' '+cls)+'">'+v+'</div></div>';
}
document.addEventListener('DOMContentLoaded',function(){
  var el=document.getElementById('bm');
  W.monthPick(el,W.month(),function(){load()});
  document.getElementById('prev').onclick=function(){el.value=W.addMonth(cur||el.value,-1);load()};
  document.getElementById('next').onclick=function(){el.value=W.addMonth(cur||el.value,1);load()};
  // 第 53 轮：一页 61 条时想打出来没入口。打印走签名的 A4 页（7 天有效），
  // 不重新算一遍数据，跟屏幕上看到的完全一致。
  document.getElementById('prn').onclick=function(){
    var b=this, m=el.value||W.month();
    b.disabled=true; b.textContent='正在生成…';
    W.api('/audit-print-link?month='+encodeURIComponent(m)).then(function(d){
      b.disabled=false; b.textContent='打印这一页';
      if(d&&d.url) window.open(d.url,'_blank');
    }).catch(function(e){
      b.disabled=false; b.textContent='打印这一页';
      alert('生成打印页失败：'+((e&&e.message)||'不知道原因'));
    });
  };
});
`
  return shell({ title: '月度体检', active: 'audit', body, script, desc: '哪家客户这月没做、哪家掉了一半' })
}

// ---------------------------------------------------------------- 结账前体检
function precheckPage() {
  const body = `
<div class="card" style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
  <label>要结的月份 <input type="month" id="bm"></label>
  <span class="hint" id="sum"></span>
</div>
`
  const script = `
function PAGE_INIT(){ load() }
function load(){
  var m=document.getElementById('bm').value||W.month();
  var host=document.getElementById('app');
  host.innerHTML='<div class="empty">逐项检查中…</div>';
  W.api('/close-precheck?month='+encodeURIComponent(m)).then(function(d){
    var h='';
    var ok=!!d.can_close;
    var locked=!!d.locked;
    // 已结账的月份：说「已经结完了」，不再拿红字说「还不能结」（那时候这句话没意义）。
    var head=locked?['✔ '+m+' 已经结账了','#0f9d58','#0f9d58']
      :(ok?['✔ 可以结账','#0f9d58','#0f9d58']:['✘ 还不能结','#dc2626','#dc2626']);
    h+='<div class="card" style="border-left:4px solid '+head[1]+'">'+
      '<div class="verdict"><b style="font-size:17px;color:'+head[2]+'">'+head[0]+'</b>'+
      '<div class="note" style="font-size:14px;color:#1f2329;margin-top:6px">'+
      (locked?'这个月的账已经锁了：记单、改单、收付款都停了，数字定在这儿。要改的话按下面「解锁」走。':W.esc(d.text||''))+'</div></div></div>';
    var items=(d.items||[]);
    var order={bad:0,warn:1,ok:2};
    items=items.slice().sort(function(a,b){return (order[a.tone]||9)-(order[b.tone]||9)});
    h+='<div class="card"><h2>逐项 <span class="sub">'+items.length+' 项</span></h2>';
    h+='<table class="t"><thead><tr><th style="width:26%">检查什么</th><th class="num" style="width:70px">数量</th><th>说明</th><th style="width:32%">怎么处理</th></tr></thead><tbody>';
    items.forEach(function(x){
      var b=x.tone==='ok'?'<span class="badge ok">通过</span>':(x.tone==='bad'?'<span class="badge bad">挡住</span>':'<span class="badge warn">留意</span>');
      h+='<tr><td>'+W.esc(x.label||'')+' '+b+'</td><td class="num">'+(x.count||0)+'</td>'+
        '<td>'+W.esc(x.tip||'')+(x.after?'<div class="note">'+W.esc(x.after)+'</div>':'')+'</td>'+
        '<td class="note" style="color:#374151">'+W.esc(x.fix_how||'')+'</td></tr>';
    });
    h+='</tbody></table></div>';
    var li=d.lock_info||{};
    if(li.blocked){
      h+='<div class="card"><h2>'+(locked?'结了账，现在这些动不了':'结账之后会怎样')+'</h2>'+
        '<p style="margin:0 0 6px"><b>会锁住：</b>'+W.esc(li.blocked)+'</p>'+
        '<p style="margin:0 0 6px"><b>还能做：</b>'+W.esc(li.allowed||'')+'</p>'+
        (li.unlock?'<p class="note">'+W.esc(li.unlock)+'</p>':'')+'</div>';
    }
    h+='<div class="rowbtns"><a href="/pc"><button type="button">'+(locked?'去解锁 / 重结':'去电脑填表结账')+'</button></a></div>';
    host.innerHTML=h;
    document.getElementById('sum').textContent=m+'：'+(locked?'已结账':(ok?'可以结账':'还有 '+(d.blockers||[]).length+' 项挡住'));
  }).catch(function(e){
    host.innerHTML='<div class="card"><div class="empty">'+(e.auth?'口令不对或已失效，刷新重输':'加载失败：'+W.esc(e.message))+'</div></div>';
  });
}
document.addEventListener('DOMContentLoaded',function(){
  W.monthPick(document.getElementById('bm'),W.month(),function(){load()});
});
`
  return shell({ title: '结账前体检', active: 'precheck', body, script, desc: '这个月能不能结账，还差什么' })
}

// ---------------------------------------------------------------- 客户确认
function acksPage() {
  const body = `
<div class="card" style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
  <label>最近 <select id="bd"><option value="30">30 天</option><option value="60">60 天</option><option value="90">90 天</option><option value="365">一年</option></select></label>
  <span class="hint" id="sum"></span>
</div>
`
  const script = `
function PAGE_INIT(){ load() }
function load(){
  var d0=document.getElementById('bd').value||'30';
  var host=document.getElementById('app');
  host.innerHTML='<div class="empty">加载中…</div>';
  W.api('/statement-acks?days='+d0).then(function(d){
    document.getElementById('sum').textContent=d.text||'';
    var h='<div class="grid" style="margin-bottom:14px">';
    h+=box('说对得上',d.ok_count||0,'ok');
    h+=box('说对不上',d.doubt_count||0,'bad');
    h+=box('这个月还没回音',d.pending||0,'warn');
    h+='</div>';
    if(d.advice)h+='<div class="line">'+W.esc(d.advice)+'</div>';
    var rows=d.rows||[];
    if(!rows.length){
      h+='<div class="card"><div class="empty">最近 '+d0+' 天没有对方确认过的对账单。<br>发对账单时带上「让对方确认」的链接，对方点一下你这边就能看到。</div></div>';
    }else{
      h+='<div class="card"><h2>谁确认了 <span class="sub">最近 '+d0+' 天</span></h2><div class="scroll"><table class="t">'+
        '<thead><tr><th>单位</th><th>确认</th><th>期间</th><th>对方留言</th><th class="num">多少天前</th></tr></thead><tbody>';
      rows.forEach(function(r){
        var b=r.ack==='ok'?'<span class="badge ok">对得上</span>':'<span class="badge bad">对不上</span>';
        h+='<tr><td>'+W.esc(r.party||'')+'</td><td>'+b+'</td><td class="note">'+
          W.esc((r.month||'')+(r.type==='ap'?' 应付':''))+'</td><td>'+(r.note?W.esc(r.note):'<span class="note">—</span>')+
          '</td><td class="num">'+(r.days==null?'—':r.days)+'</td></tr>';
      });
      h+='</tbody></table></div></div>';
    }
    host.innerHTML=h;
  }).catch(function(e){
    host.innerHTML='<div class="card"><div class="empty">'+(e.auth?'口令不对或已失效，刷新重输':'加载失败：'+W.esc(e.message))+'</div></div>';
  });
}
function box(k,v,cls){
  return '<div class="kpi"><div class="k">'+W.esc(k)+'</div><div class="v '+cls+'">'+v+'</div></div>';
}
document.addEventListener('DOMContentLoaded',function(){
  document.getElementById('bd').onchange=load;
});
`
  return shell({ title: '客户确认', active: 'acks', body, script, desc: '哪家签了、哪家有异议、哪家没回音' })
}

// ---------------------------------------------------------------- 日期修正
// 第 48 轮：日期填到未来的单（手抖打成 2091、Excel 年份列错位）不属于任何一年 ——
// 月报、年度结转、月度结账全都看不到它，可客户卡上照样算欠款。用户的实际感受是
//「客户卡说他欠 12,800，我翻遍 2026 年一张单也找不到」，而以前连改的地方都没有
//（/orders/:id 的 PATCH 白名单里没有 created_at）。这一页把这类单列出来，一条条改回去。
function datesPage() {
  const body = `
<div class="line" id="tip"></div>
`
  const script = `
function PAGE_INIT(){ load() }
function load(){
  var host=document.getElementById('app');
  host.innerHTML='<div class="empty">加载中…</div>';
  W.api('/bad-dates').then(function(d){
    document.getElementById('tip').textContent=d.text||'';
    var rows=d.rows||[];
    window.__ROWS=rows;
    if(!rows.length){
      host.innerHTML='<div class="card"><div class="empty">✅ 没有日期填到未来的单据，这块是干净的。'+
        '<div class="hint" style="margin-top:8px">这里管的是「开单日期写成了明年、2091 年」这类错单 —— '+
        '它们不属于任何一个月，月报和年度结算都碰不到，但客户卡上一直挂着欠款。查到了在下面改一下日期就行。</div></div></div>';
      return;
    }
    var h='<div class="card"><table><thead><tr><th>类型</th><th>单号</th><th>对象</th><th class="n">金额</th><th>现在的日期</th><th>改成</th><th></th></tr></thead><tbody>';
    rows.forEach(function(r,i){
      h+='<tr><td>'+(r.type==='ar'?'应收':'应付')+'</td><td>#'+r.id+'</td><td>'+W.esc(r.who)+'</td>'
        +'<td class="n">'+W.money(r.amt)+'</td><td>'+W.esc(r.d)+'</td>'
        +'<td><input type="date" id="dt'+i+'" value="'+W.esc(r.d)+'"></td>'
        +'<td><button class="btn" data-i="'+i+'" onclick="fixDate(this)">改</button></td></tr>';
    });
    h+='</tbody></table></div>';
    host.innerHTML=h;
  }).catch(function(e){
    host.innerHTML='<div class="card"><div class="empty">'+(e&&e.auth?'口令不对或已失效，刷新页面重输一次。':W.esc(e&&e.message||'加载失败'))+'</div></div>';
  });
}
function fixDate(btn){
  var i=Number(btn.getAttribute('data-i')||0);
  var r=(window.__ROWS||[])[i];
  if(!r) return;
  var box=document.getElementById('dt'+i);
  var v=box?box.value:'';
  if(!v){ alert('先选一个日期'); return; }
  if(v===r.d){ alert('跟现在一样，没改'); return; }
  btn.disabled=true; btn.textContent='改…';
  W.patch((r.type==='ar'?'/orders/':'/payables/')+r.id,{created_at:v}).then(function(){
    btn.textContent='改好了';
    var tr=btn.closest&&btn.closest('tr');
    if(tr){ tr.style.background='#dcfce7'; }
    setTimeout(load,700);
  }).catch(function(e){
    btn.disabled=false; btn.textContent='改';
    alert('没改成：'+(e&&e.auth?'口令失效了，刷新重输。':(e&&e.message||'')));
  });
}
`
  return shell({ title: '日期修正', active: 'dates', body, script, desc: '日期填到未来的单据，一条条改回真实那天' })
}

// ---------------------------------------------------------------- 税费台账
// 第 36 轮：这家厂的口径是「应收应付按实际入账，税另外走一条线」——
// 收税点（tax_ar）、付税点（tax_ap）早就在单据里了，缺的是「上缴」这一环。
// 以前上缴只能记成「支出·税金」：利润被扣、现金桥挂残差、税金台账不知道交过。
// 这一页把三件事放在同一屏：该交多少（票面）/ 交了多少 / 还差多少，并且能直接记上缴。
function taxPage() {
  const body = `
<div class="card" style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
  <label>看哪个月 <input type="month" id="bm"></label>
  <button type="button" class="primary" id="trgo">记一笔上缴</button>
  <span class="hint" id="sum"></span>
</div>
<div class="card" style="display:none" id="trform">
  <h2>记一笔上缴税金 <span class="sub">扣账户余额、算进本月付款，本月赚的也少这么多</span></h2>
  <div class="grid">
    <label>交了多少 <input type="number" id="trAmt" step="0.01" placeholder="0.00"></label>
    <label>什么税 <select id="trKind">
      <option value="vat">增值税</option><option value="cit">所得税</option>
      <option value="stamp">印花税</option><option value="surtax">附加税</option>
      <option value="personal">个税</option><option value="other">其他税</option>
    </select></label>
    <label>哪天交的 <input type="date" id="trDate"></label>
    <label>说明 <input type="text" id="trNote" maxlength="60" placeholder="比如 11 月增值税"></label>
  </div>
  <div class="rowbtns" style="margin-top:10px">
    <button type="button" class="primary" id="trSave">记上</button>
    <button type="button" id="trCancel">算了</button>
  </div>
  <div id="trMsg" class="note"></div>
</div>
`
  const script = `
function PAGE_INIT(){ load() }
function money(n){ return W.money(n) }
function load(){
  var m=document.getElementById('bm').value||W.month();
  var host=document.getElementById('app');
  host.innerHTML='<div class="empty">算税金…</div>';
  W.api('/tax-summary?month='+encodeURIComponent(m)).then(function(d){
    var tIn=W.num(d.tax_in), tOut=W.num(d.tax_out), hold=W.num(d.hold);
    var net=W.num(d.net), remit=W.num(d.remit), due=W.num(d.due);
    var h='';
    h+='<div class="line '+(hold>0.005?'warn':'')+'">'+W.esc(d.text||'')+'</div>';
    // 第 37 轮：老板原话「不用管申报，全部按实际收付入账」。
    // 所以最上面三个数讲的是钱：收到多少税、付出去多少税、手上还压着多少。
    h+='<div class="grid">'+
      kpi('另外收到的税',W.money(tIn),'客户随货款另给的，不算欠款','ok')+
      kpi('另外付出去的税',W.money(tOut),'付给供应商的税点，算进本月付款、不算采购成本','ok')+
      kpi('手上还压着',W.money(hold),hold>0.005?'收进来还没交上去的':(hold<-0.005?'自己垫的 '+W.money(-hold):'收支相抵，没压钱'),hold>0.005?'warn':'ok')+
      '</div>';
    h+='<div class="grid">'+
      kpi('已经上缴',W.money(remit),(d.remit_count||0)+' 笔','ok')+
      (W.num(d.tax_embedded)>0?kpi('其中含税单里的税',W.money(d.tax_embedded),(d.tax_embedded_count||0)+' 张含税单，随货款一起收的，不在「另外收」这条线上',''):'')+
      '</div>';
    h+='<div class="card"><h2>这几个数的来历 <span class="sub">有票没票都算，一分不漏；申报口径那三个数只当备查</span></h2>';
    h+='<table class="t"><thead><tr><th>项目</th><th class="num">金额</th><th>说明</th></tr></thead><tbody>';
    h+='<tr><td>另外收到的税（全部）</td><td class="num">'+W.money(tIn)+'</td><td class="note">收税点时记的，冲的是税金线，不冲客户欠款；有票没票都算</td></tr>';
    h+='<tr><td>另外付出去的税（全部）</td><td class="num">'+W.money(tOut)+'</td><td class="note">付给供应商的税点，不算采购成本</td></tr>';
    h+='<tr><td>已经上缴</td><td class="num">'+W.money(remit)+'</td><td class="note">交给税务局的钱：账户余额减、本月付款加、本月赚的也少这么多（钱真出去了）</td></tr>';
    h+='<tr><td><b>手上还压着</b></td><td class="num"><b>'+W.money(hold)+'</b></td><td class="note">= 收到的 − 付出去的 − 交上去的。正数：收进来还没交上去；负数：交的比收的多，自己垫了</td></tr>';
    h+='<tr><td class="note" colspan="3" style="padding-top:8px">下面三行是申报口径，按「有票才算」统计的，只给会计备查，不影响上面的钱数：</td></tr>';
    h+='<tr><td>销项税（有票）</td><td class="num">'+W.money(d.sales_tax)+'</td><td class="note">票面</td></tr>';
    h+='<tr><td>进项税（有票）</td><td class="num">'+W.money(d.buy_tax)+'</td><td class="note">票面</td></tr>';
    if(W.num(d.tax_no_buy)>0)h+='<tr><td>没标票的进项</td><td class="num">'+W.money(d.tax_no_buy)+'</td><td class="note">只是账上少个标记，不影响钱</td></tr>';
    if(W.num(d.tax_no_sales)>0)h+='<tr><td>没标票的销项</td><td class="num">'+W.money(d.tax_no_sales)+'</td><td class="note">同上，不影响钱</td></tr>';
    if(W.num(d.tax_embedded)>0)h+='<tr><td>含税单里含的税</td><td class="num">'+W.money(d.tax_embedded)+'</td><td class="note">'+(d.tax_embedded_count||0)+' 张含税单，税含在货款里一起收，没走「另外收」这条线</td></tr>';
    h+='</tbody></table></div>';
    host.innerHTML=h;
    document.getElementById('sum').textContent=m+'：另收 '+W.money(tIn)+' · 另付 '+W.money(tOut)+' · 上缴 '+W.money(remit)+' · 压着 '+W.money(hold);
    loadList(m);
  }).catch(function(e){
    host.innerHTML='<div class="card"><div class="empty">'+(e.auth?'口令不对或已失效，刷新重输':'加载失败：'+W.esc(e.message))+'</div></div>';
  });
}
function kpi(k,v,n,cls){
  return '<div class="kpi"><div class="k">'+W.esc(k)+'</div><div class="v '+(cls||'')+'">'+v+'</div><div class="n">'+W.esc(n||'')+'</div></div>';
}
function loadList(m){
  W.api('/tax-remit?month='+encodeURIComponent(m)).then(function(d){
    var host=document.getElementById('app');
    var div=document.createElement('div');
    var subTxt=(d.count||0)+' 笔，共 '+W.money(d.amount);
    if((d.old_count||0)>0)subTxt+='；其中 '+(d.old_count||0)+' 笔是按老办法记的「支出·税金」，共 '+W.money(W.num(d.amount)-W.num(d.remit_new))+'，不在上面「已经上缴」里';
    var h='<div class="card"><h2>上缴记录 <span class="sub">'+subTxt+'</span></h2>';
    if(d.tip)h+='<div class="line warn" style="margin-bottom:10px">'+W.esc(d.tip)+'</div>';
    var rows=d.rows||[];
    if(!rows.length){h+='<div class="empty">这个月还没记过上缴</div></div>';div.innerHTML=h;host.appendChild(div);return}
    h+='<table class="t"><thead><tr><th>日期</th><th class="num">金额</th><th>账户</th><th>说明</th><th>怎么记的</th></tr></thead><tbody>';
    rows.forEach(function(r){
      h+='<tr><td>'+W.esc(r.date)+'</td><td class="num">'+W.money(r.amount)+'</td><td>'+W.esc(r.account||'')+
        '</td><td>'+W.esc(r.remark||'')+'</td><td>'+(r.old?'<span class="badge warn">老办法·支出</span>':'<span class="badge ok">上缴税金</span>');
      if(!r.old)h+=' <button type="button" class="mini" data-del="'+W.num(r.id)+'">撤</button>';
      h+='</td></tr>';
    });
    h+='</tbody></table></div>';
    div.innerHTML=h;
    host.appendChild(div);
    var bs=div.querySelectorAll('[data-del]');
    for(var i=0;i<bs.length;i++){
      bs[i].onclick=function(){
        var id=this.getAttribute('data-del');
        if(!window.confirm('撤回这笔上缴？撤了以后这个月又会显示「还该交」。'))return;
        var btn=this;btn.disabled=true;
        W.req('/ledger/'+id,{method:'DELETE',headers:{'x-access-key':W.key(),'x-book':W.book()}}).then(function(r){
          if(!r.ok)return r.text().then(function(t){throw new Error(t.slice(0,120))});
          load();
        }).catch(function(e){btn.disabled=false;window.alert('没撤掉：'+(e.message||''))});
      };
    }
  }).catch(function(){});
}
document.addEventListener('DOMContentLoaded',function(){
  var bm=document.getElementById('bm');
  W.monthPick(bm,W.month(),function(){load()});
  var f=document.getElementById('trform');
  document.getElementById('trgo').onclick=function(){
    f.style.display='block';
    document.getElementById('trDate').value=new Date().toISOString().slice(0,10);
    document.getElementById('trAmt').focus();
  };
  document.getElementById('trCancel').onclick=function(){f.style.display='none';document.getElementById('trMsg').textContent=''};
  document.getElementById('trSave').onclick=function(){
    var a=document.getElementById('trAmt').value;
    var msg=document.getElementById('trMsg');
    if(!a||!(Number(a)>0)){msg.textContent='金额要填大于 0 的数';return}
    var btn=this; btn.disabled=true;
    W.post('/tax-remit',{
      amount:Number(a),
      kind:document.getElementById('trKind').value,
      date:document.getElementById('trDate').value,
      remark:document.getElementById('trNote').value,
      client_id:'tr-'+Date.now()+'-'+Math.random().toString(36).slice(2,8)
    }).then(function(d){
      btn.disabled=false;
      msg.innerHTML='<b style="color:#0f9d58">'+W.esc(d.line||'记上了')+'</b>';
      document.getElementById('trAmt').value='';document.getElementById('trNote').value='';
      load();
    }).catch(function(e){btn.disabled=false;msg.innerHTML='<b style="color:#dc2626">'+W.esc(e.message||'没记上')+'</b>'});
  };
});
`
  return shell({ title: '税费台账', active: 'tax', body, script, desc: '该交多少税、交了多少、还差多少；税是另外一条线，不算应收应付' })
}

// ---------------------------------------------------------------- 客户×月矩阵
function matrixPage() {
  const body = `
<div class="card" style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
  <label>年份 <input type="number" id="by" min="2000" max="2100" style="width:100px"></label>
  <label>看 <select id="bt"><option value="ar">客户（应收）</option><option value="ap">供应商（应付）</option></select></label>
  <span class="hint" id="sum"></span>
</div>
`
  const script = `
function PAGE_INIT(){ load() }
// 第 46 轮：251 家 × 12 格 = 3012 个单元格，手机上一口气铺完要两秒多。
// 先画前 60 家（按金额排，最该看的都在前面），剩下的点一下再铺。
var MX_ROWS=60, MX_ROWS2=[], MX_MONTHS=[], MX_MAX=1, MX_TOT=[], MX_GRAND=0, MX_LEFT=0;
function load(){
  var y=document.getElementById('by').value||String(W.month()).slice(0,4);
  var t=document.getElementById('bt').value||'ar';
  var host=document.getElementById('app');
  host.innerHTML='<div class="empty">加载中…</div>';
  W.api('/party-month-matrix?year='+encodeURIComponent(y)+'&type='+t).then(function(d){
    document.getElementById('sum').textContent=d.summary||'';
    var rows=d.rows||[];
    if(!rows.length){host.innerHTML='<div class="card"><div class="empty">这一年还没有单据。</div></div>';return}
    MX_ROWS2=rows; MX_MONTHS=d.months||[];
    var max=0;
    rows.forEach(function(r){(r.cells||[]).forEach(function(c){if(c.amt>max)max=c.amt})});
    MX_MAX=max||1;
    MX_TOT=(d.totals&&d.totals.months)||[];
    MX_GRAND=(d.totals&&d.totals.grand)||0;
    MX_LEFT=d.more||0;
    drawHeat(MX_ROWS);
  }).catch(function(e){
    host.innerHTML='<div class="card"><div class="empty">'+(e.auth?'口令不对或已失效，刷新重输':'加载失败：'+W.esc(e.message))+'</div></div>';
  });
}
function drawHeat(n){
  var rows=MX_ROWS2.slice(0, n), months=MX_MONTHS, max=MX_MAX;
  var host=document.getElementById('app');
  var h='<div class="card"><h2>哪个月给谁做了多少 <span class="sub">颜色越深做得越多，空白的格子是这月没做</span></h2>';
  h+='<div class="scroll"><table class="t heat" style="font-size:13px"><thead><tr><th style="position:sticky;left:0;background:#f8fafc;z-index:2">单位</th>';
  months.forEach(function(m){h+='<th class="num" style="text-align:right;padding:5px 7px">'+m.slice(5)+'月</th>'});
  h+='<th class="num">合计</th><th class="num">空</th></tr></thead><tbody>';
  rows.forEach(function(r){
    h+='<tr><td style="position:sticky;left:0;background:#fff;z-index:1;white-space:nowrap">'+W.esc(r.party||'')+'</td>';
    (r.cells||[]).forEach(function(c,ci){
      var a=c.amt>0?Math.min(0.92,0.10+0.82*Math.sqrt(c.amt/max)):0;
      var bg=c.amt>0?'rgba(37,99,235,'+a.toFixed(3)+')':'transparent';
      var col=a>0.55?'#fff':(c.amt>0?'#1f2329':'#c3c8cf');
      h+='<td class="h'+(c.amt>0?'':' z')+'" style="background:'+bg+';color:'+col+'" title="'+W.esc(r.party+' '+(months[ci]||'')+' '+W.money(c.amt)+'（'+c.cnt+' 单）')+'">'+
        (c.amt>0?W.wan(c.amt):'·')+'</td>';
    });
    h+='<td class="num"><b>'+W.money0(r.total)+'</b></td><td class="num note">'+(r.blank||0)+'</td></tr>';
  });
  h+='<tr><td style="position:sticky;left:0;background:#f8fafc"><b>合计</b></td>';
  MX_TOT.forEach(function(x){h+='<td class="h" style="background:#f8fafc"><b>'+(x>0?W.wan(x):'·')+'</b></td>'});
  h+='<td class="num"><b>'+W.money0(MX_GRAND)+'</b></td><td></td></tr>';
  h+='</tbody></table></div>';
  var rest=MX_ROWS2.length-rows.length;
  if(rest>0){
    h+='<p class="note" style="margin-top:8px"><button type="button" id="mxMore">还有 '+rest+' 家没铺出来，点这里全部显示</button>　'+
       '<span>按金额从多到少排，最该看的都在上面。</span></p>';
  } else if(MX_LEFT>0){
    h+='<p class="note">还有 '+MX_LEFT+' 家没显示（这家账套客户太多，只取金额前面的那些）。</p>';
  }
  h+='</div>';
  host.innerHTML=h;
  var btn=document.getElementById('mxMore');
  if(btn) btn.onclick=function(){ drawHeat(MX_ROWS2.length) };
}
document.addEventListener('DOMContentLoaded',function(){
  var y=document.getElementById('by');
  if(y&&!y.value) y.value=String(W.month()).slice(0,4);
  if(y) y.onchange=load;
  var t=document.getElementById('bt');
  if(t) t.onchange=load;
});
`
  return shell({ title: '客户×月', active: 'matrix', body, script, desc: '哪个月给谁做了多少，谁断了' })
}

// ---------------------------------------------------------------- 404
function notFoundPage(path) {
  return shell({
    title: '没这一页',
    active: '',
    body: `<div class="card" style="max-width:620px;margin:8vh auto">
  <h2 style="font-size:19px">这一页不存在</h2>
  <p class="note" style="font-size:14px;color:#374151">地址 <code>${esc(path)}</code> 找不到。可能是链接过期了，或者本来就打错了。</p>
  <div class="rowbtns">
    <a href="/web/boss"><button type="button" class="primary">回老板屏</button></a>
    <a href="/desk"><button type="button">去看账台</button></a>
    <a href="/pc"><button type="button">去电脑填表</button></a>
    <a href="/guide"><button type="button">看使用说明</button></a>
  </div>
</div>`,
    script: `document.getElementById('gate').style.display='none';`
  })
}

// ---------------------------------------------------------------- PWA
const MANIFEST = {
  name: '加工费记账',
  short_name: '加工费',
  start_url: '/web/boss',
  scope: '/',
  display: 'standalone',
  background_color: '#f4f6f8',
  theme_color: '#2563eb',
  lang: 'zh-CN',
  // 第 69 轮：图标路径带上版本号 —— /static/* 是 immutable 长缓存，不带 ?v= 的话
  // 老用户会一直用浏览器里那份旧的 192 图（512 那条路由以前也返回 192 的图），
  // 换了真 512 却看不到变化。带版本号 = 新版本必然是新的 URL。
  icons: [
    { src: '/static/icon-192.png?v=' + WEB_VER, sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: '/static/icon-512.png?v=' + WEB_VER, sizes: '512x512', type: 'image/png', purpose: 'any' }
  ]
}

// 图标用 SVG 生成太麻烦，直接内联一个 1x1 透明 PNG 会让安装提示变丑；
// 这里给一个真的 192/512 PNG（base64，纯色底 + 一个白色方框，够用且不占空间）。
const ICON_192 = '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'
// 第 69 轮：以前 512 那条路由直接复用 ICON_192（复制粘贴残留），
// 装到桌面是个 192 的图却声明 512，Chrome 的可安装性检查会降级。这里给真 512。
const ICON_512 = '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QAAAAAAEAAAAQAAAAAAEAAAAQAAAAAAEAAAAQAAAAAAEAAAACAAAAIAAAAAACAAAAIAAAAAACAAAAIAAAAAACAAAAIAAAAAACAAAAIAAAAAACAAAAIAAAAAACAAAAIAAAAAACAAAAIAAAAAACAAAABAAAAAAAQAAABAAAAAAAQAAABAAAAAAAQAAABAAAAAAAQAAABAAAAAAAQAAABAAAAAAAQAAABAAAAAAAQAAABAAAAAAAQAAABAAAAAgAAAAAAIAAAAgAAAAAAIAAAAgAAAAAAIAAAAgAAAAAAIAAAAgAAAAAAIAAAAgAAAAAAIAAAAgAAAAAAIAAAAgAAAAAAIAAAAgAAAAAAIAAAAEAAAAQAAAAAAEAAAAQAAAAAAEAAAAQAAAAAAEAAAAQAAAAAAEAAAAQAAAAAAEAAAAQAAAAAAEAAAAQAAAAAAEAAAAQAAAAAAEAAAACAAAAIAAAAAACAAAAIAAAAAACAAAAIAAAAAACAAAAIAAAAAACAAAAIAAAAAACAAAAIAAAAAACAAAAIAAAAAACAAAAIAAAAAACAAAABAAAAAAAQAAABAAAAAAAQAAABAAAAAAAQAAABAAAAAAAQAAABAAAAAAAQAAABAAAAAAAQAAABAAAAAAAQAAABAAAAAAAQAAABAAAAAgAAAAAAIAAAAgAAAAAAIAAAAgAAAAAAIAAAAgAAAAAAIAAAAgAAAAAAIAAAAgAAAAAAIAAAAgAAAAAAIAAAAgAAAAAAIAAAAgAAAAQAAAAAAEAAAAQAAAAAAEAAAAQAAAAAAEAAAAQAAAAAAEAAAAQAAAAAAEAAAAQAAAAAAEAAAAQAAAAAAEAAAAQAAAAAAEAAAAQAAAAAAEAAAACAAAAIAAAAAACAAAAIAAAAAACAAAAIAAAAAACAAAAIAAAAAACAAAAIAAAAAACAAAAIAAAAAACAAAAIAAAAAACAAAAIAAAAAACAAAABAAAAAAAQAAABAAAAAAAQAAABAAAAAAAQAAABAAAAAAAQAAABAAAAAAAQAAABAAAAAAAQAAABAAAAAAAQAAABAAAAAAAQAAABAAAAAgAAAAAAIAAAAgAAAAAAIAAAAgAAAAAAIAAAAgAAAAAAIAAAAgAAAAAAIAAAAgAAAAAAIAAAAgAAAAAAIAAAAgAAAAAAIAAAAgAAAAQAAAAAAEAAAAQAAAAAAEAAAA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'

const SW_JS = `// 第 30 轮：离线兜底。策略很保守 —— 只缓存「壳」（CSS/JS/图标/离线页），
// 账目 JSON 一律不缓存（公用电脑退出后按后退不能看到金额，这是硬要求）。
const VER = '${WEB_VER}'
const SHELL = ['/static/w.css?v=' + VER, '/static/w.js?v=' + VER, '/offline', '/manifest.webmanifest?v=' + VER]
const PRE = ['/desk', '/pc']  // 预取页面壳（失败不影响安装）
self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(VER).then(function (c) {
    return c.addAll(SHELL).then(function () {
      // 预取失败（没登录 / 还没设口令）不能挡住安装
      return Promise.all(PRE.map(function (p) { return c.add(p).catch(function () {}) }))
    })
  }).then(function () { return self.skipWaiting() }))
})
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (ks) {
    return Promise.all(ks.filter(function (k) { return k !== VER }).map(function (k) { return caches.delete(k) }))
  }).then(function () { return self.clients.claim() }))
})
self.addEventListener('fetch', function (e) {
  const req = e.request
  if (req.method !== 'GET') return
  const u = new URL(req.url)
  if (u.origin !== location.origin) return
  // 页面骨架（HTML 壳）：先给缓存，同时后台取新的。
  // 这样点开就出画面，不用等 0.7–1 秒的 TTFB；壳里引的 /static/*.js?v= 是带版本号的，
  // 旧壳引旧脚本照样能跑，下一次进来壳就自动更新了。
  // 注意：只缓存「页面」，账目 JSON 绝不缓存（见上面那条硬要求）。
  const isNavPage = req.mode === 'navigate' &&
    (u.pathname === '/' || u.pathname === '/desk' || u.pathname === '/pc' ||
     u.pathname === '/guide' || u.pathname.startsWith('/web/'))
  if (isNavPage) {
    e.respondWith((async function () {
      const c = await caches.open(VER)
      const hit = await c.match(req)
      const net = fetch(req).then(function (res) {
        if (res && res.ok && res.type !== 'opaque') c.put(req, res.clone())
        return res
      })
      if (hit) { e.waitUntil(net.catch(function () {})); return hit }
      try { return await net } catch (err) { return (await caches.match('/offline')) || Response.error() }
    })())
    return
  }
  // 其它 /web/ 下的非导航请求（数据接口）永远走网络
  if (u.pathname.startsWith('/web/')) return
  if (u.pathname.startsWith('/static/') || u.pathname === '/manifest.webmanifest') {
    e.respondWith(caches.match(req).then(function (hit) {
      return hit || fetch(req).then(function (res) {
        const cp = res.clone()
        caches.open(VER).then(function (c) { c.put(req, cp) })
        return res
      })
    }))
  }
})
`

const OFFLINE_HTML = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>没网了</title><style>${W_CSS}</style></head><body>
<div class="gate" style="text-align:center">
  <h1>现在没网</h1>
  <p>这一页要连服务器才能看。等有信号了点下面按钮重试。</p>
  <button class="primary" onclick="location.reload()">重新加载</button>
  <p class="hint" style="margin-top:12px">已经填好的东西没丢，都在服务器上。</p>
</div></body></html>`

// ---------------------------------------------------------------- 未知路径判定
// 浏览器输错地址时，鉴权中间件会先拦住（没带口令 → 401 JSON），根本走不到 notFound。
// 所以这里把「已注册的 GET 路由」编译成正则，让 index.js 的中间件能问一句
// 「这个路径压根没有对应的接口吗」——只有「没有」的才放行给 404 页面。
// 关键安全点：只有**未知**路径才免口令；已知接口一律照旧要口令，浏览器带
// accept:text/html 也不能绕过（地址栏直接敲 /orders 就是这么被挡住的）。
let _known = null
function compileKnown(app) {
  const regs = []
  const list = (app && app.routes) || []
  for (const r of list) {
    // 中间件是 method:'ALL'、path:'*'，跳过；只认真正的 GET 处理器
    if (!r || !r.path || r.method === 'ALL') continue
    if (r.method !== 'GET') continue
    const p = r.path
    if (p === '*' || p === '/*') continue
    const src = '^' + p
      .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
      .replace(/:[A-Za-z0-9_]+/g, '[^/]+')
      .replace(/\*/g, '.*') + '/?$'
    try { regs.push(new RegExp(src)) } catch (e) { /* 编译不了就当没有 */ }
  }
  return regs
}

export function browserPathIsUnknown(path) {
  if (!_known) return false
  for (let i = 0; i < _known.length; i++) if (_known[i].test(path)) return false
  return true
}

// ---------------------------------------------------------------- 注册
// 服务端时区口径（第 44 轮）：老板在东八区，浏览器可能不在 —— 页面默认账期不能信 new Date()。
// index.js 调 registerWeb 时把它的 month()/todayIso() 传进来，保证和服务端同一个「今天」。
let SRV_MONTH = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 7)
let SRV_TODAY = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10)

export function registerWeb(app, ctx) {
  if (ctx && typeof ctx.month === 'function') SRV_MONTH = ctx.month
  if (ctx && typeof ctx.today === 'function') SRV_TODAY = ctx.today
  _known = compileKnown(app)
  const H = {
    'X-Content-Type-Options': 'nosniff',
    'X-Robots-Tag': 'noindex, nofollow',
    'Referrer-Policy': 'same-origin'
  }
  const html = (c, s, st) => c.html(s, st || 200, H)

  app.get('/web/boss', (c) => html(c, bossPage()))
  app.get('/web/ar', (c) => html(c, billPage('ar')))
  app.get('/web/ap', (c) => html(c, billPage('ap')))
  app.get('/web/audit', (c) => html(c, auditPage()))
  app.get('/web/precheck', (c) => html(c, precheckPage()))
  app.get('/web/acks', (c) => html(c, acksPage()))
  app.get('/web/dates', (c) => html(c, datesPage()))
  app.get('/web/matrix', (c) => html(c, matrixPage()))
  function yearPage() {
  const body = `
<div class="card" style="display:flex;gap:10px;align-items:center;flex-wrap:wrap" id="yrBar">
  <label>看哪一年 <input type="number" id="yr" min="2020" max="2099" step="1" style="width:110px"></label>
  <button type="button" class="primary" id="yrGo">刷新</button>
  <span class="hint" id="yrSum"></span>
</div>
`
  const script = `
function PAGE_INIT(){
  var yi=document.getElementById('yr');
  if(yi && !yi.value) yi.value=String(W.month()).slice(0,4);
  var yg=document.getElementById('yrGo');
  if(yg) yg.onclick=function(){ load() };
  load()
}
function money(n){ return W.money(n) }
function kpi(k,v,n,cls){
  return '<div class="kpi"><div class="k">'+W.esc(k)+'</div><div class="v '+(cls||'')+'">'+W.esc(String(v==null?'':v))+'</div><div class="n">'+W.esc(n||'')+'</div></div>'
}
var FLASH={close:'',open:''};
function load(){
  var y=document.getElementById('yr').value||String(new Date().getFullYear());
  var host=document.getElementById('app');
  host.innerHTML='<div class="empty">算这一年…</div>';

  W.batch([
    '/year-summary?year='+encodeURIComponent(y),
    '/year-book?year='+encodeURIComponent(y),
    '/year-close-check?year='+encodeURIComponent(y),
    '/year-open?year='+encodeURIComponent(y),
    '/year-customers?year='+encodeURIComponent(y)
  ]).then(function(a){
    var S=a[0]||{}, B=a[1]||{}, C=a[2]||{}, O=a[3]||{}, U=a[4]||{};
    var t=S.total||{};
    document.getElementById('yrSum').textContent = (S.active_months||0)+' 个月有账';
    var h='';
    // ── 一年的四个大数
    h+='<div class="kpis">';
    h+=kpi('今年到手（收 − 付）', money(t.cash_net), '收 '+money(t.cash_in)+' − 付 '+money(t.cash_out), W.num(t.cash_net)>=0?'ok':'bad');
    h+=kpi('今年开单额', money(t.order_add), '开单口径利润 '+money(t.profit), '');
    var cashEnd = (B.cash && typeof B.cash === 'object') ? B.cash.end : B.cash;
    h+=kpi('年末家底', money(B.net_worth), '现金 '+money(cashEnd)+'（年初 '+money(B.cash&&B.cash.start)+'）+ 应收 '+money(B.ar_end)+' − 应付 '+money(B.ap_end)+(W.num(B.debt_end)?' − 欠款 '+money(B.debt_end):''), '');
    // 第 52 轮：这里原来只写「开单口径 14,722,305.81」，跟下面 12 个月表里 9 月「开单 34,973,509.95」
    // 一比像是对不上（其实是利润不是开单额）。写成「开单口径利润」，老板不用猜。
    h+=kpi('最赚的一个月', (S.best&&S.best.month_label)||'—', (S.best?('开单口径利润 '+money(S.best.profit)):'还没有数据'), '');
    h+='</div>';
    if(B.text) h+='<div class="line">'+W.esc(B.text)+'</div>';

    // ── 12 个月
    h+='<div class="card"><div class="hd"><h2>12 个月</h2><div class="r">点一行看这个月的账</div></div>';
    var rows=S.rows||[];
    if(!rows.length) h+='<div class="empty">这一年还没有账</div>';
    else{
      var cm={}; (C.months||[]).forEach(function(x){ cm[x.m]=x });
      h+='<table><thead><tr><th>月</th><th class="num">开单</th><th class="num">收到</th><th class="num">付出</th><th class="num">到手</th><th>结账</th></tr></thead><tbody>';
      rows.forEach(function(r){
        var st=cm[r.m]||{};
        var badge = st.closed ? '<span class="badge ok">已结</span>' : (st.has_data ? '<span class="badge warn">没结</span>' : '<span class="badge">没账</span>');
        h+='<tr><td><a href="/desk">'+W.esc(r.month_label)+'</a></td>'
          +'<td class="num">'+money(r.order_add)+'</td>'
          +'<td class="num">'+money(r.cash_in)+'</td>'
          +'<td class="num">'+money(r.cash_out)+'</td>'
          +'<td class="num" style="'+(W.num(r.cash_net)<0?'color:#b3261e':'')+'">'+money(r.cash_net)+'</td>'
          +'<td>'+badge+'</td></tr>';
      });
      h+='<tr style="font-weight:600;border-top:2px solid #e5e7eb"><td>合计</td>'
        +'<td class="num">'+money(t.order_add)+'</td><td class="num">'+money(t.cash_in)+'</td>'
        +'<td class="num">'+money(t.cash_out)+'</td><td class="num">'+money(t.cash_net)+'</td><td></td></tr>';
      h+='</tbody></table>';
    }
    h+='</div>';

    // ── 封账
    h+='<div class="card"><div class="hd"><h2>封账（把这一年定住）</h2></div>';
    h+='<div class="line '+(C.can_close?'ok':'warn')+'">'+W.esc(C.text||'')+'</div>';
    var tl=C.todo_list||[];
    if(tl.length) h+='<div class="hint">还没结的月份：'+tl.map(function(x){return W.esc(x)}).join('、')+'</div>';
    h+='<div class="rowbtns">';
    if(C.can_close) h+='<button type="button" class="primary" id="doClose">把这 '+tl.length+' 个月结掉</button>';
    h+='<button type="button" id="yrp">打印年度总账</button></div>';
    if(!C.can_close) h+='<div class="hint">有月份缺东西，先补完再封账。</div>';
    h+='<div id="closeMsg" class="note">'+W.esc(FLASH.close)+'</div></div>';

    // ── 开新年度
    h+='<div class="card"><div class="hd"><h2>下一年开账</h2></div>';
    h+='<div class="line">'+W.esc(O.text||'')+'</div>';
    var dr=O.drift||{};
    if(W.num(dr.net)!==0){
      h+='<div class="hint">账上差额：现金 '+money(dr.cash)+' · 应收 '+money(dr.ar)+' · 应付 '+money(dr.ap)+' · 净 '+money(dr.net)
        +'（这是「上年结转的数」和「今年实际账」的差，差太多说明有跨年的单据没对上）</div>';
    }
    h+='<div class="rowbtns">';
    if(O.can_open) h+='<button type="button" class="primary" id="doOpen">把 '+W.esc(String(Number(y)+1))+' 年的期初结过来</button>';
    if(O.opened) h+='<button type="button" id="yop">打印开账凭证</button>';
    h+='</div>';
    h+='<div id="openMsg" class="note">'+W.esc(FLASH.open)+'</div></div>';

    // ── 客户榜
    // 第 59 轮：以前只铺前 10 家，页面上一个字都没提「一共多少家」，老板以为今年就 10 个客户，
    // 想找第 11 家（比如欠他钱的那家）在页面上根本找不到。现在：先铺 10 家，能点开看接口给的
    // 前 30 家；接口只给 30 家这件事也写在页面上，并指向「客户×月」页（那里全年每家每月都有数）。
    var allC=(U.rows||[]);
    if(allC.length){
      h+='<div class="card"><div class="hd"><h2>今年客户榜</h2><div class="r">前 3 家占 '+W.esc(String(U.top3_share||0))+'%</div></div>';
      h+='<table><thead><tr><th>客户</th><th class="num">开单额</th><th class="num">还没收</th></tr></thead><tbody id="yrCustBody"></tbody></table>';
      h+='<p class="note" id="yrCustMore"></p></div>';
    }
    host.innerHTML=h;
    if(allC.length){
      // 第 50 轮：这里以前写 x.amt||x.total，而 /year-customers 回的字段叫 income —— 客户榜
      // 「开单额」整列显示成「—」；「还没收」用 x.unpaid||x.left，客户一分不欠时 unpaid=0 被当成
      // 空值，又掉到不存在的 x.left，于是欠款 0 的客户显示「—」而不是 0.00。改成只认 null/undefined。
      var pick=function(o){ for(var i=1;i<arguments.length;i++){ var k=arguments[i]; if(o&&o[k]!=null) return o[k] } return null };
      var rowOf=function(x){ return '<tr><td>'+W.esc(x.party||x.name||'')+'</td><td class="num">'+money(pick(x,'income','amt','total'))+'</td><td class="num">'+money(pick(x,'unpaid','left'))+'</td></tr>' };
      var cbody=document.getElementById('yrCustBody'), cmore=document.getElementById('yrCustMore');
      var paintCust=function(n){
        cbody.innerHTML=allC.slice(0,n).map(rowOf).join('');
        var left=allC.length-n, total=Number(U.count||0)||allC.length;
        var t='';
        if(left>0) t+='<button type="button" id="yrCMore">还有 '+left+' 家没列出来，点这里看</button>　';
        if(total>allC.length) t+='这本账今年一共 <b>'+total+'</b> 家，这里只列最赚的前 '+allC.length+' 家；要看全部，去「<a href="#/web/matrix">客户×月</a>」页（全年每家每月都有数）。';
        else if(left<=0) t+='这本账今年一共 '+total+' 家，都列出来了。';
        cmore.innerHTML=t;
        var b=document.getElementById('yrCMore');
        if(b) b.onclick=function(){ paintCust(allC.length) };
      };
      paintCust(Math.min(10, allC.length));
    }

    var bc=document.getElementById('doClose');
    if(bc) bc.onclick=function(){
      if(!confirm('封账会把 '+y+' 年这些月份全锁住，之后要改得先解锁。继续吗？')) return;
      bc.disabled=true; bc.textContent='正在结…';
      W.post('/year-close',{year:y,confirm:true}).then(function(d){
        FLASH.close=(d&&d.text)||'结完了';
        load();
      }).catch(function(e){ bc.disabled=false; bc.textContent='再试一次'; FLASH.close='没结成：'+W.errText(e); load() });
    };
    var yp=document.getElementById('yrp');
    if(yp) yp.onclick=function(){
      yp.disabled=true;
      W.api('/year-print-link?year='+encodeURIComponent(y)).then(function(d){
        yp.disabled=false;
        if(d&&d.url) window.open(d.url,'_blank'); else alert('打不开：'+(d&&d.error)||'先把这个年封了');
      }).catch(function(e){ yp.disabled=false; alert('打不开：'+W.errText(e)) });
    };
    var yop=document.getElementById('yop');
    if(yop) yop.onclick=function(){
      yop.disabled=true;
      W.api('/year-open-print-link?year='+encodeURIComponent(y)).then(function(d){
        yop.disabled=false;
        if(d&&d.url) window.open(d.url,'_blank'); else alert('打不开：'+(d&&d.error)||'还没开账');
      }).catch(function(e){ yop.disabled=false; alert('打不开：'+W.errText(e)) });
    };
    var bo=document.getElementById('doOpen');
    if(bo) bo.onclick=function(){
      if(!confirm('把上一年末的余额、应收、应付结成本年期初？')) return;
      bo.disabled=true; bo.textContent='正在结…';
      W.post('/year-open',{year:y,client_id:'yo-'+y+'-'+Date.now()}).then(function(d){
        FLASH.open=(d&&d.text)||'结过来了';
        load();
      }).catch(function(e){ bo.disabled=false; bo.textContent='再试一次'; FLASH.open='没结成：'+W.errText(e); load() });
    };
  });
}
`
  return shell({ title: '年度结算', active: 'year', body, script, desc: '一年的账、封账、开新年度' })
}

  app.get('/web/tax', (c) => html(c, taxPage()))
  app.get('/web/year', (c) => html(c, yearPage()))
  app.get('/web', (c) => c.redirect('/web/boss'))
  app.get('/offline', (c) => c.html(OFFLINE_HTML, 200, { 'Cache-Control': 'public, max-age=3600' }))

  // 静态资源：内容变了版本号就变，所以可以长缓存
  const immut = { 'Cache-Control': 'public, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' }
  app.get('/static/w.css', (c) => c.body(W_CSS, 200, Object.assign({ 'content-type': 'text/css; charset=utf-8' }, immut)))
  // 第 30 轮 E：看账台脚本外提（见 backend/desk_client.js 顶部说明）
  app.get('/static/desk.js', (c) => c.body(DESK_JS, 200, Object.assign({ 'content-type': 'application/javascript; charset=utf-8' }, immut)))
  app.get('/static/pc.js', (c) => c.body(PC_JS, 200, Object.assign({ 'content-type': 'application/javascript; charset=utf-8' }, immut)))
  app.get('/static/w.js', (c) => c.body(W_JS, 200, Object.assign({ 'content-type': 'application/javascript; charset=utf-8' }, immut)))
  app.get('/static/icon-192.png', (c) => c.body(Buffer.from(ICON_192, 'base64'), 200, Object.assign({ 'content-type': 'image/png' }, immut)))
  app.get('/static/icon-512.png', (c) => c.body(Buffer.from(ICON_512, 'base64'), 200, Object.assign({ 'content-type': 'image/png' }, immut)))

  app.get('/manifest.webmanifest', (c) => c.json(MANIFEST, 200, {
    'content-type': 'application/manifest+json; charset=utf-8',
    'Cache-Control': 'public, max-age=3600'
  }))
  // sw.js 必须能被更新：绝不能长缓存，否则改了 SW 永远不生效
  app.get('/sw.js', (c) => c.body(SW_JS, 200, {
    'content-type': 'application/javascript; charset=utf-8',
    'Cache-Control': 'no-cache',
    'Service-Worker-Allowed': '/'
  }))

  // 404：浏览器导航给页面；接口仍然给**纯文本**「404 Not Found」——
  // 不是懒得改，是 scripts/smoke.mjs 靠「404 是不是 JSON」来区分
  // 「路由根本不存在（纯文本）」和「路由在、单子不存在（JSON）」。这里要是也回 JSON，
  // 那「接口改名了没同步前端」这类真问题就再也测不出来了。
  app.notFound((c) => {
    const path = new URL(c.req.url).pathname
    const accept = String(c.req.header('accept') || '')
    const wantsHtml = accept.includes('text/html')
    if (wantsHtml) return html(c, notFoundPage(path), 404)
    return c.text('404 Not Found', 404)
  })
}

export { W_CSS, W_JS, WEB_VER }
