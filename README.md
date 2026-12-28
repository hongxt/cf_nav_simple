# cf_nav_simple

一个部署在 **Cloudflare Workers + KV** 上的极简个人导航页。单文件、零依赖、零构建，免费额度内运行，不需要服务器。

![界面预览](docs/screenshot.png)

## 在线演示

**https://cf-nav-simple-demo.2656527674.workers.dev**

登录密码：`demo123456`（演示站数据公开，任何人登录后都能改，请勿存重要书签）

| 搜索引擎切换 | 悬停新建书签 |
|---|---|
| ![搜索引擎切换](docs/search-engines.png) | ![悬停新建书签](docs/add-bookmark.png) |

| 悬停编辑 / 删除分组 | 右侧管理面板 |
|---|---|
| ![悬停编辑删除](docs/hover-edit.png) | ![管理区](docs/admin-panel.png) |

## 特点

- **首页原地增删改**：登录后加号、编辑、删除都在首页完成，不用进任何管理后台或编辑模式
  - 每个分组末尾悬停显示「＋新建书签」，页面底部悬停显示「＋添加分类」
  - 书签和分组悬停弹出编辑 / 删除按钮
  - 悬停延时可在管理区调节（0–5000 毫秒），防误触
- **桌面图标式布局**：大图标 + 名称，无白框卡片，壁纸全屏打底
- **吸顶搜索框**：下滑不消失；左侧引擎图标点选切换（百度 / Google / Bing / DuckDuckGo / GitHub / B站 / 知乎），回车用所选引擎搜索；输入不会在本页筛选书签
- **左侧分组罗列**：垂直居中贴在左边，点某个分组平滑滚动到搜索框下方对应的那组
- **右侧管理面板**（右上角 ☰ 折叠，浮层覆盖不挤压内容），虚线分隔三块：
  - **介绍区**：网站名字、网站图标（上传图片或填网址，同步为浏览器 favicon）
  - **壁纸区**：壁纸网址、🎲「来一批壁纸」一次出 9 张预览点选、每次打开随机、🔒 锁定壁纸
  - **标签区**：一键拉取所有书签图标（失败保留原图标）、📥 导入浏览器书签、📤 导出书签（Chrome 的 Netscape 书签格式，可导入 Chrome / Edge / Firefox，也可导回本站备份）、悬停延时设置、「新标签页打开书签」开关
- **自动抓取**：新建 / 编辑书签填好网址点「抓取」，标题和图标自动填入并显示图标预览，检查修改后再保存；留空直接保存也会自动抓
- **私密书签 / 私密分类**：仅登录可见，未登录访客只看到公开内容
- **拖拽与移动**：书签可拖动排序、跨分组拖动，拖动分组名字标签可整组换位；编辑书签时可在弹窗里选所属分组，保存即移过去
- **打开方式**：书签默认在当前标签页打开，标签区勾选「新标签页打开书签」后改为新标签页，设置会保存
- 登录状态保持 180 天，日常打开即用

## 部署

只需要一个免费的 Cloudflare 账号。

### 方式一：Wrangler 命令行（推荐）

```bash
git clone https://github.com/hongxt/cf_nav_simple.git
cd cf_nav_simple
npm i -g wrangler        # 或用 npx wrangler
wrangler login

# 1. 创建 KV 命名空间，把输出的 id 填进 wrangler.toml
wrangler kv namespace create NAV_DATA
cp wrangler.toml.example wrangler.toml   # 修改其中的 KV id；如需自定义域名取消 routes 注释并改域名

# 2. 设置两个密钥
#    SETUP_TOKEN：首次初始化用的一次性令牌，自己随便生成一串随机字符
#    SESSION_SECRET：登录会话签名密钥，同样随机生成
wrangler secret put SETUP_TOKEN
wrangler secret put SESSION_SECRET

# 3. 部署
wrangler deploy
```

部署完成后打开 `https://你的域名/?setup=你刚设的SETUP_TOKEN`，设置管理员密码即完成初始化（令牌用后失效）。之后直接打开域名，点右上角 ☰ 展开管理面板登录即可。

### 方式二：Cloudflare 控制台手动部署

1. Workers & Pages → 创建 Worker，把 `worker.js` 全部内容粘贴进去部署
2. 存储和数据库 → KV → 创建命名空间，在 Worker 设置里绑定为 `NAV_DATA`
3. Worker 设置 → 变量和密钥，添加 `SETUP_TOKEN` 与 `SESSION_SECRET` 两个密钥
4. 打开 `https://你的域名/?setup=SETUP_TOKEN` 设置管理员密码

## 数据与维护

- 全部数据（分类、书签、设置）是 KV 里的一份 JSON，与代码分离，重新部署不影响数据
- 代码就两个文件：`worker.js`（后端接口 + 前端页面）和 `wrangler.toml`（部署配置）
- 改完代码 `wrangler deploy` 即可，几秒上线

## 站点信息接口

方便其他工具拉取本站名字和图标：

- `GET /api/site-info` → `{"name": "站点名字", "icon": "https://你的域名/favicon.ico", "url": "https://你的域名/"}`
- `GET /favicon.ico` → 当前设置的网站图标（上传图直接返回图片，网址图 302 跳转，未设置返回默认 🧭）

## 说明

- 单管理员模式，适合个人起始页
- 随机壁纸图源为 picsum.photos，可在壁纸区换成任意图片网址并锁定
- 免费计划额度（Workers 请求、KV 读写）个人使用绰绰有余

## License

MIT
