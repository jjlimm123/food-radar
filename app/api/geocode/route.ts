import { isValidPoint, wgs84ToGcj02 } from "@/lib/coords";
import { forwardGeocode, reverseGeocode } from "@/lib/geo";

/**
 * POST /api/geocode
 *  - { lat, lng }          浏览器 GPS（WGS-84）→ 逆地理编码，返回 GCJ-02 坐标 + 城市/商圈
 *  - { q, city? }          手动输入地址 → 正地理编码
 */
export async function POST(req: Request) {
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "请求格式错误" }, { status: 400 });
  }

  try {
    if (typeof body.q === "string") {
      const q = body.q.trim().slice(0, 80);
      if (!q) return Response.json({ error: "请输入位置" }, { status: 400 });
      const city = typeof body.city === "string" ? body.city.slice(0, 20) : undefined;
      const place = await forwardGeocode(q, city);
      if (!place) return Response.json({ error: "没有找到这个位置" }, { status: 404 });
      return Response.json({ place });
    }

    const wgs = { lat: Number(body.lat), lng: Number(body.lng) };
    if (!isValidPoint(wgs)) return Response.json({ error: "坐标无效" }, { status: 400 });
    const gcj = wgs84ToGcj02(wgs.lat, wgs.lng);
    const place = await reverseGeocode(gcj, wgs);
    return Response.json({ place });
  } catch (err) {
    console.error("[geocode]", err);
    return Response.json({ error: "位置解析服务暂不可用，请手动输入位置" }, { status: 502 });
  }
}
