"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { amapNavUrl } from "@/lib/amapUri";
import { formatDistance } from "@/lib/coords";
import type { GeoPoint, Restaurant } from "@/lib/types";
import AmapCanvas from "./AmapCanvas";
import { IconCrosshair, IconNavigate, IconWalk } from "./Icons";

const AMAP_JS_KEY = (process.env.NEXT_PUBLIC_AMAP_JS_KEY || "").trim();
const AMAP_SEC = (process.env.NEXT_PUBLIC_AMAP_SECURITY_CODE || "").trim();

type Props = {
  restaurants: Restaurant[];
  origin?: GeoPoint;
  accuracy?: number;
  city: string;
  selected: number;
  onSelect: (index: number) => void;
};

type PinPoint = {
  index: number;
  point: GeoPoint;
  isApprox: boolean;
};

const W = 440;
const H = 340;
const PAD = 52;

/**
 * 类 Google Maps 的极简黑白交互地图：
 * - 展示用户实时定位点 + GPS 精度圈 + 餐厅编号大头针（01–08）
 * - 点击任意大头针高亮该店并绘制步行路径折线与步行耗时浮标
 * - 支持拖拽平移、按钮缩放与「回到我的位置」
 * - 若配置了 NEXT_PUBLIC_AMAP_JS_KEY，可扩展挂载高德 JS API 灰白底图（默认内置无 Key 矢量街区底图，保证国内与离线环境均零白屏）
 */
