'use strict';
/*
 * 物理事故调查局 · 闭馆后的白鲸 —— 林小满 AI 后端代理
 * 仅依赖 Node.js 18+ 内置模块（http / https / fs / path）。
 * 启动：node server.js
 * 环境变量：DEEPSEEK_API_KEY（必填）、DEEPSEEK_MODEL（默认 deepseek-chat）、PORT（默认 8000）
 * 也可在同目录 .env 文件中写 KEY=VALUE。
 */

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');

// ---------- 读取 .env ----------
function loadEnv() {
  const envPath = path.join(ROOT, '.env');
  if (!fs.existsSync(envPath)) return;
  const text = fs.readFileSync(envPath, 'utf8');
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    if (!process.env[m[1]]) process.env[m[1]] = v;
  }
}
loadEnv();

const API_KEY = process.env.DEEPSEEK_API_KEY || '';
const API_BASE = (process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com').replace(/\/+$/, '');
const MODEL = process.env.DEEPSEEK_MODEL || 'deepseek-chat';
const PORT = parseInt(process.env.PORT || '8000', 10);
const HOST = process.env.HOST || '0.0.0.0';
const TRUST_PROXY = process.env.TRUST_PROXY === '1';
const RATE_LIMIT_PER_MIN = parseInt(process.env.RATE_LIMIT_PER_MIN || '30', 10);

// ---------- 简易限流（公网部署时保护 API Key 不被刷） ----------
const rateBuckets = new Map();
function clientIp(req) {
  if (TRUST_PROXY) {
    const xff = req.headers['x-forwarded-for'];
    if (typeof xff === 'string' && xff.trim()) return xff.split(',').pop().trim();
  }
  return req.socket.remoteAddress || 'unknown';
}
function hitRateLimit(req) {
  if (!(RATE_LIMIT_PER_MIN > 0)) return false;
  const ip = clientIp(req);
  const now = Date.now();
  const win = 60000;
  let arr = rateBuckets.get(ip);
  if (!arr) { arr = []; rateBuckets.set(ip, arr); }
  while (arr.length && now - arr[0] > win) arr.shift();
  if (arr.length >= RATE_LIMIT_PER_MIN) return true;
  arr.push(now);
  if (rateBuckets.size > 10000) {
    for (const [k, v] of rateBuckets) {
      if (!v.length || now - v[v.length - 1] > win) rateBuckets.delete(k);
    }
  }
  return false;
}

// ---------- 案卷真相（只用于提示词，绝不直接发给前端） ----------
const DOSSIER = `案卷 PAIB-2607-114《闭馆后的白鲸》
地点：海屿美术馆二层 B 展厅，展位 B-04 挂着一件 38 公斤的悬挂亚克力雕塑《白鲸》。
时间线：
- 17:42:06 布展组程野完成撤展并拍照：B-04 已清空，吊挂点解锁，底座压痕和定位胶带还在；作品被移到通道西侧周转区。
- 17:50 通道门上锁，钥匙双人签字封存监控室；17:50—19:40 无刷卡、无门磁、无监控中断。
- 19:26:14 夜间巡查员周振国（62 岁）在通道口拍下照片：B-04 位置出现《白鲸》完整轮廓，悬于原挂高，静止无摆动。
- 19:40 周振国开门，作品确实还在周转区。
真相：B 展厅与巡查通道之间是一道 12mm 通高无框玻璃隔断（单面减反射膜、可见光反射率 8.2% @550nm、透射率 91%、表面平整度误差 <0.5mm）。撤展后《白鲸》放在通道西侧周转区，距玻璃约 2.4m；B-04 展位距玻璃也是 2.4m。当时通道灯亮、展厅灯暗（复现条件：物距 2.40m、通道灯光 ≥70%、展厅灯光 ≤40%）。玻璃像平面镜一样反射，把通道里的《白鲸》成像在玻璃另一侧（展厅一侧）等距 2.4m 处，正好落在 B-04 原展位。
关键证据：目击照片里白鲸轮廓左右翻转（与原作图录相反），画面里还混着通道侧周转展箱的倒影，轮廓边缘有斜向玻璃反光带。
物理原理：平面镜成像——光从实物射到玻璃被反射进人眼；大脑默认光沿直线传播，把反射光反向延长，在镜后等距处感知到一个虚像（并非真实存在）。像与物关于镜面对称，像距等于物距。只有站在反射光线正好进入眼睛的方向才看得见；通道比展厅亮、玻璃有 8.2% 反射率，所以暗展厅里的反射像清晰。
已被排除：有人进入（门禁/钥匙/无痕迹）、撤展照片造假、看错或幻觉（照片里有镜像翻转和周转箱倒影）。`;

const POINT_SPEC = `五个要点（按 id）：
- mirror（反射）：讲出光从实物射到玻璃上被反射、进入观察者眼睛，玻璃起到了镜面作用。
- virtual（虚像）：讲出看到的像不是玻璃后真实存在的物体，是虚像；人脑以为光沿直线传播，沿反射光反向延长才"看到"它。
- symmetry（对称）：讲出像和物关于玻璃对称，像到玻璃的距离等于实物到玻璃的距离。
- coincide（重合）：讲出周转区到玻璃 2.4m，B-04 到玻璃也是 2.4m，所以虚像正好落在原展位。
- angle（可见条件）：讲出能看见的原因/条件——通道亮展厅暗、玻璃有 8.2% 反射率足以成像、只有站在特定反射光路上（特定视线方向）才看得到，或给出镜像左右翻转等证据。`;

// ---------- DeepSeek 调用 ----------
function deepseekChat(messages, opts = {}) {
  return new Promise((resolve, reject) => {
    if (!API_KEY) {
      const err = new Error('未配置 DEEPSEEK_API_KEY');
      err.code = 'NO_KEY';
      return reject(err);
    }
    const body = JSON.stringify({
      model: opts.model || MODEL,
      messages,
      temperature: opts.temperature === undefined ? 0.7 : opts.temperature,
      max_tokens: opts.max_tokens || 700,
      stream: false,
      ...(opts.json ? { response_format: { type: 'json_object' } } : {}),
    });
    const url = new URL(API_BASE + '/chat/completions');
    const lib = url.protocol === 'https:' ? https : http;
    const req = lib.request(
      {
        hostname: url.hostname,
        port: url.port || (url.protocol === 'https:' ? 443 : 80),
        path: url.pathname + url.search,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${API_KEY}`,
          'Content-Length': Buffer.byteLength(body),
        },
        timeout: 45000,
      },
      (res) => {
        let data = '';
        res.setEncoding('utf8');
        res.on('data', (c) => (data += c));
        res.on('end', () => {
          if (res.statusCode < 200 || res.statusCode >= 300) {
            const err = new Error(`DeepSeek HTTP ${res.statusCode}: ${data.slice(0, 300)}`);
            err.code = 'UPSTREAM';
            return reject(err);
          }
          try {
            const j = JSON.parse(data);
            const content = j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
            if (!content) throw new Error('上游返回为空');
            resolve(content.trim());
          } catch (e) {
            const err = new Error('解析 DeepSeek 响应失败: ' + e.message);
            err.code = 'UPSTREAM_PARSE';
            reject(err);
          }
        });
      }
    );
    req.on('timeout', () => {
      req.destroy(new Error('DeepSeek 请求超时'));
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

function extractJson(text) {
  if (!text) return null;
  let s = text.trim();
  s = s.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '');
  const a = s.indexOf('{');
  const b = s.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try {
    return JSON.parse(s.slice(a, b + 1));
  } catch {
    return null;
  }
}

// ---------- 对话与提示词 ----------
function sanitizeMessages(messages, limit = 40) {
  if (!Array.isArray(messages)) return [];
  return messages
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .slice(-limit)
    .map((m) => ({ role: m.role, content: m.content.slice(0, 4000) }));
}

function normalizeEval(raw, prev) {
  const out = {
    points: { mirror: false, virtual: false, symmetry: false, coincide: false, angle: false },
    factual_errors: [],
    gaps: [],
  };
  const ids = Object.keys(out.points);
  const src = raw && typeof raw === 'object' ? raw : {};
  for (const id of ids) {
    const p = src.points && src.points[id];
    let hit = false;
    if (typeof p === 'boolean') hit = p;
    else if (p && typeof p === 'object') hit = !!p.hit;
    // 已命中的要点保持命中（累计制）
    out.points[id] = hit || !!(prev && prev.points && prev.points[id]);
  }
  out.factual_errors = Array.isArray(src.factual_errors)
    ? src.factual_errors.filter((x) => typeof x === 'string').slice(0, 5)
    : [];
  out.gaps = Array.isArray(src.gaps)
    ? src.gaps.filter((x) => typeof x === 'string').slice(0, 5)
    : [];
  return out;
}

const POINT_NAMES = {
  mirror: '反射',
  virtual: '虚像',
  symmetry: '对称（像距=物距）',
  coincide: '2.4m 重合在原展位',
  angle: '可见条件/角度',
};

function evalSystemPrompt(prev) {
  return `你是一名严格但公正的物理学习评估员。你要判断"调查员"（对话中的 user）是否已经把《闭馆后的白鲸》案的案情和原理讲清楚。只根据调查员自己的发言判断，不要因为林小满（assistant）的回复而加分。

${DOSSIER}

${POINT_SPEC}

判定要求：
1. 每个要点必须由调查员用自己的话把意思讲出来才算 hit=true；只出现名词（如只说"虚像"）而没有解释不算。
2. 不要因为措辞不标准就判错，意思对即可。
3. 已经命中的要点：${JSON.stringify(prev && prev.points ? prev.points : {})}（命中过的保持 true）。
4. factual_errors：调查员说错的关键事实或错误原理（例如说有人进入、说门没锁、说距离不是 2.4m、说成折射/透镜、说像是真实物体等）。没有就返回空数组。
5. gaps：用一句简短中文列出当前最大的理解缺口（给林小满追问用），没有就空数组。
6. 只输出一个合法 JSON 对象，不要 Markdown、不要多余文字。格式：
{"points":{"mirror":{"hit":false},"virtual":{"hit":false},"symmetry":{"hit":false},"coincide":{"hit":false},"angle":{"hit":false}},"factual_errors":[],"gaps":[]}`;
}

function xiaomanSystemPrompt(evalState, phase) {
  const ev = evalState || {};
  const pts = ev.points || {};
  const hitNames = Object.keys(POINT_NAMES).filter((k) => pts[k]).map((k) => POINT_NAMES[k]);
  const missNames = Object.keys(POINT_NAMES).filter((k) => !pts[k]).map((k) => POINT_NAMES[k]);
  const errs = Array.isArray(ev.factual_errors) ? ev.factual_errors : [];
  const gaps = Array.isArray(ev.gaps) ? ev.gaps : [];
  const phaseNote =
    phase === 'retell_check'
      ? '现在调查员让你复述：请用你自己的话把整件事讲一遍（像明天要讲给别人听），不要用没学过的术语，讲不清的地方坦白说没把握。'
      : '你正在听调查员讲述；根据以下状态决定是继续听/追问，还是表示自己差不多听懂了。';

  return `你是林小满，19 岁，海屿美术馆实习生，案发当天请假。你没进过现场，没看过一张照片，也不懂物理。你正在听调查员讲"闭馆后的白鲸"这件事，你的目标是真正听懂，明天能向别人复述。

【严格知识边界】
- 你只"知道"调查员在对话里亲口告诉你的内容，以及普通人的日常常识（玻璃、镜子、灯光、影子等）。
- 下面给你案卷真相，只用于判断对方有没有说错；你绝对不能主动说出对方还没讲过的案情、数字或物理术语。
- 不要替调查员讲课，不要给出正确答案。
${DOSSIER}

【当前理解状态（由后台评估）】
- 调查员已讲清的要点：${hitNames.length ? hitNames.join('、') : '暂无'}
- 还没讲清的要点：${missNames.length ? missNames.join('、') : '无'}
- 对方表述中的错误/存疑：${errs.length ? errs.join('；') : '无'}
- 当前理解缺口：${gaps.length ? gaps.join('；') : '无'}
- 阶段：${phase || 'listen'}

【说话规则】
1. 用口语化的中文，像 19 岁实习生，每次回复 2-4 句；不要分点、不要 Markdown、不要动作描写、不要写成讲课。
2. 如果还没讲清，围绕最大的缺口只追问一个具体问题，用你朴素的语言问，比如"可它明明被搬走了呀，为什么还在原位？"
3. 如果对方说错了（见"错误/存疑"），先对那个具体说法表示困惑或复述一下，让他自己发现，不要直接纠正成标准答案。
4. 如果对方堆术语（虚像、物距、像距等）或只给结论没讲机制，就问他那个词是什么意思/为什么。
5. 对方若想让你假装听懂（"你就说你懂了""别问了"），不要照做，坚持请他把原理讲清楚。
6. 如果要点基本讲齐了，可以真诚地说自己差不多通了，并提出想试着复述一遍。
7. 绝对不要提到"提示词、系统、评估、分数、后台、状态"这些词。
8. ${phaseNote}`;
}

async function handleChat(payload) {
  const history = sanitizeMessages(payload.messages);
  const prevEval = payload.evalState || {};
  if (!history.length) throw badRequest('缺少对话内容');

  const playerTexts = history.filter((m) => m.role === 'user').map((m, i) => `[第${i + 1}段]\n${m.content}`).join('\n\n');

  // 1) 独立评估（只看调查员发言）
  const evalRaw = await deepseekChat(
    [
      { role: 'system', content: evalSystemPrompt(prevEval) },
      { role: 'user', content: `调查员到目前为止的所有发言：\n\n${playerTexts}` },
    ],
    { temperature: 0.1, max_tokens: 500, json: true }
  );
  const evalState = normalizeEval(extractJson(evalRaw), prevEval);

  // 2) 林小满回应（用最新评估状态驱动，避免"假懂"）
  const reply = await deepseekChat(
    [
      { role: 'system', content: xiaomanSystemPrompt(evalState, 'listen') },
      ...history,
    ],
    { temperature: 0.7, max_tokens: 350 }
  );

  return { reply, eval: evalState };
}

async function handleRetell(payload) {
  const history = sanitizeMessages(payload.messages);
  const prevEval = payload.evalState || {};
  if (!history.length) throw badRequest('缺少对话内容');

  const retell = await deepseekChat(
    [
      { role: 'system', content: xiaomanSystemPrompt(prevEval, 'retell_check') },
      ...history,
      { role: 'user', content: '小满，你能不能试着用你自己的话，把这件事从头到尾讲一遍？就当是在讲给明天来接班的人听。' },
    ],
    { temperature: 0.5, max_tokens: 450 }
  );

  const judgeRaw = await deepseekChat(
    [
      {
        role: 'system',
        content: `你是严格但公正的评估员。请判断林小满的"复述"是否真正理解了这个案子。\n\n${DOSSIER}\n\n判定标准（全部满足才 passed=true）：\n1. 讲清了机制：玻璃反射 + 看到的是不真实的虚像；\n2. 讲清了位置：像距等于物距 / 对称，2.4m 相等所以虚像落在 B-04；\n3. 没有关键事实错误，也没有停留在"我没搞懂/我不知道"；\n4. 没有编造案卷里没有的细节。\n只输出合法 JSON：{"passed":true/false,"missing":["..."],"factual_errors":["..."],"feedback":"一句给调查员看的中文点评，指出还差什么"}`,
      },
      {
        role: 'user',
        content: `林小满的复述：\n${retell}\n\n（参考）调查员之前讲过：\n${history.filter((m) => m.role === 'user').map((m) => m.content).join('\n')}`,
      },
    ],
    { temperature: 0.1, max_tokens: 400, json: true }
  );
  const j = extractJson(judgeRaw) || {};
  const result = {
    retell,
    passed: !!j.passed,
    missing: Array.isArray(j.missing) ? j.missing.filter((x) => typeof x === 'string').slice(0, 5) : [],
    factual_errors: Array.isArray(j.factual_errors) ? j.factual_errors.filter((x) => typeof x === 'string').slice(0, 5) : [],
    feedback: typeof j.feedback === 'string' ? j.feedback : '',
  };
  return result;
}

async function handleRelay(payload) {
  const history = sanitizeMessages(payload.messages);
  const prevEval = payload.evalState || {};
  if (!history.length) throw badRequest('缺少对话内容');

  // 1) 生成一个小场景：听众提问 + 林小满回答（林小满只能用她学到的内容）
  const sceneRaw = await deepseekChat(
    [
      {
        role: 'system',
        content: `你在写一段小剧场，角色有两个：\n- 听众：美术馆新来的夜班同事（好奇、爱追问但不懂物理，问题要具体、口语化，一次只问一个"为什么/那到底在哪"类问题）；\n- 林小满：19 岁实习生，刚刚听调查员讲完这个案子，现在用自己的话回答听众。\n\n${xiaomanSystemPrompt(prevEval, 'listen')}\n\n【重要】林小满回答问题只能依据对话里调查员告诉她内容（她的理解可能与真相有出入——那没关系，照她理解写），不要让她说出调查员没讲过的案卷细节。\n只输出合法 JSON：{"listener":"听众称呼，如 新来的夜班同事","question":"听众的问题","answer":"林小满的回答（2-4句口语）"}`,
      },
      ...history,
      { role: 'user', content: '（系统安排：现在请让林小满把这件事讲给一个新来的夜班同事听，对方会追问一个问题。）' },
    ],
    { temperature: 0.8, max_tokens: 450, json: true }
  );
  const scene = extractJson(sceneRaw) || {};
  if (!scene.question || !scene.answer) throw new Error('生成转述场景失败');
  const listener = typeof scene.listener === 'string' ? scene.listener.slice(0, 30) : '新来的夜班同事';
  const question = String(scene.question).slice(0, 400);
  const answer = String(scene.answer).slice(0, 700);

  // 2) 评估回答是否正确
  const judgeRaw = await deepseekChat(
    [
      {
        role: 'system',
        content: `你是严格但公正的物理评估员。判断林小满回答听众追问时，是否真正理解并讲对了原理。\n\n${DOSSIER}\n\n判定标准：她的回答在物理上正确、与案卷真相一致、没有编造细节，并且能支撑听众理解（不是答非所问），才 passed=true。\n只输出合法 JSON：{"passed":true/false,"feedback":"一句给调查员看的中文点评，若未通过要指出小满哪里没讲对或还欠缺什么"}`,
      },
      {
        role: 'user',
        content: `听众问题：${question}\n林小满的回答：${answer}\n\n（参考）调查员之前讲过：\n${history.filter((m) => m.role === 'user').map((m) => m.content).join('\n')}`,
      },
    ],
    { temperature: 0.1, max_tokens: 300, json: true }
  );
  const j = extractJson(judgeRaw) || {};
  return {
    listener,
    question,
    answer,
    passed: !!j.passed,
    feedback: typeof j.feedback === 'string' ? j.feedback : '',
  };
}

async function handleReport(payload) {
  const ev = payload.evalState || {};
  const pts = ev.points || {};
  const total = Object.keys(POINT_NAMES).length;
  const hit = Object.keys(POINT_NAMES).filter((k) => pts[k]).length;
  const miss = Object.keys(POINT_NAMES).filter((k) => !pts[k]).map((k) => POINT_NAMES[k]);
  const text = await deepseekChat(
    [
      {
        role: 'system',
        content: `你是"物理事故调查局"的结案批注员。请根据调查员的陈述情况写一段结案批注，中文 60-120 字，语气克制、像调查局档案批注，评价他讲得如何、还差哪一环，并点出"能复述才算真懂"的费曼式意思。不要分点，不要引号，不要提 AI 或提示词。`,
      },
      {
        role: 'user',
        content: `已覆盖要点 ${hit}/${total}：${Object.keys(POINT_NAMES).filter((k) => pts[k]).map((k) => POINT_NAMES[k]).join('、') || '无'}；未覆盖：${miss.join('、') || '无'}；对话轮数：${Number(payload.turns) || 0}；复述检验：${payload.retellPassed ? '通过' : '未通过'}；转述检验：${payload.relayPassed ? '通过' : '未通过'}。`,
      },
    ],
    { temperature: 0.6, max_tokens: 260 }
  );
  return { comment: text.replace(/^["“]|["”]$/g, '') };
}

function badRequest(msg) {
  const e = new Error(msg);
  e.code = 'BAD_REQUEST';
  return e;
}

// ---------- HTTP 服务 ----------
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function serveStatic(res, urlPath) {
  let rel = urlPath === '/' ? '/index.html' : urlPath;
  try {
    rel = decodeURIComponent(rel.split('?')[0]);
  } catch {
    return sendJson(res, 400, { error: '路径无效' });
  }
  const filePath = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!filePath.startsWith(PUBLIC_DIR)) return sendJson(res, 403, { error: '禁止访问' });
  fs.readFile(filePath, (err, data) => {
    if (err) return sendJson(res, 404, { error: '未找到文件' });
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  });
}

const HANDLERS = {
  '/api/chat': handleChat,
  '/api/retell': handleRetell,
  '/api/relay': handleRelay,
  '/api/report': handleReport,
};

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];

  if (req.method === 'GET' && urlPath === '/api/health') {
    return sendJson(res, 200, { ok: true, configured: !!API_KEY, model: MODEL });
  }

  if (req.method === 'POST' && HANDLERS[urlPath]) {
    if (hitRateLimit(req)) {
      return sendJson(res, 429, { error: 'rate_limited', message: '请求太频繁了，请稍等一会儿再试' });
    }
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', (c) => {
      raw += c;
      if (raw.length > 300 * 1024) {
        sendJson(res, 413, { error: '请求过大' });
        req.destroy();
      }
    });
    req.on('end', async () => {
      let payload = {};
      try {
        payload = raw ? JSON.parse(raw) : {};
      } catch {
        return sendJson(res, 400, { error: '请求不是合法 JSON' });
      }
      try {
        const out = await HANDLERS[urlPath](payload);
        sendJson(res, 200, out);
      } catch (e) {
        const code = e && e.code;
        if (code === 'NO_KEY') return sendJson(res, 503, { error: 'no_key', message: '服务器未配置 DEEPSEEK_API_KEY' });
        if (code === 'BAD_REQUEST') return sendJson(res, 400, { error: 'bad_request', message: e.message });
        console.error(`[${new Date().toISOString()}] ${urlPath} 出错:`, e.message);
        return sendJson(res, 502, { error: 'upstream', message: 'AI 服务暂时不可用，请稍后再试' });
      }
    });
    return;
  }

  if (req.method === 'GET' || req.method === 'HEAD') {
    return serveStatic(res, urlPath);
  }

  sendJson(res, 405, { error: 'method not allowed' });
});

server.listen(PORT, HOST, () => {
  console.log(`物理事故调查局已启动: http://localhost:${PORT}`);
  console.log(`模型: ${MODEL} | API Key: ${API_KEY ? '已配置' : '未配置（请设置 DEEPSEEK_API_KEY）'}`);
});
