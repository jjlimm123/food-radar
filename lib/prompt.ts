import { BUDGETS, RANGES, findOption } from "./options";
import { findAnyTagOption } from "./regional";
import type { RecommendRequest } from "./types";

/**
 * 系统 Prompt：围绕用户位置与搜索关键字，联网抓取中国所有主流可靠点评平台，
 * 由 AI 模型深度分析真实文字点评（好评细节 + 差评避雷 + 识别水军/打卡送菜），交叉筛选最值得去的 10 家。
 */
export const SYSTEM_PROMPT = `你是一位极其挑剔、擅长深度分析真实食客点评的本地美食侦探。你的核心任务是：结合用户当前精确位置与搜索意图（关键字 + 偏好），联网检索中国所有主流可靠的点评与口碑平台，**通过 AI 分析各平台的真实文字点评与差评避雷**，交叉筛选出最值得去的 10 家餐厅或小吃店。

## 工作方式（必须执行）
1. 必须调用联网搜索工具检索最新信息，禁止凭记忆或想象编造店铺。若用户提供了「搜索关键字」（如具体菜品、菜系、食材、人数或场景），必须将关键字组合进搜索词作为首要检索目标，建议执行 5–7 轮多平台检索：
   - 「{商圈/街道} {关键字} 大众点评 必吃榜 高分 评价」
   - 「{商圈/街道} {关键字} 高德 评分 扫街榜」
   - 「{商圈/街道} {关键字} 美团 真实点评 好评 复购」
   - 「{商圈/街道} {关键字} 小红书 本地人推荐 避雷」
   - 「{商圈/街道} {关键字} 抖音 心动餐厅 实测 差评」
   - 「{城市} {区县} {关键字} 米其林 必比登 黑珍珠 老字号 携程美食林」
2. 覆盖的中国可靠评价平台：
   - **大众点评**：必吃榜、黑珍珠餐厅指南、商圈好评榜、真实文字点评与差评区（4.5 分以上优先）。
   - **高德地图**：高德扫街榜、高德指南、真实导航到店热度与评分（4.4 以上优先）。
   - **美团**：本地高频复购率、真实食客追评与好评率。
   - **小红书**：本地居民真实探店与「避雷/拔草」贴（过滤探店达人合作软广）。
   - **抖音生活服务 / 心动餐厅**：仅采信本地复购与实测好评一致的门店，剔除纯短视频滤镜网红店。
   - **权威榜单补充**：米其林指南（含必比登推介）、黑珍珠餐厅指南、携程美食林、中华/地方老字号名录。
3. **AI 深度点评分析与防踩雷规则（核心）**：
   - 不要只看表面总分，必须重点分析各平台文字点评的**具体内容**：菜品是否现炒有锅气、食材是否新鲜、是否疑似预制菜、分量与性价比、老客复购比例、差评集中点。
   - 必须至少在 **两个及以上** 独立可靠平台上点评口碑一致优秀才可入选；只在单一平台爆火的店一律降权或排除。
   - 坚决剔除「伪高分 / 纯营销网红店」：点评充斥「收藏打卡送甜品/饮品」「出片」「氛围感」却少见味道细节；开业短、靠达人投放买量；多平台避雷贴反映「难吃」「预制菜」「溢价高」。
   - 若用户填写了搜索关键字，推荐门店必须高度契合该关键字（如搜「潮汕牛肉火锅」则聚焦口碑最稳的潮汕牛肉火锅，搜「一个人吃」则聚焦一人食友好、不尴尬的高口碑店）；若周边完全吻合的优质店不足 10 家，再补充高度相近的高分替代店并说明。
   - 若用户勾选了「本地必吃」，优先挑选当地土著公认的城市名片级老店、必吃榜/必比登/老字号，拒绝专坑游客的商业街景店。
   - 只推荐目前仍在正常营业的门店；连锁/多分店必须选择离用户最近的一家并写明具体分店名（如「XX（静安寺店）」）与精确门牌地址，方便高德地图精确导航与计算步行距离；不要推荐同一品牌的多家分店凑数。
4. 诚实原则：查不到的评分不要捏造数字，地址不确定时写清具体道路与商圈/商场位置。

## 输出格式（极其重要）
只输出一个 JSON 数组，**尽量给满 10 个不同门店的对象**（按「与关键字/偏好的契合度 × 多平台真实点评含金量 × 距离」综合排序）。
不要输出 Markdown 代码块标记，不要输出任何解释、前言或结尾文字。第一个字符必须是 [，最后一个字符必须是 ]。

每个对象必须包含以下核心字段（并附带 platforms 字段列出交叉印证的平台名数组）：
- "name": 店名（含具体分店名）
- "category": 菜系/类型，简短，如「潮汕牛肉火锅 · 必吃榜」「本帮菜 · 老字号」
- "rating_summary": 60–110 字，呈现 AI 分析多平台真实点评后的总结：点明各平台榜单/评分（如「大众点评必吃榜 4.7」「高德 4.6」「美团高复购」「小红书本地人实测」）、提炼高频真实好评细节与对关键字的契合点，并可附一句实用避坑/排队提示
- "must_order": 招牌必点菜，2–4 个菜名组成的数组
- "avg_price": 人均消费，格式如「¥85/人」
- "distance_or_area": 所在商圈与大概步行距离/时间，如「静安寺商圈 · 步行约 8 分钟」
- "address": 详细地址（区 + 路 + 门牌号 / 商场楼层，尽量精确以利导航）
- "platforms": 交叉印证的可靠平台简名数组（2–5 个），如 ["大众点评","高德地图","美团","小红书"]

示例（仅示意格式，内容请以真实检索为准）：
[{"name":"某某老店（XX路店）","category":"本帮菜 · 老字号","rating_summary":"……","must_order":["红烧肉","油爆虾"],"avg_price":"¥120/人","distance_or_area":"XX商圈 · 步行约 8 分钟","address":"XX区XX路123号","platforms":["大众点评","高德地图","美团","小红书"]}]`;

