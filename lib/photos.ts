import type { Restaurant } from "./types";

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const BLOCKED_HOST_RE =
  /(699pic|nipic|vcg\.com|58pic|ibaotu|veer\.com|shutterstock|dreamstime|istockphoto|gettyimages|123rf|huaban|duitang|tukuppt|ooopic|pic\.netbian|gravatar)/i;
const BLOCKED_TITLE_RE = /(二维码|扫码|招聘|招工|营业执照|价格表|海报模板|矢量素材|平面图|户型图|地铁图|线路图)/;
const GENERIC_WORDS_RE = /(餐厅|饭店|饭馆|酒楼|酒家|美食|总店|旗舰店|老店|分店|本店|烧烤|火锅|面馆|小吃)/g;

type Candidate = {
  url: string;
  title: string;
  score: number;
};

function stripShopName(name: string): string {
  return name
    .replace(/【.*?】/g, "")
    .replace(/[（(][^）)]*[）)]/g, "")
    .replace(/[\s·・\-_|]+/g, " ")
    .trim();
}

function cleanCityName(city: string): string {
  return city
    .replace(/(特别行政区|自治区|自治州|地区|盟|市|县)$/, "")
    .trim();
}

function normalizeUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  let u = raw.trim().replace(/&amp;/g, "&");
  if (!u) return null;
  if (u.startsWith("//")) u = `https:${u}`;
  if (u.startsWith("http://")) {
    // 已知支持 HTTPS 的图床自动升级，避免混合内容拦截
    if (/(baidu\.com|qhimgs?\d?\.com|autonavi\.com|amap\.com)/i.test(u)) {
      u = `https://${u.slice(7)}`;
    } else {
      return null;
    }
  }
  if (!u.startsWith("https://")) return null;
  if (BLOCKED_HOST_RE.test(u)) return null;
  return u;
}

function goodDimensions(w?: number, h?: number): boolean {
  if (!w || !h || !Number.isFinite(w) || !Number.isFinite(h)) return true;
  if (w < 200 || h < 140) return false;
  const ratio = w / h;
  return ratio >= 0.52 && ratio <= 2.4;
}

function scoreTitle(title: string, coreShop: string, dishes: string[], city: string): number {
  if (!title) return 0;
  if (BLOCKED_TITLE_RE.test(title)) return -10;
  const t = title.toLowerCase();
  const coreCompact = coreShop.replace(/\s+/g, "").toLowerCase();
  if (coreCompact.length >= 2 && t.includes(coreCompact)) return 5;

  const sig = coreCompact.replace(GENERIC_WORDS_RE, "");
  if (sig.length >= 2) {
    if (t.includes(sig)) return 4;
    const chars = [...new Set(sig)];
    let hit = 0;
    for (const ch of chars) if (t.includes(ch)) hit++;
    if (hit >= Math.max(2, Math.ceil(chars.length * 0.65))) return 3;
  }

  for (const d of dishes) {
    const clean = d.replace(/\s+/g, "").toLowerCase();
    if (clean.length >= 2 && t.includes(clean)) return 2;
  }

  if (city && t.includes(city.toLowerCase()) && /(吃|菜|面|肉|锅|粉|粥|茶|甜品|小吃|店|美食|探店|点评)/.test(t)) {
    return 1;
  }
  return 0;
}

async function fetchJson(url: string, referer: string, timeoutMs = 4200): Promise<Record<string, unknown> | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent": UA,
        Referer: referer,
        Accept: "application/json, text/plain, */*",
        "Accept-Language": "zh-CN,zh;q=0.9",
      },
      signal: ctrl.signal,
    });
    if (!res.ok) return null;
    const text = await res.text();
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function searchBaidu(query: string, coreShop: string, dishes: string[], city: string): Promise<Candidate[]> {
  const qs = new URLSearchParams({
    tn: "resultjson_com",
    ipn: "rj",
    fp: "result",
    word: query,
    pn: "0",
    rn: "10",
  });
  const json = await fetchJson(`https://image.baidu.com/search/acjson?${qs}`, "https://image.baidu.com/");
  const list = Array.isArray(json?.data) ? (json.data as Record<string, unknown>[]) : [];
  const out: Candidate[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const rawUrl = item.thumbURL ?? item.middleURL ?? item.hoverURL;
    const url = normalizeUrl(rawUrl);
    if (!url) continue;
    const fromUrl = typeof item.fromURLHost === "string" ? item.fromURLHost : "";
    if (fromUrl && BLOCKED_HOST_RE.test(fromUrl)) continue;
    const w = Number(item.width);
    const h = Number(item.height);
    if (!goodDimensions(w, h)) continue;
    const title = String(item.fromPageTitleEnc ?? item.fromPageTitle ?? "").replace(/<[^>]+>/g, "");
    const score = scoreTitle(title, coreShop, dishes, city);
    if (score < 0) continue;
    out.push({ url, title, score });
  }
  return out;
}

