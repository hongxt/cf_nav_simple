// cf_nav_simple: personal navigation start page on Cloudflare Workers + KV.
// Inline CRUD: when logged in, "+" cards/buttons are always visible on the
// homepage. No separate admin/management mode.
const SEED = {
  settings: {
    title: "个人导航",
    wallpaper: "https://images.unsplash.com/photo-1531366936337-7c912a4589a7?q=80&w=2400&auto=format&fit=crop",
    searchEngine: "https://www.baidu.com/s?wd=",
  },
  categories: [
    { id: "c-social", name: "社交", icon: "💬", links: [
      { id: "l1", name: "微博", url: "https://weibo.com" },
      { id: "l2", name: "豆瓣", url: "https://www.douban.com" },
      { id: "l3", name: "知乎", url: "https://www.zhihu.com" },
      { id: "l4", name: "百度贴吧", url: "https://tieba.baidu.com" },
      { id: "l5", name: "小红书", url: "https://www.xiaohongshu.com" },
    ]},
    { id: "c-video", name: "视频", icon: "🎬", links: [
      { id: "l6", name: "哔哩哔哩", url: "https://www.bilibili.com" },
      { id: "l7", name: "抖音", url: "https://www.douyin.com" },
      { id: "l8", name: "腾讯视频", url: "https://v.qq.com" },
      { id: "l9", name: "爱奇艺", url: "https://www.iqiyi.com" },
      { id: "l10", name: "芒果TV", url: "https://www.mgtv.com" },
    ]},
    { id: "c-news", name: "新闻", icon: "📰", links: [
      { id: "l11", name: "今日头条", url: "https://www.toutiao.com" },
      { id: "l12", name: "澎湃新闻", url: "https://www.thepaper.cn" },
      { id: "l13", name: "腾讯新闻", url: "https://news.qq.com" },
      { id: "l14", name: "网易新闻", url: "https://news.163.com" },
      { id: "l15", name: "新浪新闻", url: "https://news.sina.com.cn" },
    ]},
    { id: "c-ai", name: "AI", icon: "🤖", links: [
      { id: "l16", name: "文心一言", url: "https://yiyan.baidu.com" },
      { id: "l17", name: "通义千问", url: "https://tongyi.aliyun.com" },
      { id: "l18", name: "Kimi", url: "https://www.kimi.com" },
      { id: "l19", name: "豆包", url: "https://www.doubao.com" },
      { id: "l20", name: "DeepSeek", url: "https://chat.deepseek.com" },
    ]},
  ],
};

