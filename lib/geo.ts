import { haversine, wgs84ToGcj02 } from "./coords";
import type { GeoPoint, PlaceInfo, Restaurant, VerifiedPoi } from "./types";

/**
 * 地理服务（仅服务端使用）
 * - 配置了 AMAP_WEB_KEY：优先使用高德 Web 服务 API（逆地理编码 / 地点搜索 / POI 核验 / 真实步行路径规划），国内最准。
 * - 未配置（或高德异常）：自动走多源免 Key 容错链（ArcGIS World Geocoder → BigDataCloud / Photon → OSM Nominatim），
 *   避免单一免费接口对云端 IP 限流导致定位和手动搜地名失效。
 */

const AMAP = "https://restapi.amap.com/v3";
const ARCGIS = "https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer";
const UA = "FoodRadar/1.0 (+https://github.com/jjlimm123/food-radar)";

export const amapKey = () => (process.env.AMAP_WEB_KEY || "").trim();

type AnyObj = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type PlaceResult = Omit<PlaceInfo, "source" | "accuracy">;

/** 高德接口中缺失字段常以 [] 表示，这里统一转为字符串 */
const s = (v: unknown): string => (typeof v === "string" ? v : Array.isArray(v) && typeof v[0] === "string" ? v[0] : "");

const parseLoc = (loc: unknown): GeoPoint | undefined => {
  if (typeof loc !== "string") return undefined;
  const [lng, lat] = loc.split(",").map(Number);
  return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : undefined;
};

