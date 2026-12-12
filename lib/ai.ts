import type { Source } from "./types";

/**
 * 联网大模型适配层
 * ------------------------------------------------------------
 * AI_PROVIDER 可选：
 *   qwen    （默认）阿里云百炼 DashScope · OpenAI 兼容 Responses API + web_search 工具
 *   openai  OpenAI Responses API + web_search 工具
 *   responses  任意兼容 OpenAI Responses API + web_search 的服务（需配置 AI_BASE_URL）
 *   gemini  Google Gemini + google_search Grounding
 *   mock    无需 Key 的演示数据（仅用于本地调 UI）
 */

export type ProviderKind = "responses" | "gemini" | "mock";

export type AiConfig = {
  provider: string;
  kind: ProviderKind;
  apiKey: string;
  baseUrl: string;
  model: string;
  timeoutMs: number;
};

const PRESETS: Record<string, { kind: ProviderKind; baseUrl: string; model: string }> = {
  qwen: {
    kind: "responses",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    model: "qwen3.6-plus",
  },
  openai: { kind: "responses", baseUrl: "https://api.openai.com/v1", model: "gpt-5-mini" },
  responses: {
    kind: "responses",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    model: "qwen3.6-plus",
  },
  gemini: {
    kind: "gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    model: "gemini-3.5-flash-lite",
  },
  mock: { kind: "mock", baseUrl: "", model: "demo" },
};

export type AiUserOverride = {
  provider?: string;
  apiKey?: string;
  model?: string;
  baseUrl?: string;
};

export function allowUserKey(): boolean {
  return (process.env.ALLOW_USER_API_KEY || "true").trim().toLowerCase() !== "false";
}

export function getAiConfig(override?: AiUserOverride): AiConfig {
  const useOverride = allowUserKey() && !!override?.apiKey?.trim();
  let provider = (useOverride && override?.provider ? override.provider : process.env.AI_PROVIDER || "qwen")
    .trim()
    .toLowerCase();
  if (provider === "dashscope") provider = "qwen";
  const preset = PRESETS[provider] ?? PRESETS.qwen;
  const rawBase = (useOverride && override?.baseUrl ? override.baseUrl : process.env.AI_BASE_URL || preset.baseUrl).trim();
  // BYOK 自定义地址仅允许 https，防止内网 SSRF
  const safeBase = useOverride && override?.baseUrl && !/^https:\/\//i.test(rawBase) ? preset.baseUrl : rawBase;
  return {
    provider: PRESETS[provider] ? provider : "qwen",
    kind: useOverride && provider === "mock" ? "mock" : preset.kind,
    apiKey: (useOverride ? override!.apiKey! : process.env.AI_API_KEY || "").trim(),
    baseUrl: safeBase.replace(/\/+$/, ""),
    model: (useOverride && override?.model ? override.model : process.env.AI_MODEL || preset.model).trim(),
    timeoutMs: Number(process.env.AI_TIMEOUT_MS) || 150_000,
  };
}

export type AiHooks = {
  onSearch: (query: string) => void;
  onStatus: (text: string) => void;
};

export type AiOutput = { text: string; sources: Source[] };

export type AiInput = { system: string; user: string; city?: string; keyword?: string };

export async function runAi(cfg: AiConfig, input: AiInput, hooks: AiHooks, signal: AbortSignal): Promise<AiOutput> {
  if (cfg.kind === "mock") return runMock(input, hooks, signal);
  if (!cfg.apiKey) {
    throw new Error("服务端未配置 AI_API_KEY，请在 .env.local 中填写后重启（或设置 AI_PROVIDER=mock 体验演示数据）。");
  }
  const timeout = AbortSignal.timeout(cfg.timeoutMs);
  const merged = AbortSignal.any([signal, timeout]);
  try {
    if (cfg.kind === "gemini") return await runGemini(cfg, input, hooks, merged);
    return await runResponses(cfg, input, hooks, merged);
  } catch (err) {
    if (timeout.aborted) throw new Error("AI 检索超时，请稍后重试或缩小范围。");
    throw err;
  }
}

/* ------------------------------------------------------------------ */
/* Source collector                                                    */
/* ------------------------------------------------------------------ */