const enc = new TextEncoder();
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function pbkdf2(password, saltB64) {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: unb64(saltB64), iterations: 100000 }, key, 256);
  return b64(bits);
}
async function hmac(secret, msg) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64(await crypto.subtle.sign("HMAC", key, enc.encode(msg)));
}
function timingSafeEq(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
async function makeSession(env) {
  const exp = String(Date.now() + 180 * 24 * 3600 * 1000);
  return exp + "." + (await hmac(env.SESSION_SECRET, exp));
}
async function isAuthed(req, env) {
  const cookie = req.headers.get("cookie") || "";
  const m = cookie.match(/nav_session=([^;]+)/);
  if (!m) return false;
  const [exp, sig] = decodeURIComponent(m[1]).split(".");
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  return timingSafeEq(sig, await hmac(env.SESSION_SECRET, exp));
}
const json = (obj, status = 200, extra = {}) =>
  new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json;charset=utf-8", "cache-control": "no-store", ...extra } });

async function getData(env) {
  const raw = await env.NAV_DATA.get("data");
  return raw ? JSON.parse(raw) : structuredClone(SEED);
}
function publicView(data) {
  const d = structuredClone(data);
  d.categories = d.categories.filter((c) => !c.private)
    .map((c) => ({ ...c, links: c.links.filter((l) => !l.private) }));
  return d;
}
function validateData(d) {
  if (!d || !Array.isArray(d.categories) || d.categories.length > 100) return false;
  let links = 0;
  for (const c of d.categories) {
    if (typeof c.name !== "string" || !c.name.trim() || c.name.length > 50 || !Array.isArray(c.links)) return false;
    for (const l of c.links) {
      links++;
      if (typeof l.name !== "string" || !l.name.trim() || l.name.length > 100) return false;
      try { const u = new URL(l.url); if (!["http:", "https:"].includes(u.protocol)) return false; }
      catch { return false; }
    }
  }
  return links <= 2000;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const authed = await isAuthed(req, env);

    if (url.pathname === "/favicon.ico" || url.pathname === "/api/site-icon") {
      const data = await getData(env);
      const icon = (data.settings && data.settings.siteIcon) || "";
      if (icon.startsWith("data:")) {
        const m = icon.match(/^data:([^;,]+)?(;base64)?,(.*)$/s);
        if (m) {
          const body = m[2] ? Uint8Array.from(atob(m[3]), (c) => c.charCodeAt(0)) : decodeURIComponent(m[3]);
          return new Response(body, { headers: { "content-type": m[1] || "image/png", "cache-control": "public, max-age=3600" } });
        }
      }
      if (/^https?:\/\//.test(icon)) return Response.redirect(icon, 302);
      return new Response("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><text y='.9em' font-size='90'>🧭</text></svg>",
        { headers: { "content-type": "image/svg+xml", "cache-control": "public, max-age=3600" } });
    }
    if (url.pathname === "/api/site-info") {
      const data = await getData(env);
      return json({
        name: (data.settings && data.settings.title) || "个人导航",
        icon: url.origin + "/favicon.ico",
        url: url.origin + "/",
      });
    }
    if (url.pathname === "/api/data" && req.method === "GET") {
      const data = await getData(env);
      const authSet = !!(await env.NAV_DATA.get("auth"));
      return json({ data: authed ? data : publicView(data), authed, needsSetup: !authSet });
    }
    if (url.pathname === "/api/data" && req.method === "PUT") {
      if (!authed) return json({ error: "未登录" }, 401);
      const data = await req.json().catch(() => null);
      if (!validateData(data)) return json({ error: "数据格式不对" }, 400);
      await env.NAV_DATA.put("data", JSON.stringify(data));
      return json({ ok: true });
    }
    if (url.pathname === "/api/setup" && req.method === "POST") {
      if (await env.NAV_DATA.get("auth")) return json({ error: "已初始化" }, 400);
      const { token, password } = await req.json().catch(() => ({}));
      if (!env.SETUP_TOKEN || !token || !timingSafeEq(String(token), env.SETUP_TOKEN))
        return json({ error: "安装令牌不对" }, 403);
      if (!password || String(password).length < 6) return json({ error: "密码至少 6 位" }, 400);
      const salt = b64(crypto.getRandomValues(new Uint8Array(16)));
      const hash = await pbkdf2(String(password), salt);
      await env.NAV_DATA.put("auth", JSON.stringify({ salt, hash }));
      const session = await makeSession(env);
      return json({ ok: true }, 200, { "set-cookie": cookieHeader(session) });
    }
    if (url.pathname === "/api/login" && req.method === "POST") {
      const { password } = await req.json().catch(() => ({}));
      const raw = await env.NAV_DATA.get("auth");
      if (!raw) return json({ error: "还没初始化" }, 400);
      const { salt, hash } = JSON.parse(raw);
      const got = await pbkdf2(String(password || ""), salt);
      if (!timingSafeEq(got, hash)) return json({ error: "密码不对" }, 401);
      const session = await makeSession(env);
      return json({ ok: true }, 200, { "set-cookie": cookieHeader(session) });
    }
    if (url.pathname === "/api/logout" && req.method === "POST") {
      return json({ ok: true }, 200, { "set-cookie": "nav_session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0" });
    }
    if (url.pathname === "/api/meta" && req.method === "GET") {
      if (!authed) return json({ error: "未登录" }, 401);
      let target;
      try { target = new URL(url.searchParams.get("url")); } catch { return json({ error: "网址不对" }, 400); }
      if (!["http:", "https:"].includes(target.protocol)) return json({ error: "只支持 http/https" }, 400);
      try {
        const r = await fetch(target, { headers: { "user-agent": "Mozilla/5.0" }, redirect: "follow",
          signal: AbortSignal.timeout(6000) });
        const html = (await r.text()).slice(0, 200000);
        const title = (html.match(/<title[^>]*>([^<]*)<\/title>/i) || [])[1]?.trim() || "";
        const iconM = html.match(/<link[^>]+rel=["'][^"']*icon[^"']*["'][^>]*href=["']([^"']+)["']/i)
          || html.match(/<link[^>]+href=["']([^"']+)["'][^>]*rel=["'][^"']*icon[^"']*["']/i);
        const icon = iconM ? new URL(iconM[1], r.url).href : new URL("/favicon.ico", r.url).href;
        return json({ title: decodeEntities(title), icon, finalUrl: r.url });
      } catch { return json({ title: "", icon: new URL("/favicon.ico", target).href }); }
    }
    if (url.pathname === "/" || url.pathname === "/index.html") {
      const data = await getData(env);
      const name = escapeHtml((data.settings && data.settings.title) || "个人导航");
      const html = PAGE.replaceAll("个人导航", name);
      return new Response(html, { headers: { "content-type": "text/html;charset=utf-8", "cache-control": "no-store" } });
    }
    return new Response("Not found", { status: 404 });
  },
};
function cookieHeader(session) {
  return "nav_session=" + encodeURIComponent(session) + "; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=" + 180 * 24 * 3600;
}
function decodeEntities(s) {
  return s.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, " ");
}

const PAGE = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>个人导航</title>
<link rel="icon" href="/favicon.ico">
<meta property="og:title" content="个人导航">
<meta property="og:image" content="/favicon.ico">
<style>
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;color:#1c2733;min-height:100vh;background:#0b1e33 center/cover fixed no-repeat}
body::before{content:"";position:fixed;inset:0;background:rgba(10,25,45,.18);z-index:0}
#app{position:relative;z-index:1;display:flex;min-height:100vh}
aside{width:210px;padding:18px 14px;background:rgba(255,255,255,.72);backdrop-filter:blur(18px);display:flex;flex-direction:column;gap:6px;position:fixed;right:0;top:0;height:100vh;overflow:auto;z-index:15;box-shadow:-8px 0 30px rgba(0,20,50,.18)}
aside h1{font-size:19px;padding:4px 8px 14px}
.catnav{display:flex;align-items:center;gap:8px;padding:10px;border-radius:12px;cursor:pointer;font-size:14px;color:#33475e}
.catnav:hover{background:rgba(255,255,255,.85)}
.catnav .cnt{margin-left:auto;font-size:11px;color:#8aa0b5}
.catnav .ops{display:none;gap:2px;margin-left:auto}
.catnav:hover .ops{display:flex}
.catnav:hover .cnt{display:none}
.op{border:0;background:rgba(30,60,95,.1);border-radius:7px;width:24px;height:24px;cursor:pointer;font-size:12px;line-height:1}
.op:hover{background:rgba(30,60,95,.22)}
.addcat{border:1.5px dashed #9db8d2;background:transparent;border-radius:12px;padding:10px;cursor:pointer;font-size:14px;color:#3d6ea5;text-align:left}
.addcat:hover{background:rgba(255,255,255,.8)}
.spacer{flex:1}
.sidebtn{border:0;background:transparent;border-radius:12px;padding:10px;cursor:pointer;font-size:13.5px;color:#33475e;text-align:left}
.sidebtn:hover{background:rgba(255,255,255,.45)}
.seclabel{font-size:15.5px;font-weight:800;color:#1f3449;letter-spacing:1px;padding:4px 10px 8px}
.seclabel.divider{border-top:1.5px dashed rgba(90,115,140,.5);margin-top:16px;padding-top:16px}
#settingsPanel{display:flex;flex-direction:column;gap:4px;margin-top:16px}
#settingsPanel input[type=url]{width:100%;padding:8px 10px;border:0;border-radius:10px;font-size:12.5px;outline:0;background:rgba(255,255,255,.28);color:#5f768c}
#settingsPanel input[type=url]::placeholder{color:#8aa0b5}
#settingsPanel input[type=url]:focus{background:rgba(255,255,255,.5)}
#settingsPanel .chk{margin-top:0;font-size:12.5px;color:#5f768c;padding:5px 10px;border-radius:10px;cursor:pointer}
#settingsPanel .chk:hover{background:rgba(255,255,255,.35)}
#wallRefresh{border:0;background:transparent;border-radius:10px;padding:8px 10px;cursor:pointer;font-size:12.5px;color:#5f768c;text-align:left}
#wallRefresh:hover{background:rgba(255,255,255,.45)}
#wallGrid{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;padding:4px 10px}
#wallGrid img{width:100%;height:42px;object-fit:cover;border-radius:8px;cursor:pointer;border:2px solid transparent}
#wallGrid img:hover{border-color:rgba(255,255,255,.9)}
#wallGrid img.sel{border-color:#3b82c4}
#refreshIcons{border:0;background:transparent;border-radius:10px;padding:8px 10px;cursor:pointer;font-size:12.5px;color:#5f768c;text-align:left}
#refreshIcons:hover{background:rgba(255,255,255,.45)}
#importBtn{border:0;background:transparent;border-radius:10px;padding:8px 10px;cursor:pointer;font-size:12.5px;color:#5f768c;text-align:left}
#importBtn:hover{background:rgba(255,255,255,.45)}
#exportBtn{border:0;background:transparent;border-radius:10px;padding:8px 10px;cursor:pointer;font-size:12.5px;color:#5f768c;text-align:left}
#exportBtn:hover{background:rgba(255,255,255,.45)}
#refreshIcons:disabled{opacity:.5;cursor:default}
.delayrow{display:flex;align-items:center;gap:8px;padding:5px 10px;font-size:12.5px;color:#5f768c}
.delayrow input[type=number]{width:76px;padding:6px 8px;border:0;border-radius:9px;background:rgba(255,255,255,.28);color:#5f768c;font-size:12.5px;outline:0}
.delayrow input[type=number]:focus{background:rgba(255,255,255,.5)}
#wallRefresh:disabled{opacity:.45;cursor:default}
.iconrow{display:flex;align-items:center;gap:10px;padding:2px 10px}
.iconrow img{width:34px;height:34px;border-radius:9px;object-fit:contain;background:rgba(255,255,255,.35)}
.iconrow button{border:0;background:transparent;border-radius:9px;padding:7px 6px;cursor:pointer;font-size:12.5px;color:#5f768c;white-space:nowrap}
.iconrow button:hover{background:rgba(255,255,255,.45)}
#settingsPanel input[type=text]{width:100%;padding:8px 10px;border:0;border-radius:10px;font-size:12.5px;outline:0;background:rgba(255,255,255,.28);color:#5f768c}
#settingsPanel input[type=text]:focus{background:rgba(255,255,255,.5)}
main{flex:1;padding:26px 34px 60px;min-width:0}
.search{position:sticky;top:14px;z-index:40;display:flex;align-items:center;gap:10px;background:rgba(255,255,255,.55);backdrop-filter:blur(14px);border:1px solid rgba(255,255,255,.45);border-radius:16px;padding:10px 18px 10px 12px;max-width:760px;margin:0 auto 8px;box-shadow:0 8px 28px rgba(0,20,50,.18)}
.search input{flex:1;border:0;outline:0;font-size:15px;background:transparent}
.search span{color:#8aa0b5;font-size:12px}
#engineBtn{display:flex;align-items:center;gap:3px;border:0;background:transparent;cursor:pointer;padding:5px 7px;border-radius:10px;font-size:11px;color:#8aa0b5}
#engineBtn:hover{background:rgba(30,60,95,.08)}
#engineBtn img{width:22px;height:22px;border-radius:6px;object-fit:contain}
#engineMenu{position:absolute;z-index:50;top:calc(100% + 8px);left:0;background:rgba(255,255,255,.97);border-radius:14px;box-shadow:0 16px 40px rgba(0,20,50,.3);padding:6px;display:none;min-width:170px}
#engineMenu.open{display:block}
.engineitem{display:flex;align-items:center;gap:10px;width:100%;border:0;background:transparent;padding:8px 10px;border-radius:9px;cursor:pointer;font-size:14px;color:#22364c;text-align:left}
.engineitem:hover{background:rgba(30,60,95,.08)}
.engineitem img{width:20px;height:20px;border-radius:5px;object-fit:contain}
.engineitem.on{font-weight:700;color:#1c5d9e}
section{max-width:980px;margin:26px auto 0}
.pill{cursor:grab}
.pill{display:inline-flex;align-items:center;gap:7px;background:rgba(255,255,255,.55);backdrop-filter:blur(12px);border:1px solid rgba(255,255,255,.45);border-radius:999px;padding:7px 15px;font-size:14px;font-weight:600;box-shadow:0 4px 14px rgba(0,20,50,.12)}
.pill .op{width:0;padding:0;overflow:hidden;opacity:0;pointer-events:none;transition:width .15s,opacity .15s}
.pill:hover .op{width:24px;opacity:1;pointer-events:auto;transition-delay:var(--hover-delay,0ms)}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(104px,1fr));gap:22px 10px;margin-top:18px}
.card{position:relative;padding:6px 4px 2px;text-align:center;text-decoration:none;color:#fff;transition:transform .15s}
.card:hover{transform:translateY(-3px) scale(1.04)}
.card img{width:58px;height:58px;border-radius:15px;object-fit:contain;filter:drop-shadow(0 6px 14px rgba(0,15,40,.35))}
.card .letter{width:58px;height:58px;margin:0 auto;border-radius:15px;background:linear-gradient(135deg,#4a90d9,#7b61c9);color:#fff;display:flex;align-items:center;justify-content:center;font-size:25px;font-weight:700;box-shadow:0 6px 14px rgba(0,15,40,.35)}
.card .nm{margin-top:8px;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-shadow:0 1px 6px rgba(0,10,30,.75),0 0 2px rgba(0,10,30,.6)}
.card .ops{position:absolute;top:-4px;right:8px;display:flex;gap:3px;z-index:2;opacity:0;pointer-events:none;transition:opacity .15s}
.card:hover .ops{opacity:1;pointer-events:auto;transition-delay:var(--hover-delay,0ms)}
.card .op{background:rgba(255,255,255,.92)}
.addwrap{background:none;border:0;cursor:pointer;padding:6px 4px 2px;text-align:center;color:#fff;font-family:inherit;opacity:0;transition:opacity .2s}
.addwrap:hover{opacity:1;transition-delay:var(--hover-delay,0ms)}
.addwrap:focus-visible{opacity:1}
@media(hover:none){.addwrap{opacity:.45}}
.addtile{width:58px;height:58px;margin:0 auto;border-radius:15px;background:rgba(255,255,255,.32);backdrop-filter:blur(8px);display:flex;align-items:center;justify-content:center;font-size:28px;color:#fff;transition:transform .15s,background .15s}
.addwrap:hover .addtile{background:rgba(255,255,255,.5);transform:translateY(-3px) scale(1.04)}
.addwrap small{display:block;margin-top:8px;font-size:13px;text-shadow:0 1px 6px rgba(0,10,30,.75)}
.priv{font-size:10px;color:#b07d2b;background:#fdf0d5;border-radius:6px;padding:1px 5px}
dialog{margin:auto;border:0;border-radius:18px;padding:24px;width:min(420px,92vw);box-shadow:0 24px 60px rgba(0,20,50,.35)}
dialog::backdrop{background:rgba(8,20,38,.45)}
dialog h3{margin-bottom:16px;font-size:16px}
dialog label{display:block;font-size:12.5px;color:#5b7186;margin:12px 0 5px}
dialog input[type=text],dialog input[type=url],dialog input[type=password],dialog select{width:100%;padding:10px 12px;border:1px solid #cfdce8;border-radius:10px;font-size:14px;outline:0}
dialog input:focus{border-color:#4a90d9}
.row{display:flex;gap:10px;margin-top:20px}
.btn{flex:1;border:0;border-radius:11px;padding:11px;cursor:pointer;font-size:14px;background:#e8eff6;color:#33475e}
.btn.primary{background:#2f7fd0;color:#fff}
.btn.danger{background:#e05252;color:#fff}
.chk{display:flex;align-items:center;gap:7px;font-size:13px;color:#33475e;margin-top:14px}
#toast{position:fixed;bottom:26px;left:50%;transform:translateX(-50%);background:rgba(20,38,58,.92);color:#fff;padding:10px 20px;border-radius:999px;font-size:13.5px;opacity:0;transition:opacity .25s;z-index:9;pointer-events:none}
#sideToggle{position:fixed;top:14px;right:14px;z-index:20;width:38px;height:38px;border:0;border-radius:12px;background:rgba(255,255,255,.85);backdrop-filter:blur(12px);cursor:pointer;font-size:17px;color:#33475e;box-shadow:0 4px 16px rgba(0,20,50,.2)}
body.sidebar-hidden aside{display:none}
#catRail{position:fixed;left:0;top:50%;transform:translateY(-50%);z-index:14;display:flex;flex-direction:column;gap:2px;padding:10px 6px;max-height:92vh;overflow:auto}
#catRail button{border:0;background:transparent;color:#fff;font-size:13px;text-align:left;padding:7px 12px;border-radius:9px;cursor:pointer;text-shadow:0 1px 6px rgba(0,0,0,.65);white-space:nowrap;font-family:inherit}
#catRail button:hover{background:rgba(255,255,255,.28)}
#catRail button.active{background:rgba(255,255,255,.4);font-weight:700}
main{margin-left:76px}
section{scroll-margin-top:96px}
@media(max-width:760px){#catRail{display:none}main{margin-left:0}}
aside{padding-top:62px}
@media(max-width:760px){aside{position:fixed;z-index:15;right:0;top:0;width:220px;box-shadow:8px 0 30px rgba(0,20,50,.3)}main{padding:64px 16px 50px}.grid{grid-template-columns:repeat(auto-fill,minmax(82px,1fr))}}
</style></head><body>
<button id="sideToggle" title="折叠/展开左侧栏">☰</button>
<nav id="catRail"></nav>
<div id="app">
<aside>
<div id="settingsPanel" style="display:none">
<div class="seclabel">介绍区</div>
<input type="text" id="s_title" placeholder="网站名字">
<div class="iconrow"><img id="siteIconPreview" alt=""><button id="iconUploadBtn">上传图标</button><button id="iconClearBtn">清除</button></div>
<input type="file" id="iconFile" accept="image/*" style="display:none">
<input type="url" id="s_icon" placeholder="或填图标图片网址">
<div class="seclabel divider">壁纸区</div>
<input type="url" id="s_wall" placeholder="壁纸图片网址">
<button id="wallRefresh">🎲 来一批壁纸</button>
<div id="wallGrid" style="display:none"></div>
<label class="chk"><input type="checkbox" id="s_random"> 每次打开随机壁纸</label>
<label class="chk"><input type="checkbox" id="s_lock"> 🔒 锁定壁纸</label>
<div class="seclabel divider">标签区</div>
<button id="refreshIcons">🖼️ 一键拉取所有图标</button>
<button id="importBtn">📥 导入浏览器书签</button>
<input type="file" id="importFile" accept=".html,.htm" style="display:none">
<button id="exportBtn">📤 导出书签</button>
<label class="chk"><input type="checkbox" id="s_newtab"> 新标签页打开书签</label>
<div class="delayrow"><span style="white-space:nowrap">悬停延时</span><input type="number" id="hoverDelay" min="0" max="5000" step="50" value="0"><span style="white-space:nowrap">毫秒</span></div>
</div>
<div class="spacer"></div>
<button class="sidebtn" id="authBtn">登录</button>
</aside>
<main>
<div class="search"><button id="engineBtn" title="切换搜索引擎"></button><input id="q" name="nav-search-q" placeholder="输入搜索内容" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" readonly onfocus="this.removeAttribute('readonly')"><span>/</span><div id="engineMenu"></div></div>
<div id="sections"></div>
</main>
</div>
<dialog id="dlg"></dialog>
<div id="toast"></div>
<script>
var state={data:null,authed:false,needsSetup:false,filter:""};
var $=function(id){return document.getElementById(id)};
function esc(s){return String(s||"").replace(/[&<>"']/g,function(c){return{"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]})}
function uid(){return "x"+Date.now().toString(36)+Math.random().toString(36).slice(2,7)}
function toast(msg){var t=$("toast");t.textContent=msg;t.style.opacity=1;setTimeout(function(){t.style.opacity=0},1800)}
function favicon(l){if(l.icon)return l.icon;try{return new URL(l.url).origin+"/favicon.ico"}catch(e){return ""}}
function hostOf(u){try{return new URL(u).hostname}catch(e){return ""}}
function imgErr(el){
  if(!el.dataset.tried&&el.dataset.domain){
    el.dataset.tried="1";
    el.src="https://www.google.com/s2/favicons?domain="+encodeURIComponent(el.dataset.domain)+"&sz=128";
    return;
  }
  var d=document.createElement("div");d.className="letter";d.textContent=el.dataset.letter||"?";el.replaceWith(d);
}
async function load(){
  var r=await fetch("/api/data");var j=await r.json();
  state.data=j.data;state.authed=j.authed;state.needsSetup=j.needsSetup;render();
  var token=new URLSearchParams(location.search).get("setup");
  if(state.needsSetup&&token)setupDlg(token);
  else if(state.needsSetup)toast("站点还没初始化，请用安装链接打开");
}
async function save(){
  var r=await fetch("/api/data",{method:"PUT",headers:{"content-type":"application/json"},body:JSON.stringify(state.data)});
  if(!r.ok){toast("保存失败");await load();return false}
  return true;
}
function render(){
  var d=state.data;
  document.title=d.settings.title||"个人导航";
  document.documentElement.style.setProperty("--hover-delay",(d.settings.hoverDelay||0)+"ms");
  var fav=document.querySelector("link[rel=icon]");
  if(!fav){fav=document.createElement("link");fav.rel="icon";document.head.appendChild(fav)}
  fav.href=d.settings.siteIcon||"data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><text y='.9em' font-size='90'>🧭</text></svg>";
  var wall=d.settings.wallpaper;
  if(d.settings.wallpaperRandom&&!d.settings.wallpaperLocked){
    if(!state.randomWall)state.randomWall="https://picsum.photos/seed/"+Date.now()+"/1920/1080";
    wall=state.randomWall;
  }
  if(wall)document.body.style.backgroundImage="url("+JSON.stringify(wall)+")";
  $("settingsPanel").style.display=state.authed?"flex":"none";
  if(state.authed)syncSettingsUI();
  $("authBtn").textContent=state.authed?"退出登录":"登录";
  var sec="";
  d.categories.forEach(function(c,ci){
    var links=c.links.map(function(l,li){return{ l:l,li:li}}).filter(function(x){
      return !state.filter||x.l.name.toLowerCase().includes(state.filter)||x.l.url.toLowerCase().includes(state.filter)});
    if(state.filter&&!links.length)return;
    sec+='<section id="sec'+ci+'"><span class="pill" draggable="'+state.authed+'" data-cat="'+ci+'" title="'+(state.authed?"拖动可整组上下移动":"")+'">'+esc(c.name)
      +(c.private?' <span class="priv">私密</span>':"")
      +(state.authed?'<button class="op" title="编辑分类" onclick="catDlg('+ci+')">✎</button><button class="op" title="删除分类" onclick="delCat('+ci+')">🗑</button>':"")
      +'</span><div class="grid">';
    links.forEach(function(x){
      var l=x.l;
      sec+='<a class="card" href="'+esc(l.url)+'"'+(d.settings.openNewTab?' target="_blank"':"")+' rel="noopener noreferrer" draggable="'+state.authed+'" data-cat="'+ci+'" data-link="'+x.li+'">'
        +(state.authed?'<span class="ops"><button class="op" title="编辑" onclick="event.preventDefault();linkDlg('+ci+","+x.li+')">✎</button>'
          +'<button class="op" title="删除" onclick="event.preventDefault();delLink('+ci+","+x.li+')">🗑</button></span>':"")
        +'<img src="'+esc(favicon(l))+'" alt="" data-letter="'+esc((l.name||"?").slice(0,1))+'" data-domain="'+esc(hostOf(l.url))+'" onerror="imgErr(this)">' 
        +'<div class="nm">'+esc(l.name)+(l.private?' <span class="priv">私密</span>':"")+"</div></a>";
    });
    if(state.authed&&!state.filter)
      sec+='<button class="addwrap" onclick="linkDlg('+ci+',-1)"><span class="addtile">＋</span><small>新建书签</small></button>';
    sec+="</div></section>";
  });
  if(state.authed&&!state.filter)
    sec+='<section><div class="grid"><button class="addwrap" onclick="catDlg(-1)"><span class="addtile">＋</span><small>添加分类</small></button></div></section>';
$("sections").innerHTML=sec;bindDrag();
  $("catRail").innerHTML=d.categories.map(function(c,ci){
    return '<button data-sec="'+ci+'">'+esc(c.name)+'</button>';
  }).join("");
  document.querySelectorAll("#catRail button").forEach(function(b){
    b.onclick=function(){
      var el=$("sec"+b.dataset.sec);
      if(el)el.scrollIntoView({behavior:"smooth",block:"start"});
    };
  });
}
function jump(ci){var el=$("sec"+ci);if(el)el.scrollIntoView({behavior:"smooth"})}
function openDlg(html){var d=$("dlg");d.innerHTML=html;d.showModal()}
function closeDlg(){$("dlg").close()}
function linkDlg(ci,li){
  var l=li>=0?state.data.categories[ci].links[li]:{name:"",url:"",icon:"",private:false};
  openDlg("<h3>"+(li>=0?"编辑书签":"新建书签")+'</h3>'
    +'<label>网址</label><div style="display:flex;gap:8px"><input type="url" id="f_url" style="flex:1" placeholder="https://example.com" value="'+esc(l.url)+'"><button class="btn" id="f_fetch" type="button">抓取</button></div>'
    +'<label>名称（留空自动抓取）</label><input type="text" id="f_name" value="'+esc(l.name)+'">'
    +'<label>图标网址（可留空）</label><div style="display:flex;gap:8px;align-items:center"><img id="f_icon_preview" src="'+esc(l.icon||"")+'" style="width:38px;height:38px;border-radius:9px;object-fit:cover;background:#eef3f8;flex:none" onerror="this.style.opacity=0" onload="this.style.opacity=1"><input type="url" id="f_icon" style="flex:1" value="'+esc(l.icon||"")+'"></div>'
    +'<label>所属分组</label><select id="f_cat">'
    +state.data.categories.map(function(c,i){return '<option value="'+i+'"'+(i===ci?" selected":"")+'>'+esc(c.name)+'</option>'}).join("")
    +'</select>'
    +'<label class="chk"><input type="checkbox" id="f_priv" '+(l.private?"checked":"")+'> 私密（仅登录可见）</label>'
    +'<div class="row"><button class="btn" onclick="closeDlg()">取消</button>'
    +'<button class="btn primary" id="f_ok">保存</button></div>');
  $("f_icon").addEventListener("input",function(){
    var p=$("f_icon_preview");p.style.opacity=1;p.src=this.value.trim();
  });
  $("f_url").focus();
  $("f_fetch").onclick=async function(){
    var url=$("f_url").value.trim();if(!url)return toast("先填网址");
    if(url.indexOf("http://")!==0&&url.indexOf("https://")!==0)url="https://"+url;
    this.textContent="抓取中…";this.disabled=true;
    try{
      var r=await fetch("/api/meta?url="+encodeURIComponent(url));var j=await r.json();
      if(j.title)$("f_name").value=j.title;
      if(j.icon){$("f_icon").value=j.icon;var p=$("f_icon_preview");p.style.opacity=1;p.src=j.icon;}
      toast(j.title||j.icon?"已抓取，可修改后保存":"没抓到，自己填吧");
    }catch(e){toast("抓取失败，自己填吧");}
    this.textContent="抓取";this.disabled=false;
  };
  $("f_ok").onclick=async function(){
    var url=$("f_url").value.trim();if(!url)return toast("先填网址");
    if(!/^https?:\\/\\//i.test(url))url="https://"+url;
    var name=$("f_name").value.trim(),icon=$("f_icon").value.trim();
    if(!name||!icon){
      this.textContent="抓取中…";
      try{var r=await fetch("/api/meta?url="+encodeURIComponent(url));var j=await r.json();
        if(!name)name=j.title||new URL(url).hostname;if(!icon)icon=j.icon||"";}catch(e){}
    }
    var item={id:l.id||uid(),name:name||url,url:url,icon:icon,private:$("f_priv").checked};
    var target=+($("f_cat")?$("f_cat").value:ci);
    if(li>=0&&target===ci)state.data.categories[ci].links[li]=item;
    else{
      if(li>=0)state.data.categories[ci].links.splice(li,1);
      state.data.categories[target].links.push(item);
    }
    closeDlg();render();if(await save())toast("已保存");
  };
}
async function delLink(ci,li){
  var l=state.data.categories[ci].links[li];
  if(!confirm("删除「"+l.name+"」？"))return;
  state.data.categories[ci].links.splice(li,1);render();if(await save())toast("已删除");
}
function catDlg(ci){
  var c=ci>=0?state.data.categories[ci]:{name:"",icon:"📁",private:false,links:[]};
  openDlg("<h3>"+(ci>=0?"编辑分类":"添加分类")+'</h3>'
    +'<label>分类名</label><input type="text" id="c_name" value="'+esc(c.name)+'" placeholder="比如：开发工具">'
    +'<label class="chk"><input type="checkbox" id="c_priv" '+(c.private?"checked":"")+'> 私密分类（仅登录可见）</label>'
    +'<div class="row"><button class="btn" onclick="closeDlg()">取消</button>'
    +'<button class="btn primary" id="c_ok">保存</button></div>');
  $("c_name").focus();
  $("c_ok").onclick=async function(){
    var name=$("c_name").value.trim();if(!name)return toast("先填分类名");
    var item={id:c.id||uid(),name:name,icon:"",private:$("c_priv").checked,links:c.links||[]};
    if(ci>=0)state.data.categories[ci]=item;else state.data.categories.push(item);
    closeDlg();render();if(await save())toast("已保存");
  };
}
async function delCat(ci){
  var c=state.data.categories[ci];
  if(!confirm("删除分类「"+c.name+"」和里面 "+c.links.length+" 个书签？"))return;
  state.data.categories.splice(ci,1);render();if(await save())toast("已删除");
}
function syncSettingsUI(){
  var s=state.data.settings;
  if(document.activeElement!==$("s_title"))$("s_title").value=s.title||"";
  if(document.activeElement!==$("s_wall"))$("s_wall").value=s.wallpaper||"";
  if(document.activeElement!==$("s_icon"))$("s_icon").value=(s.siteIcon&&s.siteIcon.indexOf("data:")!==0)?s.siteIcon:"";
  $("siteIconPreview").src=s.siteIcon||"data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><text y='.9em' font-size='90'>🧭</text></svg>";
  $("s_random").checked=!!s.wallpaperRandom;
  $("s_lock").checked=!!s.wallpaperLocked;
  $("hoverDelay").value=s.hoverDelay||0;
  $("s_newtab").checked=!!s.openNewTab;
  $("wallRefresh").disabled=!!s.wallpaperLocked;
  $("s_random").disabled=!!s.wallpaperLocked;
}
async function saveSettings(){
  var s=state.data.settings;
  state.data.settings={title:$("s_title").value.trim()||"个人导航",siteIcon:state.pendingIcon!==undefined?state.pendingIcon:(s.siteIcon||""),wallpaper:$("s_wall").value.trim(),
    searchEngine:s.searchEngine||"",wallpaperRandom:$("s_random").checked,wallpaperLocked:$("s_lock").checked,hoverDelay:Number($("hoverDelay").value)||0,openNewTab:$("s_newtab").checked};
  state.randomWall=null;state.pendingIcon=undefined;render();
  if(await save())toast("已保存");
}
async function refreshAllIcons(){
  var btn=$("refreshIcons");btn.disabled=true;
  var links=[];
  state.data.categories.forEach(function(c){c.links.forEach(function(l){links.push(l)})});
  var ok=0,fail=0,done=0;
  btn.textContent="拉取中 0/"+links.length+"…";
  for(var i=0;i<links.length;i+=5){
    await Promise.all(links.slice(i,i+5).map(async function(l){
      try{
        var r=await fetch("/api/meta?url="+encodeURIComponent(l.url));
        var j=await r.json();
        if(j.icon){l.icon=j.icon;ok++}else fail++;
      }catch(e){fail++}
      done++;btn.textContent="拉取中 "+done+"/"+links.length+"…";
    }));
  }
  render();
  if(await save())toast("图标拉取完成：成功 "+ok+"，失败保留原图标 "+fail);
  btn.disabled=false;btn.textContent="🖼️ 一键拉取所有图标";
}
function importBookmarks(){
  var f=this.files[0];this.value="";if(!f)return;
  var r=new FileReader();
  r.onload=async function(){
    var doc=new DOMParser().parseFromString(r.result,"text/html");
    var groups={};var order=[];
    function walk(dl,catName){
      if(!dl)return;
      Array.prototype.forEach.call(dl.children,function(dt){
        if(dt.tagName!=="DT")return;
        var h=dt.querySelector(":scope > h3");
        var a=dt.querySelector(":scope > a");
        var sub=dt.querySelector(":scope > dl");
        if(h&&sub){walk(sub,h.textContent.trim()||catName);return}
        if(a){
          var url=a.getAttribute("href")||"";
          if(url.indexOf("http://")!==0&&url.indexOf("https://")!==0)return;
          var name=(a.textContent||"").trim()||hostOf(url);
          var cat=catName||"导入的书签";
          if(!groups[cat]){groups[cat]=[];order.push(cat)}
          groups[cat].push({name:name,url:url,icon:"https://www.google.com/s2/favicons?domain="+hostOf(url)+"&sz=128",private:false});
        }
        if(sub)walk(sub,catName);
      });
    }
    walk(doc.querySelector("dl"),"");
    var total=order.reduce(function(n,c){return n+groups[c].length},0);
    if(!total){toast("没解析到书签，确认选的是浏览器导出的 HTML 文件");return}
    if(!confirm("解析到 "+order.length+" 个文件夹、"+total+" 个书签，导入并合并到现有分类？（同名文件夹合并，重复网址跳过）"))return;
    var seen={};
    state.data.categories.forEach(function(c){c.links.forEach(function(l){seen[l.url]=1})});
    var added=0,skipped=0;
    order.forEach(function(catName){
      var cat=state.data.categories.filter(function(c){return c.name===catName})[0];
      if(!cat){cat={name:catName,private:false,links:[]};state.data.categories.push(cat)}
      groups[catName].forEach(function(l){
        if(seen[l.url]){skipped++;return}
        seen[l.url]=1;cat.links.push(l);added++;
      });
    });
    render();
    if(await save())toast("导入完成：新增 "+added+" 个，跳过重复 "+skipped+" 个");
  };
  r.readAsText(f);
}
function exportBookmarks(){
  var now=Math.floor(Date.now()/1000);
  var NL=String.fromCharCode(10);
  var lines=['<!DOCTYPE NETSCAPE-Bookmark-file-1>','<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">','<TITLE>Bookmarks</TITLE>','<H1>Bookmarks</H1>','<DL><p>'];
  state.data.categories.forEach(function(c){
    lines.push('    <DT><H3 ADD_DATE="'+now+'" LAST_MODIFIED="'+now+'">'+esc(c.name)+'</H3>');
    lines.push('    <DL><p>');
    c.links.forEach(function(l){
      lines.push('        <DT><A HREF="'+esc(l.url)+'" ADD_DATE="'+now+'">'+esc(l.name)+'</A>');
    });
    lines.push('    </DL><p>');
  });
  lines.push('</DL><p>');
  var a=document.createElement("a");
  a.href=URL.createObjectURL(new Blob([lines.join(NL)+NL],{type:"text/html;charset=utf-8"}));
  a.download="bookmarks_"+new Date().toISOString().slice(0,10)+".html";
  a.click();URL.revokeObjectURL(a.href);
  toast("已导出，可导入 Chrome / Edge / Firefox");
}
function initSettings(){
  $("wallRefresh").onclick=function(){
    var grid=$("wallGrid");grid.style.display="grid";grid.innerHTML="";
    for(var i=0;i<9;i++){
      (function(){
        var seed=Date.now()+"_"+Math.random().toString(36).slice(2,8);
        var img=document.createElement("img");
        img.src="https://picsum.photos/seed/"+seed+"/300/200";
        img.title="点击设为壁纸";
        img.onclick=async function(){
          $("s_wall").value="https://picsum.photos/seed/"+seed+"/1920/1080";
          grid.querySelectorAll("img").forEach(function(x){x.classList.remove("sel")});
          img.classList.add("sel");
          await saveSettings();
        };
        grid.appendChild(img);
      })();
    }
    this.textContent="🎲 换一批";
  };
  $("s_random").onchange=saveSettings;
  $("s_lock").onchange=saveSettings;
  $("s_wall").onchange=saveSettings;
  $("refreshIcons").onclick=refreshAllIcons;
  $("importBtn").onclick=function(){$("importFile").click()};
  $("importFile").onchange=importBookmarks;
  $("exportBtn").onclick=exportBookmarks;
  $("hoverDelay").oninput=function(){
    document.documentElement.style.setProperty("--hover-delay",(Number(this.value)||0)+"ms");
  };
  $("hoverDelay").onchange=saveSettings;
  $("s_newtab").onchange=saveSettings;
  $("s_title").onchange=saveSettings;
  $("s_icon").onchange=function(){state.pendingIcon=$("s_icon").value.trim();saveSettings()};
  $("iconUploadBtn").onclick=function(){$("iconFile").click()};
  $("iconClearBtn").onclick=function(){state.pendingIcon="";saveSettings()};
  $("iconFile").onchange=function(){
    var f=this.files[0];if(!f)return;
    if(f.size>256*1024){toast("图标图片太大了，换一张 256KB 以内的");return}
    var r=new FileReader();
    r.onload=function(){state.pendingIcon=r.result;saveSettings()};
    r.readAsDataURL(f);
  };
}
function loginDlg(){
  openDlg('<h3>登录</h3><label>管理员密码</label><input type="password" id="p_pw">'
    +'<div class="row"><button class="btn" onclick="closeDlg()">取消</button>'
    +'<button class="btn primary" id="p_ok">登录</button></div>');
  $("p_pw").focus();
  var go=async function(){
    var r=await fetch("/api/login",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({password:$("p_pw").value})});
    if(!r.ok)return toast("密码不对");
    closeDlg();await load();toast("已登录，加号都在页面上");
  };
  $("p_ok").onclick=go;$("p_pw").onkeydown=function(e){if(e.key==="Enter")go()};
}
function setupDlg(token){
  openDlg('<h3>首次初始化</h3><p style="font-size:13px;color:#5b7186">给你的导航站设一个管理员密码，之后登录就能在页面上直接增删改。</p>'
    +'<label>管理员密码（至少 6 位）</label><input type="password" id="p_pw">'
    +'<div class="row"><button class="btn primary" id="p_ok">设好并登录</button></div>');
  $("p_pw").focus();
  $("p_ok").onclick=async function(){
    var r=await fetch("/api/setup",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({token:token,password:$("p_pw").value})});
    var j=await r.json();if(!r.ok)return toast(j.error||"失败");
    history.replaceState(null,"","/");closeDlg();await load();toast("初始化完成");
  };
}
function bindDrag(){
  if(!state.authed)return;
  var drag=null;
  document.querySelectorAll(".card[draggable=true]").forEach(function(el){
    el.addEventListener("dragstart",function(e){drag={type:"link",ci:+el.dataset.cat,li:+el.dataset.link};e.dataTransfer.effectAllowed="move"});
    el.addEventListener("dragover",function(e){e.preventDefault()});
    el.addEventListener("drop",async function(e){
      e.preventDefault();if(!drag||drag.type!=="link")return;
      var tci=+el.dataset.cat,tli=+el.dataset.link;
      var item=state.data.categories[drag.ci].links.splice(drag.li,1)[0];
      state.data.categories[tci].links.splice(tli,0,item);drag=null;render();await save();
    });
  });
  document.querySelectorAll(".pill[draggable=true]").forEach(function(el){
    el.addEventListener("dragstart",function(e){drag={type:"cat",ci:+el.dataset.cat};e.dataTransfer.effectAllowed="move"});
    el.addEventListener("dragover",function(e){e.preventDefault()});
    el.addEventListener("drop",async function(e){
      e.preventDefault();if(!drag||drag.type!=="cat")return;
      var item=state.data.categories.splice(drag.ci,1)[0];
      state.data.categories.splice(+el.dataset.cat,0,item);drag=null;render();await save();
    });
  });
}
initSettings();
$("authBtn").onclick=async function(){
  if(state.authed){await fetch("/api/logout",{method:"POST"});await load();toast("已退出")}
  else loginDlg();
};
var ENGINES=[
  {name:"百度",url:"https://www.baidu.com/s?wd=",icon:"https://www.baidu.com/favicon.ico"},
  {name:"Google",url:"https://www.google.com/search?q=",icon:"https://www.google.com/favicon.ico"},
  {name:"Bing",url:"https://www.bing.com/search?q=",icon:"https://www.bing.com/favicon.ico"},
  {name:"DuckDuckGo",url:"https://duckduckgo.com/?q=",icon:"https://duckduckgo.com/favicon.ico"},
  {name:"GitHub",url:"https://github.com/search?q=",icon:"https://github.com/favicon.ico"},
  {name:"B站",url:"https://search.bilibili.com/all?keyword=",icon:"https://www.bilibili.com/favicon.ico"},
  {name:"知乎",url:"https://www.zhihu.com/search?q=",icon:"https://www.zhihu.com/favicon.ico"}
];
var curEngine=localStorage.getItem("nav_engine")||"百度";
function curEng(){return ENGINES.filter(function(x){return x.name===curEngine})[0]||ENGINES[0]}
function renderEngines(){
  $("engineBtn").innerHTML='<img src="'+esc(curEng().icon)+'" alt="">▾';
  $("engineMenu").innerHTML=ENGINES.map(function(e){
    return '<button class="engineitem'+(e.name===curEngine?" on":"")+'" data-engine="'+esc(e.name)+'"><img src="'+esc(e.icon)+'" alt="">'+esc(e.name)+"</button>";
  }).join("");
  document.querySelectorAll(".engineitem").forEach(function(b){
    b.onclick=function(){curEngine=b.dataset.engine;localStorage.setItem("nav_engine",curEngine);renderEngines();$("engineMenu").classList.remove("open");$("q").focus()};
  });
}
renderEngines();
$("engineBtn").onclick=function(e){e.stopPropagation();$("engineMenu").classList.toggle("open")};
document.addEventListener("click",function(e){if(!$("engineMenu").contains(e.target))$("engineMenu").classList.remove("open")});
if(localStorage.getItem("nav_sidebar")==="hidden"||(innerWidth<760&&!localStorage.getItem("nav_sidebar")))
  document.body.classList.add("sidebar-hidden");
$("sideToggle").onclick=function(){
  var hidden=document.body.classList.toggle("sidebar-hidden");
  localStorage.setItem("nav_sidebar",hidden?"hidden":"shown");
};
$("q").addEventListener("keydown",function(e){
  if(e.key==="Enter"&&this.value.trim()){
    var eng=ENGINES.filter(function(x){return x.name===curEngine})[0]||ENGINES[0];
    window.open(eng.url+encodeURIComponent(this.value.trim()),"_blank");
  }
});
document.addEventListener("keydown",function(e){
  if(e.key==="/"&&document.activeElement.tagName!=="INPUT"){e.preventDefault();$("q").focus()}
});
load();
</script></body></html>`;