async function getJson(url: string, init?: RequestInit, timeoutMs = 8000): Promise<AnyObj> {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function amap(path: string, params: Record<string, string>): Promise<AnyObj> {
  const qs = new URLSearchParams({ key: amapKey(), output: "JSON", ...params });
  const json = await getJson(`${AMAP}${path}?${qs}`);
  if (json.status !== "1") throw new Error(`高德接口错误：${json.info || "unknown"}`);
  return json;
}

function parseOsmAddress(a: AnyObj, displayName: string, gcj: GeoPoint): PlaceResult {
  return {
    city: s(a.city) || s(a.town) || s(a.municipality) || s(a.state) || s(a.county),
    district: s(a.city_district) || s(a.district) || s(a.county) || s(a.suburb),
    area: s(a.neighbourhood) || s(a.quarter) || s(a.suburb) || s(a.village),
    street: [s(a.road), s(a.house_number)].filter(Boolean).join(" "),
    formatted: displayName,
    point: gcj,
  };
}

/* ------------------------------ 逆地理编码（多源容错） ------------------------------ */

async function reverseAmap(gcj: GeoPoint): Promise<PlaceResult> {
  const json = await amap("/geocode/regeo", {
    location: `${gcj.lng.toFixed(6)},${gcj.lat.toFixed(6)}`,
    extensions: "all",
    radius: "200",
    roadlevel: "0",
  });
  const r = json.regeocode ?? {};
  const c = r.addressComponent ?? {};
  const city = s(c.city) || s(c.province);
  const area =
    s(c.businessAreas?.[0]?.name) || s(r.aois?.[0]?.name) || s(c.township) || s(c.neighborhood?.name);
  const street = `${s(c.streetNumber?.street)}${s(c.streetNumber?.number)}`;
  return {
    city,
    district: s(c.district),
    area,
    street,
    formatted: s(r.formatted_address),
    point: gcj,
  };
}

async function reverseArcgis(gcj: GeoPoint, wgs: GeoPoint): Promise<PlaceResult> {
  const qs = new URLSearchParams({
    location: `${wgs.lng.toFixed(6)},${wgs.lat.toFixed(6)}`,
    f: "pjson",
    langCode: "ZH",
  });
  const json = await getJson(`${ARCGIS}/reverseGeocode?${qs}`);
  if (json.error || !json.address) throw new Error(json.error?.message || "ArcGIS empty");
  const a = json.address;
  const city = s(a.City) || s(a.Subregion) || s(a.Region);
  const district = s(a.District) || (s(a.Subregion) !== city ? s(a.Subregion) : "");
  const area = s(a.Neighborhood) || s(a.PlaceName);
  const street = s(a.Address) || s(a.ShortLabel);
  if (!city && !street && !s(a.LongLabel)) throw new Error("ArcGIS no fields");
  return {
    city,
    district,
    area,
    street,
    formatted: s(a.LongLabel) || s(a.Match_addr) || [city, district, street].filter(Boolean).join(" "),
    point: gcj,
  };
}

async function reverseBigDataCloud(gcj: GeoPoint, wgs: GeoPoint): Promise<PlaceResult> {
  const qs = new URLSearchParams({
    latitude: String(wgs.lat),
    longitude: String(wgs.lng),
    localityLanguage: "zh",
  });
  const json = await getJson(`https://api.bigdatacloud.net/data/reverse-geocode-client?${qs}`);
  const city = s(json.city) || s(json.principalSubdivision);
  const locality = s(json.locality);
  if (!city && !locality) throw new Error("BigDataCloud empty");
  return {
    city: city || locality,
    district: locality && locality !== city ? locality : "",
    area: "",
    street: "",
    formatted: [s(json.principalSubdivision), city, locality].filter((x, i, arr) => x && arr.indexOf(x) === i).join(" "),
    point: gcj,
  };
}

async function reverseNominatim(gcj: GeoPoint, wgs: GeoPoint): Promise<PlaceResult> {
  const qs = new URLSearchParams({
    format: "jsonv2",
    lat: String(wgs.lat),
    lon: String(wgs.lng),
    zoom: "18",
    addressdetails: "1",
    "accept-language": "zh-CN",
  });
  const json = await getJson(`https://nominatim.openstreetmap.org/reverse?${qs}`, {
    headers: { "User-Agent": UA },
  });
  return parseOsmAddress(json.address ?? {}, s(json.display_name), gcj);
}

export async function reverseGeocode(gcj: GeoPoint, wgs: GeoPoint): Promise<PlaceResult> {
  const attempts: Array<() => Promise<PlaceResult>> = [];
  if (amapKey()) attempts.push(() => reverseAmap(gcj));
  attempts.push(
    () => reverseArcgis(gcj, wgs),
    () => reverseBigDataCloud(gcj, wgs),
    () => reverseNominatim(gcj, wgs),
  );
  let lastErr: unknown;
  for (const fn of attempts) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("逆地理编码全部失败");
}

/* ------------------------------ 正地理编码（手动输入，多源容错） ------------------------------ */

async function forwardAmap(q: string, cityHint?: string): Promise<PlaceResult | null> {
  let point: GeoPoint | undefined;
  try {
    const json = await amap("/place/text", {
      keywords: q,
      city: cityHint || "",
      offset: "1",
      page: "1",
      extensions: "base",
    });
    point = parseLoc(json.pois?.[0]?.location);
  } catch {}
  if (!point) {
    try {
      const json = await amap("/geocode/geo", { address: q, city: cityHint || "" });
      point = parseLoc(json.geocodes?.[0]?.location);
    } catch {}
  }
  if (!point) return null;
  return reverseAmap(point);
}

async function forwardArcgis(q: string): Promise<PlaceResult | null> {
  const qs = new URLSearchParams({
    SingleLine: q,
    f: "pjson",
    maxLocations: "3",
    langCode: "ZH",
    outFields: "City,Subregion,District,Neighborhood,StName,Match_addr,Place_addr,Region,PlaceName",
  });
  const json = await getJson(`${ARCGIS}/findAddressCandidates?${qs}`);
  if (json.error) throw new Error(json.error.message || "ArcGIS error");
  const hit = json.candidates?.[0];
  if (!hit?.location) return null;
  const wgs = { lat: Number(hit.location.y), lng: Number(hit.location.x) };
  if (!Number.isFinite(wgs.lat) || !Number.isFinite(wgs.lng)) return null;
  const gcj = wgs84ToGcj02(wgs.lat, wgs.lng);
  const a = hit.attributes ?? {};
  const city = s(a.City) || s(a.Subregion) || s(a.Region) || q;
  const district = s(a.District) || (s(a.Subregion) && s(a.Subregion) !== city ? s(a.Subregion) : "");
  const area = s(a.Neighborhood) || (s(a.PlaceName) && s(a.PlaceName) !== city ? s(a.PlaceName) : "");
  const street = s(a.StName) || s(a.Place_addr);
  return {
    city,
    district,
    area: area || (district === "" && q !== city ? q : ""),
    street,
    formatted: s(a.Match_addr) || s(hit.address) || q,
    point: gcj,
  };
}

async function forwardPhoton(q: string): Promise<PlaceResult | null> {
  const qs = new URLSearchParams({ q, limit: "3" });
  const json = await getJson(`https://photon.komoot.io/api/?${qs}`, {
    headers: { "User-Agent": UA },
  });
  const hit = json.features?.[0];
  const coords = hit?.geometry?.coordinates;
  if (!Array.isArray(coords) || coords.length < 2) return null;
  const wgs = { lat: Number(coords[1]), lng: Number(coords[0]) };
  if (!Number.isFinite(wgs.lat) || !Number.isFinite(wgs.lng)) return null;
  const gcj = wgs84ToGcj02(wgs.lat, wgs.lng);
  const p = hit.properties ?? {};
  const city = s(p.city) || s(p.county) || s(p.state) || s(p.name) || q;
  const district = s(p.district) || (s(p.county) && s(p.county) !== city ? s(p.county) : "");
  const area = s(p.locality) || (s(p.name) && s(p.name) !== city ? s(p.name) : "");
  const street = [s(p.street), s(p.housenumber)].filter(Boolean).join(" ");
  return {
    city,
    district,
    area,
    street,
    formatted: [s(p.state), city, district, area, street].filter((x, i, arr) => x && arr.indexOf(x) === i).join(" "),
    point: gcj,
  };
}

async function forwardNominatim(q: string): Promise<PlaceResult | null> {
  const qs = new URLSearchParams({
    format: "jsonv2",
    q,
    limit: "1",
    addressdetails: "1",
    "accept-language": "zh-CN",
  });
  const list = (await getJson(`https://nominatim.openstreetmap.org/search?${qs}`, {
    headers: { "User-Agent": UA },
  })) as unknown as AnyObj[];
  const hit = list?.[0];
  if (!hit) return null;
  const wgs = { lat: Number(hit.lat), lng: Number(hit.lon) };
  if (!Number.isFinite(wgs.lat) || !Number.isFinite(wgs.lng)) return null;
  const gcj = wgs84ToGcj02(wgs.lat, wgs.lng);
  return parseOsmAddress(hit.address ?? {}, s(hit.display_name) || q, gcj);
}

export async function forwardGeocode(q: string, cityHint?: string): Promise<PlaceResult | null> {
  const attempts: Array<() => Promise<PlaceResult | null>> = [];
  if (amapKey()) attempts.push(() => forwardAmap(q, cityHint));
  // 中文短词如「铁西」在带城市提示时命中更准，无提示时直接搜原词
  const fullQuery = cityHint && !q.includes(cityHint.replace(/市$/, "")) ? `${cityHint} ${q}` : q;
  attempts.push(
    () => forwardArcgis(q),
    ...(fullQuery !== q ? [() => forwardArcgis(fullQuery)] : []),
    () => forwardPhoton(q),
    () => forwardNominatim(q),
  );
  for (const fn of attempts) {
    try {
      const hit = await fn();
      if (hit) return hit;
    } catch {
      /* 自动尝试下一个地理编码源 */
    }
  }
  return null;
}

/* ------------------------------ 步行路径规划（精确步行距离） ------------------------------ */

function parsePolyline(steps: AnyObj[]): GeoPoint[] {
  const pts: GeoPoint[] = [];
  for (const step of steps) {
    const raw = typeof step?.polyline === "string" ? step.polyline : "";
    if (!raw) continue;
    for (const pair of raw.split(";")) {
      const p = parseLoc(pair);
      if (p) pts.push(p);
    }
  }
  if (pts.length <= 48) return pts;
  const step = Math.ceil(pts.length / 48);
  const sampled: GeoPoint[] = [];
  for (let i = 0; i < pts.length; i += step) sampled.push(pts[i]);
  const last = pts[pts.length - 1];
  if (sampled[sampled.length - 1] !== last) sampled.push(last);
  return sampled;
}

async function fetchWalkingRoute(
  origin: GeoPoint,
  dest: GeoPoint,
): Promise<{ distance: number; durationMin: number; path: GeoPoint[] } | null> {
  if (haversine(origin, dest) > 30_000) return null;
  try {
    const json = await amap("/direction/walking", {
      origin: `${origin.lng.toFixed(6)},${origin.lat.toFixed(6)}`,
      destination: `${dest.lng.toFixed(6)},${dest.lat.toFixed(6)}`,
    });
    const pathObj = json.route?.paths?.[0];
    if (!pathObj) return null;
    const distance = Math.round(Number(pathObj.distance));
    const durationSec = Number(pathObj.duration);
    if (!Number.isFinite(distance) || distance <= 0) return null;
    return {
      distance,
      durationMin: Math.max(1, Math.round((Number.isFinite(durationSec) ? durationSec : distance / 1.25) / 60)),
      path: parsePolyline(pathObj.steps ?? []),
    };
  } catch {
    return null;
  }
}

/* ------------------------------ POI 核验 + 步行距离 ------------------------------ */

function coreName(name: string): string {
  return name
    .replace(/【.*?】/g, "")
    .replace(/[（(][^）)]*[）)]/g, "")
    .replace(/[\s·・\-_|]/g, "")
    .replace(/(总店|旗舰店|本店|老店)$/g, "")
    .toLowerCase();
}

