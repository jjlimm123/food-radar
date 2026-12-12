# 觅食雷达 · Food Radar（公开可用版）

极简黑白设计风格的移动端「AI 实时定位全平台高分美食推荐器」（Next.js App Router + PWA）。

打开手机即自动高精度定位，支持**关键字搜索**与**「本地必吃」**筛选；服务端由支持联网搜索的大模型深度分析中国主流可靠点评平台（大众点评必吃榜/黑珍珠、高德扫街榜、美团、小红书、抖音心动餐厅、米其林/老字号）的真实文字评价与避雷差评，选出最值得去的 5–8 家，在**类 Google Maps 极简黑白地图**上标出精确步行距离与路线，点击即直跳**高德地图步行导航**。

## 公开多用户特性

- **开箱即用 + 自带 Key（BYOK）双模式**：站长配置公用 `AI_API_KEY` 后所有人打开即用；内置 IP 限流（默认每小时 20 次）与同商圈 10 分钟结果缓存防刷额度；同时支持访客在右上角「设置」填入个人 Key（仅存本机 `localStorage`，服务端不存储）。
- **高精度 GPS + 真实步行距离**：采用 `watchPosition` 高精度采样（收敛至 `±20m` 内即锁定）+ WGS-84 → GCJ-02 自动纠偏；配置 `AMAP_WEB_KEY` 后调用高德步行路径规划接口计算真实步行米数、耗时与折线路径。
- **类 Google Maps 极简黑白地图**：支持配置 `NEXT_PUBLIC_AMAP_JS_KEY` 加载高德 JS 2.0 极简灰白真实街道底图；未配置时自动降级为内置零 Key 交互矢量街区地图，拖拽/缩放/选点/步行路径全功能可用。
- **想去清单 & 一键分享 & PWA**：支持收藏餐厅到本地「想去清单」、调用手机原生分享发给微信/好友，以及添加到手机主屏幕全屏使用。

## 3 分钟公开上线指南（让所有人都能用）

### 方式一：Zeabur / Vercel 一键部署（推荐，自带 HTTPS，手机可直接定位与安装 PWA）

1. 将本项目代码推送到你的 GitHub 仓库。
2. 登录 **Zeabur**（国内访问更稳）或 **Vercel**，点击 **New Project → Import GitHub Repo** 导入本项目。
3. 在部署平台的 **Environment Variables** 中添加环境变量：
   - `AI_PROVIDER`：`qwen`（阿里云百炼，中文点评检索最准；也支持 `openai` 或 `gemini`）
   - `AI_API_KEY`：你的大模型 API Key
   - `AMAP_WEB_KEY`：高德开放平台「Web 服务」Key（用于精准定位、POI 核验与真实步行距离）
   - `NEXT_PUBLIC_AMAP_JS_KEY`（可选）：高德「Web 端 JS API」Key（开启真实街道灰白底图）
   - `RATE_LIMIT_PER_HOUR`：`20`（防止公用额度被刷）
   - `ALLOW_USER_API_KEY`：`true`（允许朋友/访客用自己的 Key）
4. 点击 Deploy，等待 1–2 分钟即可获得一个 `https://...` 公开网址，直接发给朋友在手机浏览器打开即可使用或「添加到主屏幕」。

> 注：Vercel 免费版 Serverless 函数最长执行时间受平台限制（建议开启 Pro 或使用 **Zeabur / Docker** 获得完整 180 秒联网检索超时支持）。

### 方式二：Docker 自托管

```bash
docker build -t food-radar .
docker run -d -p 3000:3000 --env-file .env.local --name food-radar food-radar
```

### 本地开发与演示

```bash
npm install
cp .env.example .env.local
# 不填 Key 想先预览完整流程，可在 .env.local 设置 AI_PROVIDER=mock
npm run dev
```

## 核心目录说明

```text
app/
  api/
    status/route.ts      # 暴露站点公开能力（是否配置公用 Key、限流、高德状态）
    geocode/route.ts     # 高精度逆地理编码（GPS→城市/商圈）与手动地址解析
    recommend/route.ts   # 限流 + 短时缓存 + 联网 AI 深度点评分析 + 高德步行路径（NDJSON 流）
components/
  FoodRadar.tsx          # 主流程、高精度 GPS 采样、关键字搜索、流式进度与视图切换
  FoodMap.tsx            # 类 Google Maps 极简黑白交互地图、编号大头针与步行路线
  AmapCanvas.tsx         # 可选的高德 JS 2.0 极简灰白真实街道底图
  RestaurantCard.tsx     # 餐厅卡片（步行距离、多平台印证、收藏、分享、高德步行导航）
  SettingsSheet.tsx      # 公开使用设置 & 个人 API Key（BYOK）抽屉
  WishlistSheet.tsx      # 本地「想去清单」收藏夹抽屉
lib/
  ai.ts                  # 多服务商联网搜索适配层（Qwen / OpenAI / Gemini / Mock + BYOK）
  prompt.ts              # 关键字 + 中国全平台真实点评深度分析 Prompt
  geo.ts                 # 高德逆/正地理编码、POI 核验、步行路径规划（/v3/direction/walking）
  ratelimit.ts           # 公用额度 IP 限流与短时结果缓存
  amapUri.ts             # 携带精确起终点的高德地图步行导航 URI 构造
```
