/**
 * 筛选项定义 —— 前端渲染与后端 Prompt 共用同一份数据，保证语义一致。
 */

export type Option = {
  id: string;
  label: string;
  /** 给 AI 的更精确的语义描述 */
  hint: string;
};

export const TAGS: Option[] = [
  {
    id: "must_eat",
    label: "本地必吃",
    hint: "当地人公认不得不吃的城市名片级餐厅、大众点评必吃榜/黑珍珠/米其林必比登/非遗老字号，坚决避开游客陷阱与纯营销店",
  },
  {
    id: "classic",
    label: "正餐老店",
    hint: "开业多年、本地人常去的正餐馆或老字号，适合好好吃一顿",
  },
  {
    id: "snack",
    label: "地道小吃",
    hint: "本地特色小吃、苍蝇馆子、面馆粉店、早点铺，重在地道不在装修",
  },
  {
    id: "spicy",
    label: "重口味/辣味",
    hint: "川湘菜、火锅、烧烤、江湖菜等重口或辣味菜系",
  },
  {
    id: "dessert",
    label: "咖啡甜品",
    hint: "精品咖啡、甜品、烘焙、糖水铺、茶饮中口碑扎实的店",
  },
  {
    id: "night",
    label: "夜宵",
    hint: "营业至 22:00 以后的夜宵店，如烧烤、小龙虾、粥粉面、大排档",
  },
];

export const BUDGETS: Option[] = [
  { id: "any", label: "不限", hint: "人均预算不限" },
  { id: "lt50", label: "¥50 内", hint: "人均 50 元以内" },
  { id: "50-100", label: "¥50–100", hint: "人均 50–100 元" },
  { id: "100-200", label: "¥100–200", hint: "人均 100–200 元" },
  { id: "gt200", label: "¥200+", hint: "人均 200 元以上" },
];

export const RANGES: (Option & { meters: number })[] = [
  { id: "walk", label: "步行可达", hint: "步行 15 分钟以内（约 1 公里）", meters: 1200 },
  { id: "3km", label: "3 公里", hint: "3 公里以内，骑车或短途打车可达", meters: 3000 },
  { id: "5km", label: "5 公里", hint: "5 公里以内", meters: 5000 },
  { id: "city", label: "全城", hint: "不限距离，在全城范围内挑最值得专程去的店", meters: 30000 },
];

export const DEFAULT_BUDGET = "any";
export const DEFAULT_RANGE = "walk";

export function findOption<T extends Option>(list: T[], id: string | undefined): T | undefined {
  return list.find((o) => o.id === id);
}