export default function FoodMap({ restaurants, origin, accuracy, city, selected, onSelect }: Props) {
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [useVectorFallback, setUseVectorFallback] = useState(false);
  const dragRef = useRef<{ x: number; y: number; px: number; py: number } | null>(null);
  const useLiveAmap = !!AMAP_JS_KEY && !useVectorFallback && restaurants.some((r) => !!r.poi?.point);

  // 为所有门店提取地图点位（优先高德核验真实坐标，无坐标时围绕中心合理排布）
  const { center, pins } = useMemo(() => {
    const verified = restaurants.map((r) => r.poi?.point).filter(Boolean) as GeoPoint[];
    const fallbackCenter: GeoPoint = origin ?? verified[0] ?? { lat: 31.224361, lng: 121.446195 };
    const ring: [number, number][] = [
      [0.0022, 0.0028],
      [-0.0026, 0.0024],
      [0.0034, -0.0022],
      [-0.0018, -0.0036],
      [0.0042, 0.0036],
      [-0.0038, -0.0016],
      [0.0012, -0.0044],
      [-0.0042, 0.0032],
      [0.0046, -0.0004],
      [-0.0006, 0.0048],
    ];
    const list: PinPoint[] = restaurants.map((r, i) => {
      if (r.poi?.point) return { index: i, point: r.poi.point, isApprox: false };
      const [dLat, dLng] = ring[i % ring.length];
      return {
        index: i,
        point: { lat: fallbackCenter.lat + dLat, lng: fallbackCenter.lng + dLng },
        isApprox: true,
      };
    });
    return { center: fallbackCenter, pins: list };
  }, [restaurants, origin]);

  // 计算等比例投影（米 -> 画布像素）
  const projection = useMemo(() => {
    const cosLat = Math.cos((center.lat * Math.PI) / 180);
    const toMeters = (p: GeoPoint) => ({
      mx: (p.lng - center.lng) * 111320 * cosLat,
      my: -(p.lat - center.lat) * 110540, // 屏幕 Y 轴向下，北为负
    });

    const allPoints: GeoPoint[] = [center, ...pins.map((p) => p.point)];
    for (const r of restaurants) {
      for (const pt of r.poi?.walkingPath ?? []) allPoints.push(pt);
    }

    const meters = allPoints.map(toMeters);
    let minX = Math.min(...meters.map((m) => m.mx));
    let maxX = Math.max(...meters.map((m) => m.mx));
    let minY = Math.min(...meters.map((m) => m.my));
    let maxY = Math.max(...meters.map((m) => m.my));

    // 至少覆盖 450m 视野，避免所有点太挤
    const spanX = Math.max(450, maxX - minX);
    const spanY = Math.max(360, maxY - minY);
    const midX = (minX + maxX) / 2;
    const midY = (minY + maxY) / 2;
    minX = midX - spanX / 2;
    maxX = midX + spanX / 2;
    minY = midY - spanY / 2;
    maxY = midY + spanY / 2;

    const baseScale = Math.min((W - PAD * 2) / (maxX - minX), (H - PAD * 2) / (maxY - minY));

    const project = (p: GeoPoint) => {
      const { mx, my } = toMeters(p);
      return {
        x: W / 2 + (mx - midX) * baseScale * zoom + pan.x,
        y: H / 2 + (my - midY) * baseScale * zoom + pan.y,
      };
    };

    const pxPerMeter = baseScale * zoom;
    return { project, pxPerMeter };
  }, [center, pins, restaurants, zoom, pan]);

  // 选中店变化时，若目标点跑出视口则轻柔复位
  const resetView = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, []);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("button, a")) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y };
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    setPan({
      x: dragRef.current.px + (e.clientX - dragRef.current.x),
      y: dragRef.current.py + (e.clientY - dragRef.current.y),
    });
  };

  const onPointerUp = () => {
    dragRef.current = null;
  };

  const active = restaurants[selected] ?? restaurants[0];
  const activePin = pins[selected] ?? pins[0];
  const userXY = projection.project(center);

  // 当前选中餐厅的步行路线折线
  const routePolyline = useMemo(() => {
    if (!activePin) return "";
    const pts = active?.poi?.walkingPath?.length ? active.poi.walkingPath : [center, activePin.point];
    return pts
      .map((p) => {
        const xy = projection.project(p);
        return `${xy.x.toFixed(1)},${xy.y.toFixed(1)}`;
      })
      .join(" ");
  }, [active, activePin, center, projection]);

  // 比例尺（动态挑选 50m / 100m / 200m / 500m / 1km）
  const scaleBar = useMemo(() => {
    const candidates = [50, 100, 200, 300, 500, 1000, 2000, 5000];
    const targetMeters = 72 / Math.max(0.001, projection.pxPerMeter);
    const chosen = candidates.reduce((best, c) =>
      Math.abs(c - targetMeters) < Math.abs(best - targetMeters) ? c : best,
    );
    const widthPx = Math.max(36, Math.min(110, chosen * projection.pxPerMeter));
    return { label: formatDistance(chosen), widthPx };
  }, [projection.pxPerMeter]);

  // GPS 精度圈半径（限制在合理像素区间）
  const accuracyPx =
    accuracy && accuracy > 0 ? Math.max(12, Math.min(54, accuracy * projection.pxPerMeter)) : 18;

  const activeWalkDist = active?.poi?.walkingDistance ?? active?.poi?.distance;
  const activeWalkMin = active?.poi?.walkingDuration;
  const navHref = active ? amapNavUrl(active, city, origin) : "#";

  // 街区网格线随平移/缩放移动，提供真实地图空间参考
  const gridStep = Math.max(28, Math.min(84, 200 * projection.pxPerMeter));
  const offsetX = ((userXY.x % gridStep) + gridStep) % gridStep;
  const offsetY = ((userXY.y % gridStep) + gridStep) % gridStep;

  return (
    <div className="map-shell" aria-label="周边高分美食地图">
      <div
        className="map-canvas"
        onPointerDown={useLiveAmap ? undefined : onPointerDown}
        onPointerMove={useLiveAmap ? undefined : onPointerMove}
        onPointerUp={useLiveAmap ? undefined : onPointerUp}
        onPointerCancel={useLiveAmap ? undefined : onPointerUp}
      >
        {useLiveAmap ? (
          <AmapCanvas
            jsKey={AMAP_JS_KEY}
            securityCode={AMAP_SEC || undefined}
            center={center}
            accuracy={accuracy}
            restaurants={restaurants}
            selected={selected}
            onSelect={onSelect}
            onFallback={() => setUseVectorFallback(true)}
          />
        ) : (
          <>
            <svg className="map-svg" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid slice" aria-hidden="true">
              <defs>
                <pattern
                  id="city-grid"
                  width={gridStep}
                  height={gridStep}
                  x={offsetX}
                  y={offsetY}
                  patternUnits="userSpaceOnUse"
                >
                  <path
                    d={`M ${gridStep} 0 L 0 0 0 ${gridStep}`}
                    fill="none"
                    stroke="hsl(0 0% 89%)"
                    strokeWidth="1"
                  />
                  <rect
                    x={gridStep * 0.14}
                    y={gridStep * 0.14}
                    width={gridStep * 0.3}
                    height={gridStep * 0.24}
                    rx="2"
                    fill="hsl(0 0% 93%)"
                  />
                  <rect
                    x={gridStep * 0.56}
                    y={gridStep * 0.52}
                    width={gridStep * 0.32}
                    height={gridStep * 0.32}
                    rx="2"
                    fill="hsl(0 0% 94%)"
                  />
                </pattern>
              </defs>

              {/* 极简灰白街区底图 */}
              <rect width={W} height={H} fill="hsl(45 8% 96%)" />
              <rect width={W} height={H} fill="url(#city-grid)" />

              {/* 主干道十字与环线（锚定用户位置） */}
              <line x1={0} y1={userXY.y} x2={W} y2={userXY.y} stroke="#ffffff" strokeWidth="6" />
              <line x1={userXY.x} y1={0} x2={userXY.x} y2={H} stroke="#ffffff" strokeWidth="6" />
              <circle
                cx={userXY.x}
                cy={userXY.y}
                r={Math.max(40, 500 * projection.pxPerMeter)}
                fill="none"
                stroke="hsl(0 0% 84%)"
                strokeWidth="1"
                strokeDasharray="4 4"
              />
              <circle
                cx={userXY.x}
                cy={userXY.y}
                r={Math.max(80, 1000 * projection.pxPerMeter)}
                fill="none"
                stroke="hsl(0 0% 87%)"
                strokeWidth="1"
                strokeDasharray="4 6"
              />

              {/* 选中餐厅的步行路线 */}
              {routePolyline && (
                <>
                  <polyline
                    points={routePolyline}
                    fill="none"
                    stroke="#ffffff"
                    strokeWidth="6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <polyline
                    points={routePolyline}
                    fill="none"
                    stroke="hsl(0 0% 8%)"
                    strokeWidth="2.8"
                    strokeDasharray="6 5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </>
              )}

              {/* 用户定位精度圈与中心点 */}
              <circle cx={userXY.x} cy={userXY.y} r={accuracyPx} fill="hsl(0 0% 10% / 0.08)" stroke="hsl(0 0% 10% / 0.25)" strokeWidth="1" />
              <circle cx={userXY.x} cy={userXY.y} r="7" fill="#ffffff" />
              <circle cx={userXY.x} cy={userXY.y} r="4.5" fill="hsl(0 0% 6%)" />
            </svg>

            {/* 餐厅编号大头针（可点击选择） */}
            <div className="map-pins">
              {pins.map((pin) => {
                const xy = projection.project(pin.point);
                const isActive = pin.index === selected;
                const r = restaurants[pin.index];
                const idxLabel = String(pin.index + 1).padStart(2, "0");
                const leftPct = (xy.x / W) * 100;
                const topPct = (xy.y / H) * 100;
                if (leftPct < -12 || leftPct > 112 || topPct < -12 || topPct > 112) return null;
                return (
                  <button
                    key={`${r.name}-${pin.index}`}
                    id={`map-pin-${idxLabel}`}
                    type="button"
                    className={`map-pin ${isActive ? "map-pin--active" : ""}`}
                    style={{ left: `${leftPct}%`, top: `${topPct}%` }}
                    onClick={() => onSelect(pin.index)}
                    aria-label={`选择第 ${pin.index + 1} 家：${r.name}`}
                    aria-pressed={isActive}
                  >
                    <span className="map-pin__badge">{idxLabel}</span>
                    {isActive && (
                      <span className="map-pin__name">
                        {r.name.replace(/【.*?】/g, "").replace(/[（(][^）)]*[）)]/g, "").trim().slice(0, 10)}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {/* 右侧缩放与复位控件 */}
            <div className="map-controls">
              <button
                type="button"
                className="map-ctrl"
                aria-label="放大地图"
                onClick={() => setZoom((z) => Math.min(2.6, Number((z * 1.25).toFixed(2))))}
              >
                +
              </button>
              <button
                type="button"
                className="map-ctrl"
                aria-label="缩小地图"
                onClick={() => setZoom((z) => Math.max(0.6, Number((z / 1.25).toFixed(2))))}
              >
                −
              </button>
              <button type="button" className="map-ctrl" aria-label="回到我的位置" onClick={resetView}>
                <IconCrosshair size={14} />
              </button>
            </div>

            {/* 左下角比例尺 */}
            <div className="map-scale" aria-hidden="true">
              <span style={{ width: `${scaleBar.widthPx}px` }} />
              <em>{scaleBar.label}</em>
            </div>
          </>
        )}

        {/* 左上角位置图例 + 右上角实时步行耗时浮标（永不遮挡大头针） */}
        <div className="map-hud-top">
          <span className="map-tag">
            <span className="map-tag__dot" />
            我的位置{accuracy ? ` ±${Math.round(accuracy)}m` : ""}
          </span>
          {(activeWalkDist != null || activeWalkMin != null) && (
            <span className="map-walk-hud">
              <IconWalk size={12} />
              {activeWalkDist != null && <span>{formatDistance(activeWalkDist)}</span>}
              {activeWalkMin != null && <span>· {activeWalkMin} 分钟</span>}
            </span>
          )}
        </div>
      </div>

      {/* 底部快速切换条（类 Google Maps 底部卡片指示器） */}
      <div className="map-strip" role="tablist" aria-label="推荐门店切换">
        {restaurants.map((r, i) => {
          const idxLabel = String(i + 1).padStart(2, "0");
          const walkMin = r.poi?.walkingDuration;
          const isActive = i === selected;
          const shortName = r.name.replace(/【.*?】/g, "").replace(/[（(][^）)]*[）)]/g, "").trim();
          return (
            <button
              key={`${r.name}-tab-${i}`}
              type="button"
              role="tab"
              aria-selected={isActive}
              className={`map-strip__item ${isActive ? "is-active" : ""}`}
              onClick={() => onSelect(i)}
            >
              <b>{idxLabel}</b>
              <span className="map-strip__name">{shortName}</span>
              {walkMin != null && <em>{walkMin}分</em>}
            </button>
          );
        })}
      </div>

      {/* 选定门店即刻跳转栏 */}
      {active && (
        <div className="map-quickbar">
          <div className="map-quickbar__info">
            <div className="map-quickbar__title">
              <span className="card__idx">{String(selected + 1).padStart(2, "0")}</span>
              <strong>{active.name}</strong>
            </div>
            <p className="map-quickbar__sub">
              {activeWalkDist != null
                ? `步行 ${formatDistance(activeWalkDist)}${activeWalkMin ? ` · 约 ${activeWalkMin} 分钟` : ""}`
                : active.distance_or_area || active.address}
              {active.poi?.walkingSource === "amap" ? "（高德实测）" : ""}
              {active.avg_price ? ` · ${active.avg_price}` : ""}
            </p>
          </div>
          <a
            id="map-direct-amap"
            className="map-quickbar__btn"
            href={navHref}
            target="_blank"
            rel="noopener noreferrer"
          >
            <IconNavigate size={14} />
            去高德导航
          </a>
        </div>
      )}
    </div>
  );
}
