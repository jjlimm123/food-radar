/** 统一坐标系：GCJ-02（高德 / 国测局坐标），与高德地图 URI 保持一致 */
export type GeoPoint = { lat: number; lng: number };

export type PlaceInfo = {
  /** 城市，如「北京市」 */
  city: string;
  /** 区县，如「朝阳区」 */
  district: string;
  /** 商圈 / 街道 / 片区，如「三里屯」 */
  area: string;
  /** 道路门牌，如「工体北路 8 号」 */
  street: string;
  /** 完整地址 */
  formatted: string;
  /** GCJ-02 坐标；手动输入且无法解析时为空 */
  point?: GeoPoint;
  /** 定位精度（米），仅 GPS 定位时存在 */
  accuracy?: number;
  source: "gps" | "manual";
};

/** AI 返回的单家店（严格对应 Prompt 中约定的 JSON 字段） */
export type Restaurant = {
  name: string;
  category: string;
  rating_summary: string;
  must_order: string[];
  avg_price: string;
  distance_or_area: string;
  address: string;
  /** 交叉印证的中国点评平台（大众点评 / 高德地图 / 美团 / 小红书 / 抖音 / 米其林等） */
  platforms?: string[];
  /** 真实门店/菜品参考照片（1–3 张） */
  photos?: string[];
  /** 服务端用高德 POI 检索 + 步行路径规划核验后补充的数据 */
  poi?: VerifiedPoi;
};

export type VerifiedPoi = {
  id: string;
  name: string;
  address: string;
  point: GeoPoint;
  /** 距用户直线距离（米） */
  distance?: number;
  /** 真实步行距离（米，高德步行路径规划或估算） */
  walkingDistance?: number;
  /** 预计步行耗时（分钟） */
  walkingDuration?: number;
  /** 步行路线折线点（GCJ-02），用于在地图上绘制步行路径 */
  walkingPath?: GeoPoint[];
  /** 步行距离来源：amap = 高德步行路径实测；estimated = 坐标折算 */
  walkingSource?: "amap" | "estimated";
  /** 高德评分 */
  rating?: string;
  /** 高德人均 */
  cost?: string;
  /** 高德 POI 官方实拍图 */
  photos?: string[];
};

export type Source = { title: string; url: string };

export type TagDetail = {
  id: string;
  label: string;
  hint?: string;
};

export type RecommendRequest = {
  place: {
    city: string;
    district?: string;
    area?: string;
    street?: string;
    formatted?: string;
    point?: GeoPoint;
  };
  tags: string[];
  /** 动态地域标签详情（来自地区热榜或 AI 生成） */
  tagDetails?: TagDetail[];
  /** 用户自定义搜索关键字（菜品、菜系、场景、忌口等），帮助 AI 精准聚焦检索与点评分析 */
  keyword?: string;
  budget: string;
  range: string;
  /** 客户端本地时间（ISO），用于判断营业时间 / 夜宵 */
  clientTime?: string;
};

export type RecommendMeta = {
  provider: string;
  model: string;
  mock: boolean;
  verified: boolean;
  generatedAt: string;
};

/** 后端 → 前端 的 NDJSON 流事件 */
export type StreamEvent =
  | { type: "status"; text: string }
  | { type: "search"; query: string }
  | { type: "result"; restaurants: Restaurant[]; sources: Source[]; meta: RecommendMeta }
  | { type: "error"; message: string };
