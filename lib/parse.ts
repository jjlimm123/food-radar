import type { Restaurant } from "./types";

/**
 * 从模型输出中稳健地提取 JSON 数组：
 * 兼容 ```json 代码块、前后多余文字、{"restaurants":[...]} 包裹、全角引号等常见偏差。
 */
export function extractJsonArray(text: string): unknown[] {
  if (!text) throw new Error("模型没有返回内容");
  let s = text.trim();

  // 去掉可能存在的 <think> 推理段
  s = s.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();

  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) s = fence[1].trim();

  const tryParse = (str: string): unknown => {
    try {
      return JSON.parse(str);
    } catch {
      return undefined;
    }
  };

  let parsed = tryParse(s);

  if (parsed === undefined) {
    const start = s.indexOf("[");
    const end = s.lastIndexOf("]");
    if (start !== -1 && end > start) {
      const slice = s.slice(start, end + 1);
      parsed = tryParse(slice) ?? tryParse(slice.replace(/,\s*([\]}])/g, "$1"));
    }
  }

  if (parsed === undefined) {
    const start = s.indexOf("{");
    const end = s.lastIndexOf("}");
    if (start !== -1 && end > start) parsed = tryParse(s.slice(start, end + 1));
  }

  if (Array.isArray(parsed)) return parsed;
  if (parsed && typeof parsed === "object") {
    const arr = Object.values(parsed as Record<string, unknown>).find(Array.isArray);
    if (arr) return arr as unknown[];
  }
  throw new Error("无法从模型输出中解析出 JSON 数组");
}

function str(v: unknown, max = 400): string {
  if (v == null) return "";
  if (Array.isArray(v)) return v.map((x) => str(x, max)).filter(Boolean).join("、").slice(0, max);
  return String(v).replace(/\s+/g, " ").trim().slice(0, max);
}

function list(v: unknown): string[] {
  if (Array.isArray(v)) return v.map((x) => str(x, 40)).filter(Boolean).slice(0, 5);
  const s = str(v, 200);
  if (!s) return [];
  return s
    .split(/[、,，;；/|]+/)
    .map((x) => x.trim())
    .filter(Boolean)
    .slice(0, 5);
}

function normalizePrice(v: unknown): string {
  const s = str(v, 30);
  if (!s) return "";
  if (/^\d+(\.\d+)?$/.test(s)) return `¥${s}/人`;
  return s.replace(/^(人均)?\s*[￥]/, "¥");
}

/** 校验并规范化为 Restaurant[]，去重、截断到 10 家 */
export function normalizeRestaurants(raw: unknown[]): Restaurant[] {
  const seen = new Set<string>();
  const out: Restaurant[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const name = str(o.name ?? o["店名"], 60);
    if (!name) continue;
    const key = name.replace(/[（(].*?[)）]/g, "").replace(/\s/g, "");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      name,
      category: str(o.category ?? o["菜系"], 40),
      rating_summary: str(o.rating_summary ?? o["口碑"], 400),
      must_order: list(o.must_order ?? o["必点"]),
      avg_price: normalizePrice(o.avg_price ?? o["人均"]),
      distance_or_area: str(o.distance_or_area ?? o["距离"], 60),
      address: str(o.address ?? o["地址"], 120),
      platforms: list(o.platforms ?? o["平台"]),
    });
    if (out.length >= 10) break;
  }
  return out;
}
