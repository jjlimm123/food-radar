"use client";
/* eslint-disable @next/next/no-img-element */

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { amapNavUrl } from "@/lib/amapUri";
import { formatDistance } from "@/lib/coords";
import type { GeoPoint, Restaurant } from "@/lib/types";
import { IconBookmark, IconCheck, IconClose, IconCopy, IconNavigate, IconPin, IconShare, IconWalk } from "./Icons";

type Props = {
  r: Restaurant;
  index: number;
  city: string;
  origin?: GeoPoint;
  selected?: boolean;
  saved?: boolean;
  onSelect?: () => void;
  onToggleSave?: () => void;
  onShare?: () => void;
  onCopy: (text: string) => void;
};

export default function RestaurantCard({
  r,
  index,
  city,
  origin,
  selected,
  saved,
  onSelect,
  onToggleSave,
  onShare,
  onCopy,
}: Props) {
  const [failedUrls, setFailedUrls] = useState<string[]>([]);
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);

  const idx = String(index + 1).padStart(2, "0");
  const href = amapNavUrl(r, city, origin);
  const address = r.address || r.poi?.address || "";
  const walkDist = r.poi?.walkingDistance ?? r.poi?.distance;
  const walkMin = r.poi?.walkingDuration;
  const navLabel = walkDist != null && walkDist <= 2500 ? "高德步行导航" : "高德导航";
  // 已有实测/算出的步行距离时，去掉 distance_or_area 中重复或冲突的「步行约 X 分钟」估算
  const areaOnly =
    walkDist != null
      ? r.distance_or_area
          .replace(/[·・\s]*步行.*$/, "")
          .replace(/[·・\s]*约\s*\d+(\.\d+)?\s*(公里|km|米|m).*$/i, "")
          .trim()
      : r.distance_or_area;

  const rawPhotos = r.photos ?? r.poi?.photos ?? [];
  const photos = rawPhotos.filter((u) => !failedUrls.includes(u)).slice(0, 3);
  const activeLightboxIdx = lightboxIdx != null && lightboxIdx < photos.length ? lightboxIdx : null;

  useEffect(() => {
    if (activeLightboxIdx == null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setLightboxIdx(null);
      else if (e.key === "ArrowRight" && photos.length > 1) {
        setLightboxIdx((cur) => (cur == null ? 0 : (cur + 1) % photos.length));
      } else if (e.key === "ArrowLeft" && photos.length > 1) {
        setLightboxIdx((cur) => (cur == null ? 0 : (cur - 1 + photos.length) % photos.length));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activeLightboxIdx, photos.length]);

  const markFailed = (url: string) => {
    setFailedUrls((prev) => (prev.includes(url) ? prev : [...prev, url]));
  };

  return (
    <li
      className={`card ${selected ? "card--selected" : ""}`}
      style={{ "--i": index } as React.CSSProperties}
      onClick={onSelect}
    >
      <div className="card__head">
        <span className="card__idx">{idx}</span>
        <span className="card__cat">{r.category}</span>
        {r.avg_price && <span className="card__price">{r.avg_price}</span>}
      </div>

      <h3 className="card__name">{r.name}</h3>

      {(walkDist != null || areaOnly) && (
        <p className="card__where">
          {walkDist != null ? (
            <span className="walk-badge">
              <IconWalk size={13} />
              步行 {formatDistance(walkDist)}
              {walkMin != null && <> · 约 {walkMin} 分钟</>}
              {r.poi?.walkingSource === "amap" && <em>实测</em>}
            </span>
          ) : (
            <IconPin size={14} />
          )}
          {areaOnly && (
            <>
              {walkDist != null && <span className="sep">·</span>}
              <span>{areaOnly}</span>
            </>
          )}
        </p>
      )}

      {r.platforms && r.platforms.length > 0 && (
        <div className="platforms" aria-label="交叉印证平台">
          {r.platforms.map((p) => (
            <span key={p}>{p}</span>
          ))}
        </div>
      )}

      {photos.length > 0 && (
        <div
          className={`card__photos card__photos--${photos.length}`}
          aria-label={`${r.name} 真实参考照片`}
        >
          {photos.map((url, pi) => (
            <button
              key={url}
              type="button"
              className="card__photo"
              aria-label={`查看大图：${r.name} 实拍 ${pi + 1}`}
              onClick={(e) => {
                e.stopPropagation();
                setLightboxIdx(pi);
              }}
            >
              <img
                src={url}
                alt={`${r.name} 实拍参考 ${pi + 1}`}
                loading="lazy"
                decoding="async"
                referrerPolicy="no-referrer"
                onError={() => markFailed(url)}
              />
            </button>
          ))}
        </div>
      )}

      {r.rating_summary && (
        <div className="card__block">
          <span className="label">多平台口碑</span>
          <p>{r.rating_summary}</p>
        </div>
      )}

      {r.must_order.length > 0 && (
        <div className="card__block">
          <span className="label">招牌必点</span>
          <ul className="dishes">
            {r.must_order.map((d) => (
              <li key={d}>{d}</li>
            ))}
          </ul>
        </div>
      )}

      {address && (
        <div className="card__addr">
          <span>{address}</span>
          <button
            type="button"
            className="iconbtn"
            aria-label={`复制 ${r.name} 的地址`}
            onClick={(e) => {
              e.stopPropagation();
              onCopy(`${r.name} ${address}`);
            }}
          >
            <IconCopy size={15} />
          </button>
        </div>
      )}

      {r.poi && (
        <div className="verify">
          <IconCheck size={13} />
          {r.poi.walkingSource === "amap" ? "高德精确核验" : "地图点位已标注"}
          {r.poi.rating && <> · 高德 {r.poi.rating} 分</>}
          {r.poi.cost && <> · 人均 ¥{Math.round(Number(r.poi.cost)) || r.poi.cost}</>}
        </div>
      )}

      <div className="card__cta-row">
        <a
          id={`nav-${idx}`}
          className="navbtn card__nav-main"
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => e.stopPropagation()}
          aria-label={`用高德地图导航到 ${r.name}`}
        >
          <IconNavigate size={15} />
          {navLabel}
          {walkDist != null && (
            <small>
              {formatDistance(walkDist)}
              {walkMin != null ? ` / ${walkMin}分钟` : ""}
            </small>
          )}
        </a>
        {onToggleSave && (
          <button
            type="button"
            className={`card__act ${saved ? "is-saved" : ""}`}
            aria-label={saved ? `取消收藏 ${r.name}` : `收藏 ${r.name}`}
            aria-pressed={saved}
            onClick={(e) => {
              e.stopPropagation();
              onToggleSave();
            }}
          >
            <IconBookmark size={16} filled={saved} />
          </button>
        )}
        {onShare && (
          <button
            type="button"
            className="card__act"
            aria-label={`分享 ${r.name}`}
            onClick={(e) => {
              e.stopPropagation();
              onShare();
            }}
          >
            <IconShare size={15} />
          </button>
        )}
      </div>

      {activeLightboxIdx != null &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="lightbox"
            role="dialog"
            aria-modal="true"
            aria-label={`${r.name} 实拍大图`}
            onClick={(e) => {
              e.stopPropagation();
              setLightboxIdx(null);
            }}
          >
            <div className="lightbox__bar" onClick={(e) => e.stopPropagation()}>
              <span className="lightbox__title">
                {r.name}
                <em>
                  {activeLightboxIdx + 1} / {photos.length}
                </em>
              </span>
              <button
                type="button"
                className="lightbox__close"
                aria-label="关闭大图"
                onClick={() => setLightboxIdx(null)}
              >
                <IconClose size={18} />
              </button>
            </div>
            <div className="lightbox__stage" onClick={(e) => e.stopPropagation()}>
              <img
                src={photos[activeLightboxIdx]}
                alt={`${r.name} 实拍大图 ${activeLightboxIdx + 1}`}
                referrerPolicy="no-referrer"
              />
            </div>
            {photos.length > 1 && (
              <div className="lightbox__thumbs" onClick={(e) => e.stopPropagation()}>
                {photos.map((u, ti) => (
                  <button
                    key={u}
                    type="button"
                    className={`lightbox__thumb ${ti === activeLightboxIdx ? "is-active" : ""}`}
                    aria-label={`切换到第 ${ti + 1} 张`}
                    onClick={() => setLightboxIdx(ti)}
                  >
                    <img src={u} alt="" referrerPolicy="no-referrer" />
                  </button>
                ))}
              </div>
            )}
          </div>,
          document.body,
        )}
    </li>
  );
}