class Sources {
  private map = new Map<string, Source>();
  add(url?: unknown, title?: unknown) {
    if (typeof url !== "string" || !/^https?:\/\//.test(url)) return;
    const prev = this.map.get(url);
    const t = typeof title === "string" && title.trim() ? title.trim() : prev?.title;
    let fallback = url;
    try {
      fallback = new URL(url).hostname.replace(/^www\./, "");
    } catch {}
    this.map.set(url, { url, title: t || fallback });
  }
  list(): Source[] {
    return [...this.map.values()].slice(0, 24);
  }
}

/* ------------------------------------------------------------------ */
/* OpenAI-compatible Responses API (DashScope / OpenAI)                */
/* ------------------------------------------------------------------ */

type AnyObj = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

async function* readSSE(body: ReadableStream<Uint8Array>): AsyncGenerator<AnyObj> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let idx: number;
    while ((idx = buf.search(/\r?\n\r?\n/)) !== -1) {
      const block = buf.slice(0, idx);
      buf = buf.slice(idx).replace(/^\r?\n\r?\n/, "");
      const data = block
        .split(/\r?\n/)
        .filter((l) => l.startsWith("data:"))
        .map((l) => l.slice(5).trimStart())
        .join("\n");
      if (!data || data === "[DONE]") continue;
      try {
        yield JSON.parse(data);
      } catch {
        /* ignore keep-alive / malformed chunk */
      }
    }
  }
}

function collectFromResponse(resp: AnyObj, sources: Sources, onQuery: (q: string) => void): string {
  let text = "";
  for (const item of resp?.output ?? []) {
    if (item?.type === "web_search_call") {
      collectSearchItem(item, sources, onQuery);
    } else if (item?.type === "message") {
      for (const c of item.content ?? []) {
        if (c?.type === "output_text" && typeof c.text === "string") {
          text += c.text;
          for (const a of c.annotations ?? []) sources.add(a?.url, a?.title);
        }
      }
    }
  }
  return text;
}

function collectSearchItem(item: AnyObj, sources: Sources, onQuery: (q: string) => void) {
  const action = item?.action ?? {};
  const queries: unknown[] = Array.isArray(action.queries) ? action.queries : action.query ? [action.query] : [];
  queries.forEach((q) => typeof q === "string" && onQuery(q));
  for (const s of action.sources ?? []) sources.add(s?.url, s?.title);
}

