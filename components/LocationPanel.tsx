"use client";

import { useEffect, useRef, useState } from "react";
import type { PlaceInfo } from "@/lib/types";
import { IconCrosshair, IconEdit, IconRefresh } from "./Icons";

export type LocStatus = "locating" | "resolving" | "ready" | "error";

type Props = {
  place: PlaceInfo | null;
  status: LocStatus;
  message?: string;
  liveAccuracy?: number;
  onRelocate: () => void;
  onManual: (query: string) => Promise<void>;
  editing: boolean;
  setEditing: (v: boolean) => void;
};

function ManualLocationForm({
  initial,
  canCancel,
  onCancel,
  onManual,
}: {
  initial: string;
  canCancel: boolean;
  onCancel: () => void;
  onManual: (query: string) => Promise<void>;
}) {
  const [draft, setDraft] = useState(initial);
  const [submitting, setSubmitting] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = draft.trim();
    if (!q) return;
    setSubmitting(true);
    try {
      await onManual(q);
      onCancel();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form className="loc__form" onSubmit={submit}>
      <label htmlFor="manual-location" className="visually-hidden">
        手动输入位置
      </label>
      <input
        ref={inputRef}
        id="manual-location"
        className="input"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        placeholder="城市 + 商圈 / 街道，如：成都 太古里"
        enterKeyHint="done"
        autoComplete="off"
        maxLength={60}
      />
      <div className="loc__form-row">
        {canCancel && (
          <button type="button" className="textbtn textbtn--ghost" onClick={onCancel}>
            取消
          </button>
        )}
        <button id="manual-location-submit" type="submit" className="textbtn" disabled={!draft.trim() || submitting}>
          {submitting ? "解析中…" : "使用这个位置"}
        </button>
      </div>
    </form>
  );
}

export default function LocationPanel({
  place,
  status,
  message,
  liveAccuracy,
  onRelocate,
  onManual,
  editing,
  setEditing,
}: Props) {
  const initialDraft = place ? [place.city, place.area || place.district].filter(Boolean).join(" ") : "";

  const busy = status === "locating" || status === "resolving";
  const meta =
    place?.source === "gps"
      ? `高精度 GPS${place.accuracy ? ` ±${Math.round(place.accuracy)}m` : ""}`
      : place?.source === "manual"
        ? "手动设定"
        : "";

  return (
    <section className="loc" aria-labelledby="loc-label" aria-busy={busy}>
      <div className="loc__top">
        <span className="label" id="loc-label">
          {busy ? <span className="loc__dot" /> : <IconCrosshair size={13} />}
          精准定位
        </span>
        {meta && !busy && <span className="loc__meta">{meta}</span>}
      </div>

      {busy && !place && (
        <div style={{ marginTop: 16, display: "grid", gap: 10 }}>
          <div className="skeleton-line" style={{ width: "46%", height: 24 }} />
          <div className="skeleton-line" style={{ width: "70%" }} />
          <p className="loc__msg" style={{ marginTop: 2 }}>
            {status === "locating"
              ? liveAccuracy
                ? `正在锁定高精度 GPS（当前 ±${Math.round(liveAccuracy)}m）…`
                : "正在高精度采样 GPS 坐标…"
              : "正在逆地理编码识别街道与商圈…"}
          </p>
        </div>
      )}

      {place && (
        <>
          <h2 className="loc__city">
            {place.city || place.formatted || "未知城市"}
            {place.district && place.district !== place.city && <span>{place.district}</span>}
          </h2>
          {(place.area || place.street) && (
            <p className="loc__area">{[place.area, place.street].filter(Boolean).join(" · ")}</p>
          )}
          {place.point && (
            <p className="loc__coords">
              GCJ-02 {place.point.lat.toFixed(5)}°N, {place.point.lng.toFixed(5)}°E · 用于精确计算步行距离
            </p>
          )}
        </>
      )}

      {!busy && message && <p className="loc__msg">{message}</p>}

      {editing ? (
        <ManualLocationForm
          initial={initialDraft}
          canCancel={!!place}
          onCancel={() => setEditing(false)}
          onManual={onManual}
        />
      ) : (
        <div className="loc__actions">
          <button id="relocate-btn" type="button" className="textbtn" onClick={onRelocate} disabled={busy}>
            <IconRefresh size={14} />
            重新定位
          </button>
          <button id="edit-location-btn" type="button" className="textbtn" onClick={() => setEditing(true)}>
            <IconEdit size={14} />
            手动修改
          </button>
        </div>
      )}
    </section>
  );
}
