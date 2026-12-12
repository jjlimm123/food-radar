import { connection } from "next/server";
import { allowUserKey, getAiConfig } from "@/lib/ai";
import { amapKey } from "@/lib/geo";

/**
 * GET /api/status
 * 运行时动态读取环境变量，向前端安全地暴露当前站点的运行能力（绝不返回任何真实 API Key）。
 */
export async function GET() {
  await connection();
  const cfg = getAiConfig();
  return Response.json(
    {
      hasServerAi: cfg.kind === "mock" ? false : !!cfg.apiKey,
      isMock: cfg.kind === "mock",
      provider: cfg.provider,
      model: cfg.model,
      hasAmap: !!amapKey(),
      hasAmapJs: !!(process.env.NEXT_PUBLIC_AMAP_JS_KEY || "").trim(),
      allowUserKey: allowUserKey(),
      rateLimitPerHour: Number(process.env.RATE_LIMIT_PER_HOUR) || 20,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
