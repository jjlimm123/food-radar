import { allowUserKey, getAiConfig, runAi, type AiUserOverride } from "@/lib/ai";
import { isValidPoint } from "@/lib/coords";
import { amapKey, attachMockPois, verifyRestaurants } from "@/lib/geo";
import { BUDGETS, DEFAULT_BUDGET, DEFAULT_RANGE, RANGES, findOption } from "@/lib/options";
import { extractJsonArray, normalizeRestaurants } from "@/lib/parse";
import { attachPhotos } from "@/lib/photos";
import { SYSTEM_PROMPT, buildUserPrompt } from "@/lib/prompt";
import { checkRateLimit, getCached, getClientIp, setCached } from "@/lib/ratelimit";
import { findAnyTagOption } from "@/lib/regional";
import type { RecommendMeta, RecommendRequest, Restaurant, Source, StreamEvent, TagDetail } from "@/lib/types";

/** 联网检索 + 推理较慢，给足时间（部署平台需支持） */
export const maxDuration = 180;

const clip = (v: unknown, n = 60) => (typeof v === "string" ? v.trim().slice(0, n) : "");

function sanitize(body: unknown): RecommendRequest | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const p = b.place ?? {};
  const place: RecommendRequest["place"] = {
    city: clip(p.city, 30),
    district: clip(p.district, 30),
    area: clip(p.area, 40),
    street: clip(p.street, 60),
    formatted: clip(p.formatted, 120),
    point: isValidPoint(p.point) ? { lat: p.point.lat, lng: p.point.lng } : undefined,
  };
  if (!place.city && !place.formatted && !place.area) return null;

  const detailMap = new Map<string, TagDetail>();
  if (Array.isArray(b.tagDetails)) {
    for (const raw of b.tagDetails.slice(0, 6)) {
      if (!raw || typeof raw !== "object") continue;
      const o = raw as Record<string, unknown>;
      const id = clip(o.id, 40);
      const label = clip(o.label, 20);
      if (!id || !label) continue;
      detailMap.set(id, { id, label, hint: clip(o.hint, 100) || undefined });
    }
  }

  const tags = Array.isArray(b.tags)
    ? [
        ...new Set(
          b.tags
            .filter((t: unknown): t is string => typeof t === "string")
            .map((t: string) => clip(t, 40))
            .filter((t: string) => !!t && (!!findAnyTagOption(t) || detailMap.has(t))),
        ),
      ].slice(0, 6)
    : [];

  const tagDetails = tags
    .map((id) => detailMap.get(id))
    .filter((d): d is TagDetail => !!d);

  return {
    place,
    tags,
    tagDetails: tagDetails.length ? tagDetails : undefined,
    keyword: clip(b.keyword, 80) || undefined,
    budget: findOption(BUDGETS, b.budget)?.id ?? DEFAULT_BUDGET,
    range: findOption(RANGES, b.range)?.id ?? DEFAULT_RANGE,
    clientTime: clip(b.clientTime, 40) || undefined,
  };
}

function readUserOverride(req: Request): AiUserOverride | undefined {
  if (!allowUserKey()) return undefined;
  const apiKey = (req.headers.get("x-user-ai-key") || "").trim();
  if (!apiKey) return undefined;
  return {
    apiKey,
    provider: (req.headers.get("x-user-ai-provider") || "").trim() || undefined,
    model: (req.headers.get("x-user-ai-model") || "").trim() || undefined,
    baseUrl: (req.headers.get("x-user-ai-base-url") || "").trim() || undefined,
  };
}

function buildCacheKey(input: RecommendRequest, provider: string, model: string): string {
  const lat = input.place.point ? input.place.point.lat.toFixed(3) : "";
  const lng = input.place.point ? input.place.point.lng.toFixed(3) : "";
  return JSON.stringify([
    provider,
    model,
    input.place.city,
    input.place.area,
    lat,
    lng,
    input.keyword || "",
    [...input.tags].sort(),
    input.budget,
    input.range,
  ]);
}

type CachedPayload = { restaurants: Restaurant[]; sources: Source[]; meta: RecommendMeta };