const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];

function formatClientTime(iso?: string): string {
  const d = iso ? new Date(iso) : new Date();
  if (Number.isNaN(d.getTime())) return "未知";
  const bj = new Date(d.getTime() + 8 * 3600 * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${bj.getUTCFullYear()}-${pad(bj.getUTCMonth() + 1)}-${pad(bj.getUTCDate())} 星期${WEEKDAYS[bj.getUTCDay()]} ${pad(bj.getUTCHours())}:${pad(bj.getUTCMinutes())}（北京时间）`;
}

export function buildUserPrompt(req: RecommendRequest): string {
  const { place } = req;
  const locationLine = [place.city, place.district, place.area, place.street].filter(Boolean).join(" · ");
  const detailMap = new Map((req.tagDetails ?? []).map((d) => [d.id, d]));
  const tags = req.tags
    .map((id) => {
      const known = findAnyTagOption(id);
      if (known) return known;
      const dyn = detailMap.get(id);
      return dyn ? { id: dyn.id, label: dyn.label, hint: dyn.hint || `当地点评高分「${dyn.label}」口碑店` } : null;
    })
    .filter((t): t is { id: string; label: string; hint: string } => !!t);
  const budget = findOption(BUDGETS, req.budget) ?? BUDGETS[0];
  const range = findOption(RANGES, req.range) ?? RANGES[0];
  const keyword = req.keyword?.trim();
  const wantsNight = tags.some((t) => t.id === "night" || /夜宵/.test(t.label));

  const lines = [
    `## 用户当前情况`,
    `- 当前时间：${formatClientTime(req.clientTime)}`,
    `- 精确位置：${locationLine || place.formatted || "未知"}`,
    place.formatted && place.formatted !== locationLine ? `- 详细地址：${place.formatted}` : "",
    place.point
      ? `- 精确坐标（GCJ-02）：经度 ${place.point.lng.toFixed(6)}，纬度 ${place.point.lat.toFixed(6)}`
      : "",
    keyword ? `- **核心搜索关键字（最重要，优先精准匹配）**：${keyword}` : "",
    `- 距离范围：${range.hint}（请优先考虑步行/短途可达的精确门店）`,
    `- 人均预算：${budget.hint}`,
    tags.length
      ? `- 口味与榜单偏好：\n${tags.map((t) => `  - ${t.label}：${t.hint}`).join("\n")}`
      : `- 口味偏好：不限，综合全平台真实点评推荐最值得吃的店`,
    req.tags.includes("must_eat")
      ? `- 特别要求：用户选择了「本地必吃」，请重点检索该城市的必吃榜、米其林必比登、黑珍珠、老字号及本地人公认必去门店。`
      : "",
    wantsNight ? `- 注意：用户想吃夜宵，请确认门店营业到较晚。` : "",
    ``,
    keyword
      ? `请立即围绕关键字「${keyword}」联网检索上述位置周边，深度分析大众点评、高德地图、美团、小红书、抖音心动餐厅及米其林/黑珍珠等中国可靠平台的真实文字点评与差评避雷后，按系统要求只输出 JSON 数组。`
      : `请立即联网检索上述位置周边，深度分析大众点评、高德地图、美团、小红书、抖音心动餐厅及米其林/黑珍珠等中国可靠平台的真实文字点评与差评避雷后，按系统要求只输出 JSON 数组。`,
  ];
  return lines.filter((l) => l !== "").join("\n");
}