function similarity(a: string, b: string): number {
  const x = coreName(a);
  const y = coreName(b);
  if (!x || !y) return 0;
  if (x.includes(y) || y.includes(x)) return 1;
  const setY = new Set(y);
  let hit = 0;
  for (const ch of x) if (setY.has(ch)) hit++;
  return hit / Math.max(x.length, y.length);
}

async function verifyOne(r: Restaurant, city: string, origin?: GeoPoint, radius = 5000): Promise<VerifiedPoi | undefined> {
  const keywords = r.name.replace(/【.*?】/g, "").slice(0, 40);
  const common = { keywords, types: "050000", offset: "5", page: "1", extensions: "all" };
  const json = origin
    ? await amap("/place/around", {
        ...common,
        location: `${origin.lng.toFixed(6)},${origin.lat.toFixed(6)}`,
        radius: String(Math.min(50000, Math.max(3000, radius * 2))),
        sortrule: "weight",
      })
    : await amap("/place/text", { ...common, city, citylimit: "true" });

  let best: { poi: AnyObj; score: number } | undefined;
  for (const poi of json.pois ?? []) {
    const score = similarity(r.name, s(poi.name));
    if (score >= 0.6 && (!best || score > best.score)) best = { poi, score };
  }
  if (!best) return undefined;
  const p = best.poi;
  const point = parseLoc(p.location);
  if (!point) return undefined;
  const rating = s(p.biz_ext?.rating);
  const cost = s(p.biz_ext?.cost);

  const straight = origin ? Math.round(haversine(origin, point)) : undefined;
  let walkingDistance: number | undefined;
  let walkingDuration: number | undefined;
  let walkingPath: GeoPoint[] | undefined;
  let walkingSource: "amap" | "estimated" | undefined;

  if (origin) {
    const route = await fetchWalkingRoute(origin, point);
    if (route) {
      walkingDistance = route.distance;
      walkingDuration = route.durationMin;
      walkingPath = route.path;
      walkingSource = "amap";
    } else if (straight != null) {
      walkingDistance = Math.round(straight * 1.28);
      walkingDuration = Math.max(1, Math.round(walkingDistance / 75));
      walkingSource = "estimated";
    }
  }

  const photos = Array.isArray(p.photos)
    ? (p.photos as AnyObj[])
        .map((ph) => s(ph?.url))
        .filter((u) => /^https?:\/\//.test(u))
        .map((u) => (u.startsWith("http://") ? `https://${u.slice(7)}` : u))
        .slice(0, 3)
    : [];

  return {
    id: s(p.id),
    name: s(p.name),
    address: [s(p.adname), s(p.address)].filter(Boolean).join(" "),
    point,
    distance: straight,
    walkingDistance,
    walkingDuration,
    walkingPath,
    walkingSource,
    rating: rating || undefined,
    cost: cost || undefined,
    photos: photos.length ? photos : undefined,
  };
}

const PRECISE_ARCGIS_TYPES = new Set([
  "POI",
  "PointAddress",
  "Subaddress",
  "StreetAddress",
  "StreetAddressExt",
  "StreetInt",
  "StreetName",
]);

async function verifyOneArcgis(r: Restaurant, city: string, origin?: GeoPoint): Promise<VerifiedPoi | undefined> {
  const cleanName = r.name.replace(/【.*?】/g, "").trim();
  const query = [city, r.address || cleanName].filter(Boolean).join(" ");
  const qs = new URLSearchParams({
    SingleLine: query,
    f: "pjson",
    maxLocations: "1",
    langCode: "ZH",
    outFields: "Addr_type,Match_addr,Place_addr",
  });
  if (origin) {
    qs.set("location", `${origin.lng.toFixed(6)},${origin.lat.toFixed(6)}`);
  }
  const json = await getJson(`${ARCGIS}/findAddressCandidates?${qs}`, undefined, 4500);
  const hit = json.candidates?.[0];
  const addrType = s(hit?.attributes?.Addr_type);
  if (!hit?.location || !PRECISE_ARCGIS_TYPES.has(addrType) || (typeof hit.score === "number" && hit.score < 80)) {
    return undefined;
  }
  const wgs = { lat: Number(hit.location.y), lng: Number(hit.location.x) };
  if (!Number.isFinite(wgs.lat) || !Number.isFinite(wgs.lng)) return undefined;
  const point = wgs84ToGcj02(wgs.lat, wgs.lng);
  const straight = origin ? Math.round(haversine(origin, point)) : undefined;
  if (straight != null && straight > 35_000) return undefined;
  const walkingDistance = straight != null ? Math.round(straight * 1.28) : undefined;
  const walkingDuration = walkingDistance != null ? Math.max(1, Math.round(walkingDistance / 75)) : undefined;
  return {
    id: `geo-${cleanName.slice(0, 12)}`,
    name: cleanName,
    address: r.address || s(hit.address),
    point,
    distance: straight,
    walkingDistance,
    walkingDuration,
    walkingSource: "estimated",
  };
}

export async function verifyRestaurants(
  list: Restaurant[],
  city: string,
  origin?: GeoPoint,
  radius?: number,
): Promise<Restaurant[]> {
  const useAmap = !!amapKey();
  const out = list.map((r) => ({ ...r }));
  let cursor = 0;
  const worker = async () => {
    while (cursor < out.length) {
      const i = cursor++;
      try {
        out[i].poi = useAmap
          ? await verifyOne(out[i], city, origin, radius)
          : await verifyOneArcgis(out[i], city, origin);
      } catch {}
    }
  };
  await Promise.all([worker(), worker(), worker(), worker(), worker()]);

  // 非高德来源时，若多家店落到同一粗略坐标，丢弃重复点位避免地图大头针全部重叠
  if (!useAmap) {
    const coordCount = new Map<string, number>();
    for (const r of out) {
      if (!r.poi) continue;
      const k = `${r.poi.point.lat.toFixed(4)},${r.poi.point.lng.toFixed(4)}`;
      coordCount.set(k, (coordCount.get(k) || 0) + 1);
    }
    for (const r of out) {
      if (!r.poi) continue;
      const k = `${r.poi.point.lat.toFixed(4)},${r.poi.point.lng.toFixed(4)}`;
      if ((coordCount.get(k) || 0) >= 2) r.poi = undefined;
    }
  }
  return out;
}

export function attachMockPois(list: Restaurant[], center?: GeoPoint): Restaurant[] {
  const base = center ?? { lat: 31.224361, lng: 121.446195 };
  const offsets: [number, number, string][] = [
    [0.0024, 0.0031, "4.7"],
    [-0.0032, 0.0022, "4.6"],
    [0.0041, -0.0028, "4.6"],
    [-0.0018, -0.0044, "4.8"],
    [0.0056, 0.0049, "4.5"],
    [-0.0046, -0.0019, "4.7"],
    [0.0012, -0.0055, "4.6"],
    [-0.0054, 0.0042, "4.5"],
    [0.0052, -0.0006, "4.7"],
    [-0.0007, 0.0054, "4.6"],
  ];
  return list.map((r, i) => {
    const [dLat, dLng, rating] = offsets[i % offsets.length];
    const point = { lat: Number((base.lat + dLat).toFixed(6)), lng: Number((base.lng + dLng).toFixed(6)) };
    const straight = Math.round(haversine(base, point));
    const walkingDistance = Math.round(straight * 1.25);
    const walkingDuration = Math.max(2, Math.round(walkingDistance / 75));
    const mid: GeoPoint = i % 2 === 0 ? { lat: base.lat, lng: point.lng } : { lat: point.lat, lng: base.lng };
    return {
      ...r,
      poi: {
        id: `demo-${i + 1}`,
        name: r.name.replace(/【.*?】/g, ""),
        address: r.address,
        point,
        distance: straight,
        walkingDistance,
        walkingDuration,
        walkingPath: [base, mid, point],
        walkingSource: "estimated",
        rating,
      },
    };
  });
}
