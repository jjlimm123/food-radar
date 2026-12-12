import type { GeoPoint, Restaurant } from "./types";

const SRC = "food-radar";

/** 高德 URI 的 from / to 参数用逗号分隔，名称里不能含逗号 */
const safeName = (s: string) => s.replace(/[,，]/g, " ").trim();

/**
 * 生成「高德导航」直达链接（uri.amap.com，callnative=1 在手机上优先唤起高德 App，未安装自动打开网页版）。
 * - 若同时拥有用户精确坐标与门店核验坐标：传入 from + to 进入点对点路线规划（2.5km 内默认步行 mode=walk，更远为驾车）
 * - 仅有门店核验坐标：传入 to 进入高德导航页（高德 App 会自动取手机当前位置为起点）
 * - 均无坐标时：按店名 + 地址在高德中搜索并可直接点击「去这里」
 */
export function amapNavUrl(r: Restaurant, city: string, origin?: GeoPoint): string {
  if (r.poi) {
    const { lng, lat } = r.poi.point;
    const walkDist = r.poi.walkingDistance ?? r.poi.distance;
    const mode = walkDist != null && walkDist > 2500 ? "car" : "walk";
    const params = new URLSearchParams({
      to: `${lng.toFixed(6)},${lat.toFixed(6)},${safeName(r.poi.name || r.name)}`,
      mode,
      policy: "1",
      src: SRC,
      coordinate: "gaode",
      callnative: "1",
    });
    if (origin) {
      params.set("from", `${origin.lng.toFixed(6)},${origin.lat.toFixed(6)},我的位置`);
    }
    return `https://uri.amap.com/navigation?${params}`;
  }
  const keyword = safeName(r.name.replace(/【.*?】/g, ""));
  const params = new URLSearchParams({
    keyword,
    view: "map",
    src: SRC,
    coordinate: "gaode",
    callnative: "1",
  });
  if (city) params.set("city", city);
  if (origin) params.set("center", `${origin.lng.toFixed(6)},${origin.lat.toFixed(6)}`);
  return `https://uri.amap.com/search?${params}`;
}