/**
 * POST /api/recommend
 * 以 NDJSON 流返回：status / search 进度事件，最后一条为 result 或 error。
 * 支持：服务端公用 Key（带限流 + 10 分钟结果缓存）或用户自带 Key（BYOK）。
 */
export async function POST(req: Request) {
  let rawBody: Record<string, unknown> = {};
  try {
    rawBody = await req.json();
  } catch {}
  const parsed = sanitize(rawBody);
  if (!parsed) return Response.json({ error: "缺少位置信息" }, { status: 400 });
  const input = parsed;
  const bypassCache = Boolean(rawBody.fresh);

  const userOverride = readUserOverride(req);
  const cfg = getAiConfig(userOverride);
  const usingSharedKey = !userOverride && cfg.kind !== "mock";

  // 仅对公用 Key 启用 IP 限流，避免公开上线被恶意刷账单
  if (usingSharedKey) {
    const limit = Number(process.env.RATE_LIMIT_PER_HOUR) || 20;
    const rl = checkRateLimit(getClientIp(req), limit);
    if (!rl.ok) {
      const mins = Math.ceil(rl.retryAfterSec / 60);
      return Response.json(
        { error: `公用额度请求过于频繁，请 ${mins} 分钟后再试，或在右上角「设置」中填入个人 API Key 继续使用。` },
        { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } },
      );
    }
  }

  const cacheKey = buildCacheKey(input, cfg.provider, cfg.model);
  const cached = !bypassCache && !userOverride ? getCached<CachedPayload>(cacheKey) : null;

  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const send = (e: StreamEvent) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(JSON.stringify(e) + "\n"));
        } catch {
          closed = true;
        }
      };

      try {
        if (cached) {
          send({ type: "status", text: "命中同商圈近期口碑分析结果…" });
          send({ type: "result", ...cached });
          return;
        }

        const ai = await runAi(
          cfg,
          {
            system: SYSTEM_PROMPT,
            user: buildUserPrompt(input),
            city: input.place.city,
            keyword: input.keyword,
          },
          {
            onSearch: (query) => send({ type: "search", query }),
            onStatus: (text) => send({ type: "status", text }),
          },
          req.signal,
        );

        let restaurants = normalizeRestaurants(extractJsonArray(ai.text));
        if (restaurants.length === 0) throw new Error("AI 没有找到符合条件的店，试试放宽预算或距离？");

        const hasAmap = !!amapKey();
        if (cfg.kind !== "mock") {
          send({
            type: "status",
            text: hasAmap
              ? "正在用高德核验门店、计算步行距离并抓取实拍图…"
              : "正在匹配门店地图坐标并抓取真实菜品参考图…",
          });
          const range = findOption(RANGES, input.range);
          if (hasAmap) {
            restaurants = await verifyRestaurants(restaurants, input.place.city, input.place.point, range?.meters);
            restaurants = await attachPhotos(restaurants, input.place.city);
          } else {
            const [verifiedList, photoList] = await Promise.all([
              verifyRestaurants(restaurants, input.place.city, input.place.point, range?.meters),
              attachPhotos(restaurants, input.place.city),
            ]);
            restaurants = verifiedList.map((r, i) => ({
              ...r,
              photos: photoList[i]?.photos,
            }));
          }
        } else {
          send({ type: "status", text: "演示模式：生成地图点位与真实门店参考图…" });
          restaurants = attachMockPois(restaurants, input.place.point);
          restaurants = await attachPhotos(restaurants, input.place.city);
        }

        const payload: CachedPayload = {
          restaurants,
          sources: ai.sources,
          meta: {
            provider: cfg.provider,
            model: cfg.model,
            mock: cfg.kind === "mock",
            verified: hasAmap && cfg.kind !== "mock",
            generatedAt: new Date().toISOString(),
          },
        };
        if (!userOverride && cfg.kind !== "mock") {
          setCached(cacheKey, payload);
        }
        send({ type: "result", ...payload });
      } catch (err) {
        if (!req.signal.aborted) {
          console.error("[recommend]", err);
          send({ type: "error", message: err instanceof Error ? err.message : "推荐失败，请重试" });
        }
      } finally {
        closed = true;
        try {
          controller.close();
        } catch {}
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
