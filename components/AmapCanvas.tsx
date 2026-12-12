"use client";

import { useEffect, useRef } from "react";
import type { GeoPoint, Restaurant } from "@/lib/types";

type Props = {
  jsKey: string;
  securityCode?: string;
  center: GeoPoint;
  accuracy?: number;
  restaurants: Restaurant[];
  selected: number;
  onSelect: (index: number) => void;
  onFallback: () => void;
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AMapAny = any;

declare global {
  interface Window {
    AMap?: AMapAny;
    _AMapSecurityConfig?: { securityJsCode?: string };
  }
}

let scriptPromise: Promise<AMapAny> | null = null;

function loadAmapJs(jsKey: string, securityCode?: string): Promise<AMapAny> {
  if (typeof window === "undefined") return Promise.reject(new Error("no window"));
  if (window.AMap) return Promise.resolve(window.AMap);
  if (scriptPromise) return scriptPromise;
  if (securityCode) {
    window._AMapSecurityConfig = { securityJsCode: securityCode };
  }
  scriptPromise = new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = `https://webapi.amap.com/maps?v=2.0&key=${encodeURIComponent(jsKey)}`;
    s.async = true;
    s.onload = () => (window.AMap ? resolve(window.AMap) : reject(new Error("AMap missing")));
    s.onerror = () => {
      scriptPromise = null;
      reject(new Error("AMap script failed"));
    };
    document.head.appendChild(s);
  });
  return scriptPromise;
}

/**
 * 真实高德 JS API 2.0 极简灰白街道底图（amap://styles/whitesmoke）
 * 仅在配置了 NEXT_PUBLIC_AMAP_JS_KEY 时挂载；加载失败会自动触发 onFallback 回退到内置矢量地图。
 */
export default function AmapCanvas({
  jsKey,
  securityCode,
  center,
  accuracy,
  restaurants,
  selected,
  onSelect,
  onFallback,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<AMapAny>(null);
  const overlaysRef = useRef<AMapAny[]>([]);

  useEffect(() => {
    let cancelled = false;
    loadAmapJs(jsKey, securityCode)
      .then((AMap) => {
        if (cancelled || !containerRef.current) return;
        const map = new AMap.Map(containerRef.current, {
          zoom: 15,
          center: [center.lng, center.lat],
          mapStyle: "amap://styles/whitesmoke",
          showLabel: true,
          resizeEnable: true,
        });
        mapRef.current = map;
      })
      .catch(() => {
        if (!cancelled) onFallback();
      });

    return () => {
      cancelled = true;
      mapRef.current?.destroy?.();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jsKey, securityCode]);

  useEffect(() => {
    const map = mapRef.current;
    const AMap = window.AMap;
    if (!map || !AMap) return;

    if (overlaysRef.current.length) {
      map.remove(overlaysRef.current);
      overlaysRef.current = [];
    }

    const added: AMapAny[] = [];

    // 用户位置 + 精度圈
    const accCircle = new AMap.Circle({
      center: [center.lng, center.lat],
      radius: Math.max(25, Math.min(200, accuracy || 40)),
      fillColor: "#111111",
      fillOpacity: 0.08,
      strokeColor: "#111111",
      strokeOpacity: 0.25,
      strokeWeight: 1,
    });
    const userDot = new AMap.CircleMarker({
      center: [center.lng, center.lat],
      radius: 6,
      strokeColor: "#ffffff",
      strokeWeight: 2.5,
      fillColor: "#0f0f0f",
      fillOpacity: 1,
      zIndex: 120,
    });
    added.push(accCircle, userDot);

    // 选中门店的步行折线
    const active = restaurants[selected];
    if (active?.poi?.point) {
      const pathPts = active.poi.walkingPath?.length ? active.poi.walkingPath : [center, active.poi.point];
      const polyline = new AMap.Polyline({
        path: pathPts.map((p) => [p.lng, p.lat]),
        strokeColor: "#0f0f0f",
        strokeWeight: 3.5,
        strokeStyle: "dashed",
        strokeDasharray: [8, 6],
        lineJoin: "round",
        lineCap: "round",
        zIndex: 110,
      });
      added.push(polyline);
    }

    // 餐厅大头针
    restaurants.forEach((r, i) => {
      if (!r.poi?.point) return;
      const isAct = i === selected;
      const idx = String(i + 1).padStart(2, "0");
      const shortName = r.name.replace(/【.*?】/g, "").replace(/[（(][^）)]*[）)]/g, "").trim().slice(0, 9);
      const el = document.createElement("button");
      el.type = "button";
      el.className = `map-pin ${isAct ? "map-pin--active" : ""}`;
      el.style.position = "relative";
      el.style.transform = "none";
      el.innerHTML = `<span class="map-pin__badge">${idx}</span>${isAct ? `<span class="map-pin__name">${shortName}</span>` : ""}`;
      el.onclick = () => onSelect(i);

      const marker = new AMap.Marker({
        position: [r.poi.point.lng, r.poi.point.lat],
        content: el,
        anchor: "bottom-center",
        zIndex: isAct ? 150 : 100,
      });
      added.push(marker);
    });

    map.add(added);
    overlaysRef.current = added;
    map.setFitView(added, false, [56, 44, 56, 44], 16);
  }, [center, accuracy, restaurants, selected, onSelect]);

  return <div ref={containerRef} className="map-amap-host" />;
}