async function runResponses(cfg: AiConfig, input: AiInput, hooks: AiHooks, signal: AbortSignal): Promise<AiOutput> {
  const isOpenAI = /api\.openai\.com/.test(cfg.baseUrl);
  const tool: AnyObj = { type: "web_search" };
  if (isOpenAI) {
    tool.search_context_size = "high";
    if (input.city) tool.user_location = { type: "approximate", country: "CN", city: input.city };
  }

  const body: AnyObj = {
    model: cfg.model,
    input: [
      { role: "system", content: input.system },
      { role: "user", content: input.user },
    ],
    tools: [tool],
    stream: true,
  };
  if (isOpenAI) body.include = ["web_search_call.action.sources"];

  hooks.onStatus("正在连接联网大模型…");
  const res = await fetch(`${cfg.baseUrl}/responses`, {
    method: "POST",
    headers: { Authorization: `Bearer ${cfg.apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok || !res.body) {
    const detail = (await res.text().catch(() => "")).slice(0, 400);
    throw new Error(`AI 接口返回 ${res.status}：${detail || res.statusText}`);
  }

  const sources = new Sources();
  const seenQueries = new Set<string>();
  const onQuery = (q: string) => {
    const k = q.trim();
    if (!k || seenQueries.has(k)) return;
    seenQueries.add(k);
    hooks.onSearch(k);
  };

  // 非流式兜底：部分兼容服务会忽略 stream 参数
  if ((res.headers.get("content-type") || "").includes("application/json")) {
    const json = (await res.json()) as AnyObj;
    return { text: collectFromResponse(json, sources, onQuery), sources: sources.list() };
  }

  let text = "";
  let finalText = "";
  let writingAnnounced = false;

  for await (const evt of readSSE(res.body)) {
    switch (evt.type) {
      case "response.web_search_call.in_progress":
      case "response.web_search_call.searching":
        hooks.onStatus("正在联网检索点评、高德与小红书口碑…");
        break;
      case "response.output_item.done":
      case "response.output_item.added":
        if (evt.item?.type === "web_search_call") collectSearchItem(evt.item, sources, onQuery);
        break;
      case "response.output_text.delta":
        if (!writingAnnounced) {
          writingAnnounced = true;
          hooks.onStatus("交叉比对完成，正在整理推荐清单…");
        }
        text += evt.delta ?? "";
        break;
      case "response.output_text.annotation.added":
        sources.add(evt.annotation?.url, evt.annotation?.title);
        break;
      case "response.completed":
      case "response.incomplete":
        finalText = collectFromResponse(evt.response, sources, onQuery);
        break;
      case "response.failed":
        throw new Error(`AI 生成失败：${evt.response?.error?.message ?? "未知错误"}`);
      case "error":
        throw new Error(`AI 接口错误：${evt.message ?? evt.error?.message ?? "未知错误"}`);
    }
  }
  return { text: finalText || text, sources: sources.list() };
}

/* ------------------------------------------------------------------ */
/* Google Gemini + google_search grounding                             */
/* ------------------------------------------------------------------ */

async function callGeminiOnce(
  cfg: AiConfig,
  input: AiInput,
  withSearch: boolean,
  signal: AbortSignal,
): Promise<{ ok: boolean; status: number; statusText: string; json?: AnyObj; detail?: string }> {
  const body: AnyObj = {
    systemInstruction: { parts: [{ text: input.system }] },
    contents: [{ role: "user", parts: [{ text: input.user }] }],
  };
  if (withSearch) body.tools = [{ google_search: {} }];
  const res = await fetch(`${cfg.baseUrl}/models/${encodeURIComponent(cfg.model)}:generateContent`, {
    method: "POST",
    headers: { "x-goog-api-key": cfg.apiKey, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) {
    const detail = (await res.text().catch(() => "")).slice(0, 500);
    return { ok: false, status: res.status, statusText: res.statusText, detail };
  }
  return { ok: true, status: res.status, statusText: res.statusText, json: (await res.json()) as AnyObj };
}

async function runGemini(cfg: AiConfig, input: AiInput, hooks: AiHooks, signal: AbortSignal): Promise<AiOutput> {
  hooks.onStatus("Gemini 正在使用 Google 搜索检索口碑…");
  let res = await callGeminiOnce(cfg, input, true, signal);

  // 若免费版 Key 未开通 Search Grounding 配额，自动降级为纯模型推理避免报错不可用
  if (!res.ok && [400, 403, 429].includes(res.status) && /search|ground|billing|quota|limit|tier/i.test(res.detail || "")) {
    hooks.onStatus("当前 Gemini Key 未开通实时搜索配额，改用模型口碑知识库筛选…");
    res = await callGeminiOnce(cfg, input, false, signal);
  }

  if (!res.ok || !res.json) {
    throw new Error(`Gemini 接口返回 ${res.status}：${res.detail || res.statusText}`);
  }
  const cand = res.json.candidates?.[0] ?? {};
  const parts = (cand.content?.parts ?? []) as AnyObj[];
  const answerParts = parts.filter((p) => !p.thought && typeof p.text === "string");
  const text = (answerParts.length ? answerParts : parts).map((p) => p.text ?? "").join("");
  const meta = cand.groundingMetadata ?? {};
  for (const q of meta.webSearchQueries ?? []) hooks.onSearch(String(q));
  const sources = new Sources();
  for (const c of meta.groundingChunks ?? []) sources.add(c?.web?.uri, c?.web?.title);
  hooks.onStatus("交叉比对完成，正在整理推荐清单…");
  return { text, sources: sources.list() };
}

/* ------------------------------------------------------------------ */
/* Mock（演示数据，不调用任何外部服务）                                  */
/* ------------------------------------------------------------------ */

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => {
      clearTimeout(t);
      reject(new Error("aborted"));
    });
  });

async function runMock(input: AiInput, hooks: AiHooks, signal: AbortSignal): Promise<AiOutput> {
  const area = input.city || "附近";
  const kw = input.keyword?.trim();
  const scope = kw ? `${area} ${kw}` : area;
  hooks.onStatus(kw ? `演示模式：围绕「${kw}」分析多平台真实点评…` : "演示模式：模拟全平台联网检索与点评分析…");
  const queries = [
    `${scope} 大众点评 必吃榜 真实点评`,
    `${scope} 高德扫街榜 高分餐厅`,
    `${scope} 美团 好评率 复购老店`,
    `${scope} 小红书 抖音 本地人实测 避雷`,
    `${scope} 米其林 必比登 老字号`,
  ];
  for (const q of queries) {
    await sleep(500, signal);
    hooks.onSearch(q);
  }
  await sleep(450, signal);
  hooks.onStatus("AI 已完成多平台文字点评交叉分析，正在整理最值得去的清单…");
  await sleep(400, signal);
  const demo = [
    {
      name: kw ? `【演示】${kw} · 老街坊口碑店（总店）` : "【演示】老街坊家常菜（总店）",
      category: kw ? `${kw} · 本地必吃老店` : "本地必吃 · 二十年老店",
      rating_summary: kw
        ? `演示数据（AI 综合点评分析）：围绕「${kw}」对比大众点评（4.7 分必吃榜）、高德（4.7 分）、美团（好评率 97%）与小红书实探帖，食客普遍肯定其食材新鲜、现做锅气足、无刷好评与打卡送菜现象；午市 12 点左右需略微等位。`
        : "演示数据：大众点评 4.7 分、连续三年必吃榜；高德扫街榜 4.7 分；美团好评率 97%。小红书与抖音本地食客复购极高，评价集中在「锅气足」「分量实在」，无营销打卡水分。",
      must_order: ["招牌红烧肉", "葱油鸡", "时蔬小炒"],
      avg_price: "¥78/人",
      distance_or_area: "步行约 6 分钟",
      address: "演示路 18 号（仅为示例地址）",
      platforms: ["大众点评", "高德地图", "美团", "小红书"],
    },
    {
      name: "【演示】阿婆手工面馆",
      category: "地道小吃 · 必比登风格",
      rating_summary:
        "演示数据：大众点评面馆好评榜第 2（4.6 分）；高德 4.6 分；美团本地复购榜前列。小红书土著称「十年味道没变」，早 7 点开门，午市需排队 10 分钟左右。",
      must_order: ["腰花面", "大排面", "手工馄饨"],
      avg_price: "¥32/人",
      distance_or_area: "步行约 8 分钟",
      address: "演示街 6 号（仅为示例地址）",
      platforms: ["大众点评", "高德地图", "美团", "小红书"],
    },
    {
      name: "【演示】炭火烧烤研究所",
      category: "烧烤 · 夜宵口碑店",
      rating_summary:
        "演示数据：大众点评夜宵榜 4.6 分；高德 4.5 分；抖音心动餐厅实测高口碑。营业至凌晨 2 点，羊肉串与烤馒头片好评率极高，避开了纯网红装修烧烤店。",
      must_order: ["羊肉大串", "烤馒头片", "烤韭菜"],
      avg_price: "¥95/人",
      distance_or_area: "步行约 10 分钟",
      address: "演示大道 101 号（仅为示例地址）",
      platforms: ["大众点评", "高德地图", "抖音", "美团"],
    },
    {
      name: "【演示】慢烘咖啡实验室",
      category: "精品咖啡 · 甜品",
      rating_summary:
        "演示数据：大众点评咖啡厅好评榜 4.8 分；高德 4.7 分。自家烘焙豆，小红书笔记以「豆子好」「巴斯克稳定」为主而非拍照打卡，周末下午座位紧张。",
      must_order: ["手冲耶加雪菲", "巴斯克蛋糕"],
      avg_price: "¥45/人",
      distance_or_area: "步行约 9 分钟",
      address: "演示里 3 号（仅为示例地址）",
      platforms: ["大众点评", "高德地图", "小红书"],
    },
    {
      name: "【演示】川味小厨（老城店）",
      category: "川菜 · 重口味老店",
      rating_summary:
        "演示数据：大众点评川菜热门榜 4.6 分；高德 4.6 分；美团回头客占比超 45%。老板为四川人，辣度可选，本地人评价「辣得香不辣得燥」，性价比在商圈内排名前列。",
      must_order: ["水煮牛肉", "辣子鸡", "蒜泥白肉"],
      avg_price: "¥88/人",
      distance_or_area: "步行约 13 分钟",
      address: "演示东路 55 号（仅为示例地址）",
      platforms: ["大众点评", "高德地图", "美团", "小红书"],
    },
    {
      name: "【演示】德兴顺老字号（核心店）",
      category: "本地必吃 · 非遗老字号",
      rating_summary:
        "演示数据：大众点评必吃榜 4.7 分；高德指南推荐 4.7 分；携程美食林与本地老字号名录双收录。明厨现炒拒绝预制菜，是外地访客与本地长辈都认可的代表性馆子。",
      must_order: ["传统招牌头菜", "古法熏鱼", "时令汤煲"],
      avg_price: "¥115/人",
      distance_or_area: "步行约 11 分钟",
      address: "演示中路 88 号（仅为示例地址）",
      platforms: ["大众点评", "高德地图", "美团", "携程美食林"],
    },
  ];
  return {
    text: JSON.stringify(demo),
    sources: [
      { title: "大众点评 必吃榜 / 黑珍珠（示例）", url: "https://www.dianping.com/" },
      { title: "高德地图 高德扫街榜（示例）", url: "https://www.amap.com/" },
      { title: "美团 美食高分榜（示例）", url: "https://www.meituan.com/" },
      { title: "小红书 本地口碑（示例）", url: "https://www.xiaohongshu.com/" },
      { title: "抖音生活服务 心动餐厅（示例）", url: "https://www.douyin.com/" },
    ],
  };
}
