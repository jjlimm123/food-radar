import { getAiConfig, runAi } from "@/lib/ai";
import { extractJsonArray } from "@/lib/parse";
import { DEFAULT_KEYWORD_HINTS, matchRegionalProfile } from "@/lib/regional";
import { TAGS, type Option } from "@/lib/options";
import { getCached, setCached } from "@/lib/ratelimit";

export const maxDuration = 30;

type LocalTagsPayload = {
  region: string;
  source: "preset" | "ai" | "default";
  tags: Option[];
  keywordHints: string[];
};

const SYSTEM = `你是一位熟悉中国各大点评平台（大众点评、高德地图、美团、小红书）的本地美食编辑。
根据用户给出的城市/地区，结合该地区在大众点评热榜、小红书本地探店、高德扫街榜中最具代表性的当地特色美食分类，返回最能帮食客做决策的 5 个地域特色标签和 5 个快捷搜索词。
只输出一个 JSON 对象，不要 Markdown 代码块或任何解释。格式如下：
{"tags":[{"label":"标签名(2-6字)","hint":"一句话说明这类地道美食代表菜与选店标准"}],"keywordHints":["词1","词2","词3","词4","词5"]}`;

function cleanText(v: unknown, max: number): string {
  return typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

/**
 * POST /api/local-tags
 * 根据当前定位地区返回贴合当地点评热榜的「想吃点什么」标签与快捷搜索词：
 * 1) 命中内置 35+ 城市/省区热榜时零耗时直接返回；
 * 2) 未命中的小城市调用 AI 实时生成并缓存 24 小时；
 * 3) 若未配置 AI Key 或调用失败，安全降级为通用标签。
 */
export async function POST(req: Request) {
  let body: Record<string, unknown> = {};
  try {
    body = await req.json();
  } catch {}

  const city = cleanText(body.city, 30);
  const district = cleanText(body.district, 30);
  const area = cleanText(body.area, 40);
  const formatted = cleanText(body.formatted, 120);

  if (!city && !district && !formatted) {
    return Response.json({
      region: "",
      source: "default",
      tags: TAGS,
      keywordHints: DEFAULT_KEYWORD_HINTS,
    } satisfies LocalTagsPayload);
  }

  const preset = matchRegionalProfile({ city, district, area, formatted });
  if (preset) {
    return Response.json({
      region: preset.region,
      source: "preset",
      tags: preset.tags,
      keywordHints: preset.keywordHints,
    } satisfies LocalTagsPayload);
  }

  const regionLabel = (city || district || formatted).replace(/市$/, "");
  const cacheKey = `local-tags:${regionLabel.toLowerCase()}`;
  const cached = getCached<LocalTagsPayload>(cacheKey);
  if (cached) return Response.json(cached);

  const cfg = getAiConfig();
  if (cfg.kind === "mock" || !cfg.apiKey) {
    return Response.json({
      region: regionLabel,
      source: "default",
      tags: TAGS,
      keywordHints: DEFAULT_KEYWORD_HINTS,
    } satisfies LocalTagsPayload);
  }

  try {
    const ai = await runAi(
      { ...cfg, timeoutMs: 14_000 },
      {
        system: SYSTEM,
        user: `当前地区：${[city, district, area].filter(Boolean).join(" · ") || formatted}。请参考大众点评、高德、美团、小红书本地口碑，输出该地区最值得吃的 5 个特色美食分类标签（不要重复「本地必吃」）以及 5 个高人气快捷搜索词。`,
        city: regionLabel,
      },
      { onSearch: () => {}, onStatus: () => {} },
      req.signal,
    );

    let parsedObj: Record<string, unknown> | null = null;
    try {
      const trimmed = ai.text
        .replace(/<think>[\s\S]*?<\/think>/gi, "")
        .replace(/```(?:json)?/gi, "")
        .replace(/```/g, "")
        .trim();
      const s = trimmed.indexOf("{");
      const e = trimmed.lastIndexOf("}");
      if (s !== -1 && e > s) parsedObj = JSON.parse(trimmed.slice(s, e + 1));
    } catch {
      try {
        const arr = extractJsonArray(ai.text);
        if (arr.length) parsedObj = { tags: arr };
      } catch {}
    }

    const rawTags = Array.isArray(parsedObj?.tags) ? parsedObj.tags : [];
    const customTags: Option[] = [];
    const seen = new Set<string>(["本地必吃"]);
    for (let i = 0; i < rawTags.length && customTags.length < 5; i++) {
      const item = rawTags[i] as Record<string, unknown>;
      const label = cleanText(item?.label ?? item?.name, 10);
      if (!label || seen.has(label)) continue;
      seen.add(label);
      const hint = cleanText(item?.hint ?? item?.desc, 80) || `${regionLabel}本地点评高分「${label}」口碑店`;
      customTags.push({ id: `dyn_${i}_${label}`, label, hint });
    }

    const rawHints = Array.isArray(parsedObj?.keywordHints) ? parsedObj.keywordHints : [];
    const keywordHints = rawHints
      .map((x) => cleanText(x, 12))
      .filter(Boolean)
      .slice(0, 6);

    if (customTags.length >= 3) {
      const payload: LocalTagsPayload = {
        region: regionLabel,
        source: "ai",
        tags: [TAGS[0], ...customTags],
        keywordHints: keywordHints.length >= 3 ? [...keywordHints.slice(0, 4), "一个人吃", "带爸妈吃"] : DEFAULT_KEYWORD_HINTS,
      };
      setCached(cacheKey, payload, 24 * 3600_000);
      return Response.json(payload);
    }
  } catch {
    /* 降级返回默认标签 */
  }

  return Response.json({
    region: regionLabel,
    source: "default",
    tags: TAGS,
    keywordHints: DEFAULT_KEYWORD_HINTS,
  } satisfies LocalTagsPayload);
}
