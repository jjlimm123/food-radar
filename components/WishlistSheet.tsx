"use client";

import { amapNavUrl } from "@/lib/amapUri";
import type { GeoPoint, Restaurant } from "@/lib/types";
import { IconClose, IconNavigate, IconShare } from "./Icons";

export type SavedSpot = {
  id: string;
  city: string;
  savedAt: string;
  restaurant: Restaurant;
};

type Props = {
  open: boolean;
  items: SavedSpot[];
  origin?: GeoPoint;
  onRemove: (id: string) => void;
  onShare: (r: Restaurant, city: string) => void;
  onClose: () => void;
};

export default function WishlistSheet({ open, items, origin, onRemove, onShare, onClose }: Props) {
  if (!open) return null;
  return (
    <div className="sheet-backdrop" role="presentation" onClick={onClose}>
      <div
        className="sheet sheet--tall"
        role="dialog"
        aria-modal="true"
        aria-labelledby="wishlist-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sheet__head">
          <h3 id="wishlist-title">想去清单（{items.length}）</h3>
          <button type="button" className="iconbtn" aria-label="关闭想去清单" onClick={onClose}>
            <IconClose size={16} />
          </button>
        </div>

        {items.length === 0 ? (
          <p className="sheet__empty">还没有收藏的餐厅。点击任意餐厅卡片上的「收藏」，就会保存在这里方便随时导航。</p>
        ) : (
          <ul className="wishlist">
            {items.map((item) => {
              const r = item.restaurant;
              const href = amapNavUrl(r, item.city, origin);
              return (
                <li key={item.id} className="wishlist__item">
                  <div className="wishlist__top">
                    <strong>{r.name}</strong>
                    {r.avg_price && <span className="card__price">{r.avg_price}</span>}
                  </div>
                  <p className="wishlist__sub">
                    {[item.city, r.category, r.address].filter(Boolean).join(" · ")}
                  </p>
                  <div className="wishlist__actions">
                    <a className="map-quickbar__btn" href={href} target="_blank" rel="noopener noreferrer">
                      <IconNavigate size={13} />
                      高德导航
                    </a>
                    <button type="button" className="textbtn" onClick={() => onShare(r, item.city)}>
                      <IconShare size={13} />
                      分享
                    </button>
                    <button
                      type="button"
                      className="textbtn textbtn--ghost"
                      onClick={() => onRemove(item.id)}
                    >
                      移除
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