async function search360(query: string, coreShop: string, dishes: string[], city: string): Promise<Candidate[]> {
  const qs = new URLSearchParams({ q: query, sn: "0", pn: "10" });
  const json = await fetchJson(`https://image.so.com/j?${qs}`, "https://image.so.com/");
  const list = Array.isArray(json?.list) ? (json.list as Record<string, unknown>[]) : [];
  const out: Candidate[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const url = normalizeUrl(item.thumb ?? item.img);
    if (!url) continue;
    const link = typeof item.link === "string" ? item.link : "";
    if (link && BLOCKED_HOST_RE.test(link)) continue;
    const w = Number(item.thumbWidth ?? item.width);
    const h = Number(item.thumbHeight ?? item.height);
    if (!goodDimensions(w, h)) continue;
    const title = String(item.title ?? "").replace(/<[^>]+>/g, "");
    const score = scoreTitle(title, coreShop, dishes, city);
    if (score < 0) continue;
    out.push({ url, title, score });
  }
  return out;
}

function pickBestUrls(candidates: Candidate[], existing: string[], maxCount = 3): string[] {
  const seen = new Set(existing);
  const sorted = [...candidates].sort((a, b) => b.score - a.score);
  const picked = [...existing];

  // 优先选标题与店名/菜品高度匹配的图片（score >= 2）
  for (const c of sorted) {
    if (picked.length >= maxCount) break;
    if (c.score < 2) continue;
    if (seen.has(c.url)) continue;
    seen.add(c.url);
    picked.push(c.url);
  }

  // 若仍为空，放宽到 score >= 1（同城美食相关），最多补 2 张
  if (picked.length === 0) {
    for (const c of sorted) {
      if (picked.length >= Math.min(2, maxCount)) break;
      if (c.score < 1) continue;
      if (seen.has(c.url)) continue;
      seen.add(c.url);
      picked.push(c.url);
    }
  }

  return picked;
}

async function fetchPhotosForOne(r: Restaurant, city: string): Promise<string[]> {
  const seed = (r.poi?.photos ?? []).map(normalizeUrl).filter((u): u is string => !!u).slice(0, 3);
  if (seed.length >= 3) return seed;

  const core = stripShopName(r.name);
  if (!core) return seed;
  const cleanCity = cleanCityName(city);
  const primaryQuery = cleanCity && !core.includes(cleanCity) ? `${cleanCity} ${core}` : core;

  let candidates = await searchBaidu(primaryQuery, core, r.must_order, cleanCity);
  let picked = pickBestUrls(candidates, seed, 3);

  // 百度结果不足 2 张时，用 360 图搜补充（经常能直接命中大众点评门店实拍）
  if (picked.length < 2) {
    const more = await search360(primaryQuery, core, r.must_order, cleanCity);
    candidates = [...candidates, ...more];
    picked = pickBestUrls(candidates, seed, 3);
  }

  // 若店名过偏导致 0 张命中，尝试用「店名 + 招牌菜」再找一次（至少 1 张也行）
  if (picked.length === 0 && r.must_order[0]) {
    const fallbackQuery = `${core} ${r.must_order[0]}`;
    const more = await searchBaidu(fallbackQuery, core, r.must_order, cleanCity);
    picked = pickBestUrls(more, seed, 2);
  }

  return picked.slice(0, 3);
}

/**
 * 并发为每家推荐门店抓取 1–3 张真实参考照片（高德官方图优先，自动补充真实图搜结果）。
 * 失败静默降级，绝不阻断选店流程。
 */
export async function attachPhotos(restaurants: Restaurant[], city: string): Promise<Restaurant[]> {
  const out = restaurants.map((r) => ({ ...r }));
  let cursor = 0;
  const worker = async () => {
    while (cursor < out.length) {
      const i = cursor++;
      try {
        const urls = await fetchPhotosForOne(out[i], city);
        if (urls.length > 0) out[i].photos = urls;
      } catch {
        /* 找不到图则不展示 */
      }
    }
  };
  await Promise.all([worker(), worker(), worker(), worker(), worker()]);
  return out;
}
