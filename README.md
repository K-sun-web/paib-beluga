---
title: 闭馆后的白鲸 · AI 林小满
emoji: 🐋
colorFrom: blue
colorTo: indigo
sdk: docker
app_port: 8000
pinned: false
---

# 物理事故调查局 · 闭馆后的白鲸（AI 林小满版）

在原有单文件网页游戏的基础上，把第五阶段"结案陈述"里的 NPC **林小满** 接入了 DeepSeek：她不再是关键词匹配的固定回复，而是会真实倾听、追问、复述、转述的 AI 角色。

## 目录结构

```
paib-beluga/
├── server.js          # Node.js 后端代理（零第三方依赖，Node 18+），负责藏 Key、调 DeepSeek、评估
├── public/
│   └── index.html     # 游戏本体（原文件 + AI 接入改造）
├── .env.example       # 环境变量示例
├── .gitignore
└── README.md
```

## 快速开始

1. 确认已安装 Node.js 18+（本机 `node --version` 为 v26）。
2. 在项目目录创建 `.env`：

   ```
   DEEPSEEK_API_KEY=你的_deepseek_api_key
   ```

   （也可以直接设置同名系统环境变量，`.env` 优先级更低。）
3. 启动：

   ```bash
   node server.js
   ```

4. 浏览器打开 `http://localhost:8000` 即可游玩。
   - 没配 Key 也能玩：页面会自动回退到原来的规则模式（关键词判分），只是没有主角 AI 对话。

## 发给别人用

- **同一局域网**：你的电脑启动 `node server.js`，把 `http://你的局域网IP:8000` 发给对方（默认监听 `0.0.0.0`）。
- **公网部署**：把整个目录放到任意支持 Node.js 的服务器/容器，设置环境变量 `DEEPSEEK_API_KEY` 后 `node server.js` 即可。API Key 只存在服务端，前端页面拿不到。
- 如果想控制用量，可在反向代理（Nginx/Caddy）层做限流。

## 公网部署（让任何网络下的人都能访问）

本项目已带 `Dockerfile` 与 `render.yaml`，可部署到任意支持 Node.js 或 Docker 的云平台。API Key 只配在服务端环境变量里。

### 方式一：Render（最简单，免费档）

1. 把本目录推到 GitHub 仓库（`.env` 已在 `.gitignore` 中，不会被上传）。
2. 打开 https://dashboard.render.com → New → Blueprint，选择该仓库，Render 会读取 `render.yaml`。
3. 按提示填写 `DEEPSEEK_API_KEY`（sync:false 的变量不会写进仓库），Apply 后等待构建完成。
4. 拿到 `https://<服务名>.onrender.com` 地址，发给任何人都能打开。
   - 免费档闲置约 15 分钟会休眠，首次访问需要等几十秒唤醒。

### 方式二：Railway / Fly.io / 任意 VPS（Docker）

- 设置环境变量 `DEEPSEEK_API_KEY=...`，平台会自动注入 `PORT`，服务已监听 `0.0.0.0`。
- 直接用仓库里的 `Dockerfile` 构建镜像：`docker build -t paib-beluga . && docker run -p 8000:8000 -e DEEPSEEK_API_KEY=... paib-beluga`
- VPS 上建议前面挂 Nginx/Caddy 做 HTTPS，并设 `TRUST_PROXY=1`。

### 方式三：Hugging Face Spaces（免费、无需绑卡）

1. 在 https://huggingface.co/new-space 新建 Space，SDK 选 **Docker**、模板选 Blank、硬件选免费的 CPU basic。
2. 把本仓库推送到该 Space 的 git 地址（`https://huggingface.co/spaces/<用户名>/<Space名>`）。
3. 在 Space 的 **Settings → Variables and secrets** 里添加 secret：`DEEPSEEK_API_KEY=...`；变量 `TRUST_PROXY=1`、`RATE_LIMIT_PER_MIN=30`。
4. Space 自动构建完成后，访问 `https://<用户名>-<Space名>.hf.space`。端口由 `README.md` 顶部的 `app_port: 8000` 指定。

### 公网防护

- `server.js` 内置按 IP 限流：默认每分钟 30 次 API 请求（`RATE_LIMIT_PER_MIN` 可调，设 0 关闭），超出返回 429，防止 API Key 被刷。
- 在 CDN/反代后面运行时设 `TRUST_PROXY=1`，限流会按 `X-Forwarded-For` 的第一跳识别真实访客。

### 临时分享（电脑需开着）

- 本机 `node server.js` 后用内网穿透工具（如 `cloudflared tunnel --url http://localhost:8000`）会得到一个临时 `https://*.trycloudflare.com` 地址；电脑休眠或关掉即失效，适合临时演示。

## AI 角色工作方式

- 每次玩家发言，后端做两件事：
  1. **独立评估**（temperature 0.1）：只看调查员说过的话，按语义判断 5 个核心要点（反射 / 虚像 / 对称 / 2.4m 重合 / 可见条件）是否讲清，并记录事实错误和理解缺口；
  2. **林小满回应**（temperature 0.7）：按评估状态决定继续追问还是表示听懂，不会因为玩家堆术语或说"你懂了"就假装理解。
- 结案三关：
  1. 讲清至少 4/5 个要点；
  2. **让她复述一遍**（至少 3 个要点后解锁）——她用自己的话重讲，评估器判断是否真正理解；
  3. **让她讲给第三个人听**（复述通过后解锁）——新来的夜班同事追问，她回答正确才算通过。
- 三关都过后才能"申请结案"，结案批注由 AI 根据实际表现生成。

## 接口（如想二次开发）

- `GET /api/health` → `{ok, configured, model}`
- `POST /api/chat` `{messages, evalState}` → `{reply, eval}`
- `POST /api/retell` `{messages, evalState}` → `{retell, passed, missing, factual_errors, feedback}`
- `POST /api/relay` `{messages, evalState}` → `{listener, question, answer, passed, feedback}`
- `POST /api/report` `{evalState, turns, retellPassed, relayPassed}` → `{comment}`

## 说明

- 原文件保留在 `C:\Users\Kevin\Documents\miaoda-code-paib-beluga.html.html`（只读），本项目是副本改造，未改动原文件。
- 单次对话约产生 2 次 DeepSeek 调用（复述 2 次、转述 2 次），使用 `deepseek-chat` 成本很低。
