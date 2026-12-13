"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { amapNavUrl } from "@/lib/amapUri";
import { BUDGETS, DEFAULT_BUDGET, DEFAULT_RANGE, RANGES, TAGS, type Option } from "@/lib/options";
import { DEFAULT_KEYWORD_HINTS, matchRegionalProfile } from "@/lib/regional";
import type { PlaceInfo, RecommendMeta, Restaurant, Source, StreamEvent } from "@/lib/types";
import FoodMap from "./FoodMap";
import {
  BrandGlyph,
  IconArrow,
  IconBookmark,
  IconClose,
  IconInfo,
  IconList,
  IconMap,
  IconRefresh,
  IconSearch,
  IconSettings,
} from "./Icons";
import InstallButton from "./InstallButton";
import LocationPanel, { type LocStatus } from "./LocationPanel";
import RestaurantCard from "./RestaurantCard";
import SettingsSheet, { type ServerStatus, type UserAiSettings } from "./SettingsSheet";
import WishlistSheet, { type SavedSpot } from "./WishlistSheet";

type Phase = "idle" | "loading" | "done" | "error";
type ViewMode = "map" | "list";

type Saved = {
  restaurants: Restaurant[];
  sources: Source[];
  meta: RecommendMeta;
  place: PlaceInfo;
  keyword?: string;
};

const PREFS_KEY = "food-radar:prefs:v2";
const LAST_KEY = "food-radar:last:v2";
const WISHLIST_KEY = "food-radar:wishlist:v1";
const USER_AI_KEY = "food-radar:user-ai:v1";
const LAST_TTL = 6 * 3600 * 1000;
const DEFAULT_USER_AI: UserAiSettings = { provider: "qwen", apiKey: "", model: "" };

type RemoteTags = {
  key: string;
  region: string;
  tags: Option[];
  keywordHints: string[];
};

function spotKey(r: Restaurant, city: string): string {
  return `${city}::${r.name}`.toLowerCase();
}

function timeLabel(iso: string) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ""
    : d.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
}

export default function FoodRadar() {
  /* ---------------- location ---------------- */
  const [place, setPlace] = useState<PlaceInfo | null>(null);
  const [locStatus, setLocStatus] = useState<LocStatus>("locating");
  const [locMsg, setLocMsg] = useState<string>();
  const [liveAccuracy, setLiveAccuracy] = useState<number>();
  const [editing, setEditing] = useState(false);

  /* ---------------- preferences ---------------- */
  const [keyword, setKeyword] = useState("");
  const [tags, setTags] = useState<string[]>(["must_eat"]);
  const [remoteTags, setRemoteTags] = useState<RemoteTags | null>(null);
  const [tagsLoadingKey, setTagsLoadingKey] = useState<string | null>(null);
  const [budget, setBudget] = useState(DEFAULT_BUDGET);
  const [range, setRange] = useState(DEFAULT_RANGE);

  /* ---------------- public multi-user state (status, BYOK, wishlist) ---------------- */
  const [serverStatus, setServerStatus] = useState<ServerStatus | null>(null);
  const [userAi, setUserAi] = useState<UserAiSettings>(DEFAULT_USER_AI);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [wishlist, setWishlist] = useState<SavedSpot[]>([]);
  const [wishlistOpen, setWishlistOpen] = useState(false);

  /* ---------------- results ---------------- */
  const [phase, setPhase] = useState<Phase>("idle");
  const [viewMode, setViewMode] = useState<ViewMode>("map");
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [status, setStatus] = useState("");
  const [queries, setQueries] = useState<string[]>([]);
  const [elapsed, setElapsed] = useState(0);
  const [result, setResult] = useState<Saved | null>(null);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");

  const abortRef = useRef<AbortController | null>(null);
  const locReqRef = useRef(0);
  const watchCleanupRef = useRef<(() => void) | null>(null);
  const resultsRef = useRef<HTMLDivElement>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(""), 1800);
  }, []);

  const cancelPendingLocate = useCallback(() => {
    locReqRef.current += 1;
    watchCleanupRef.current?.();
    watchCleanupRef.current = null;
  }, []);

  const handleSetEditing = useCallback(
    (v: boolean) => {
      if (v) cancelPendingLocate();
      setEditing(v);
    },
    [cancelPendingLocate],
  );

  /* ---------------- high-precision geolocation ---------------- */
  const locate = useCallback(() => {
    cancelPendingLocate();
    const reqId = locReqRef.current;

    if (!("geolocation" in navigator)) {
      setLocStatus("error");
      setLocMsg("当前浏览器不支持定位，请手动输入位置。");
      setEditing(true);
      return;
    }

    setLocStatus("locating");
    setLocMsg(undefined);
    setLiveAccuracy(undefined);

    const resolveCoords = async (latitude: number, longitude: number, accuracy: number) => {
      if (locReqRef.current !== reqId) return;
      setLocStatus("resolving");
      try {
        const res = await fetch("/api/geocode", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ lat: latitude, lng: longitude }),
        });
        const json = await res.json();
        if (locReqRef.current !== reqId) return;
        if (!res.ok) throw new Error(json.error || "解析失败");
        setPlace({ ...json.place, accuracy, source: "gps" });
        setLocStatus("ready");
      } catch (e) {
        if (locReqRef.current !== reqId) return;
        setLocStatus("error");
        setLocMsg(`${e instanceof Error ? e.message : "位置解析失败"}，请手动输入位置。`);
        setEditing(true);
      }
    };

    const failLocate = (err?: GeolocationPositionError) => {
      if (locReqRef.current !== reqId) return;
      setLocStatus("error");
      setLocMsg(
        err?.code === err?.PERMISSION_DENIED
          ? "未获得定位权限。请在浏览器设置中允许定位，或手动输入精确地址。"
          : "暂时无法获取高精度 GPS，请手动输入位置。",
      );
      setEditing(true);
    };

    let best: GeolocationPosition | null = null;
    let settled = false;
    let watchId: number | null = null;
    let settleTimer: ReturnType<typeof setTimeout> | null = null;

    const cleanup = () => {
      if (watchId !== null) navigator.geolocation.clearWatch(watchId);
      if (settleTimer !== null) clearTimeout(settleTimer);
      watchId = null;
      settleTimer = null;
    };
    watchCleanupRef.current = cleanup;

    const finishWithBest = () => {
      if (settled) return;
      settled = true;
      cleanup();
      if (best) {
        const { latitude, longitude, accuracy } = best.coords;
        void resolveCoords(latitude, longitude, accuracy);
      } else {
        failLocate();
      }
    };

    watchId = navigator.geolocation.watchPosition(
      (pos) => {
        if (locReqRef.current !== reqId || settled) return;
        if (!best || pos.coords.accuracy < best.coords.accuracy) {
          best = pos;
          setLiveAccuracy(pos.coords.accuracy);
        }
        if (pos.coords.accuracy <= 20) {
          finishWithBest();
        } else if (settleTimer === null) {
          settleTimer = setTimeout(finishWithBest, 3500);
        }
      },
      (err) => {
        if (locReqRef.current !== reqId || settled) return;
        settled = true;
        cleanup();
        if (best) {
          const { latitude, longitude, accuracy } = best.coords;
          void resolveCoords(latitude, longitude, accuracy);
        } else {
          failLocate(err);
        }
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 },
    );
  }, [cancelPendingLocate]);

  const manualLocate = useCallback(
    async (q: string) => {
      cancelPendingLocate();
      const reqId = locReqRef.current;
      setLocStatus("resolving");
      setLocMsg(undefined);
      try {
        const res = await fetch("/api/geocode", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ q, city: place?.city }),
        });
        const json = await res.json();
        if (locReqRef.current !== reqId) return;
        if (!res.ok) throw new Error(json.error);
        setPlace({ ...json.place, source: "manual" });
      } catch {
        if (locReqRef.current !== reqId) return;
        const [city, ...rest] = q.split(/\s+/);
        setPlace({
          city: rest.length ? city : q,
          district: "",
          area: rest.join(" "),
          street: "",
          formatted: q,
          source: "manual",
        });
        setLocMsg("未能精确匹配坐标，将按文字位置检索。");
      }
      setLocStatus("ready");
    },
    [place, cancelPendingLocate],
  );

  /* ---------------- boot ---------------- */
  useEffect(() => {
    try {
      const prefs = JSON.parse(localStorage.getItem(PREFS_KEY) || "null");
      if (prefs) {
        /* eslint-disable react-hooks/set-state-in-effect */
        if (Array.isArray(prefs.tags)) {
          setTags(prefs.tags.filter((t: unknown): t is string => typeof t === "string" && t.length > 0).slice(0, 6));
        }
        if (BUDGETS.some((o) => o.id === prefs.budget)) setBudget(prefs.budget);
        if (RANGES.some((o) => o.id === prefs.range)) setRange(prefs.range);
      }
      const savedList = JSON.parse(localStorage.getItem(WISHLIST_KEY) || "null");
      if (Array.isArray(savedList)) setWishlist(savedList);

      const savedAi = JSON.parse(localStorage.getItem(USER_AI_KEY) || "null");
      if (savedAi && typeof savedAi === "object") {
        setUserAi({
          provider: savedAi.provider === "openai" || savedAi.provider === "gemini" ? savedAi.provider : "qwen",
          apiKey: typeof savedAi.apiKey === "string" ? savedAi.apiKey : "",
          model: typeof savedAi.model === "string" ? savedAi.model : "",
        });
      }

      const last = JSON.parse(localStorage.getItem(LAST_KEY) || "null") as Saved | null;
      if (last && Date.now() - new Date(last.meta.generatedAt).getTime() < LAST_TTL) {
        setResult(last);
        setSelectedIdx(0);
        setPhase("done");
        /* eslint-enable react-hooks/set-state-in-effect */
      }
    } catch {}

    fetch("/api/status")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data) setServerStatus(data as ServerStatus);
      })
      .catch(() => {});

    locate();
    return () => cancelPendingLocate();
  }, [locate, cancelPendingLocate]);

  /* ---------------- regional tags based on location ---------------- */
  const placeTagKey = useMemo(() => {
    if (!place) return "";
    return [place.city, place.district, place.area].filter(Boolean).join("|").toLowerCase();
  }, [place]);

  const regionalPreset = useMemo(() => matchRegionalProfile(place), [place]);

  useEffect(() => {
    if (!place || regionalPreset || !placeTagKey) return;
    if (remoteTags?.key === placeTagKey) return;

    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      setTagsLoadingKey(placeTagKey);
      fetch("/api/local-tags", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          city: place.city,
          district: place.district,
          area: place.area,
          formatted: place.formatted,
        }),
        signal: ctrl.signal,
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (ctrl.signal.aborted || !data || !Array.isArray(data.tags)) return;
          setRemoteTags({
            key: placeTagKey,
            region: typeof data.region === "string" ? data.region : "",
            tags: data.tags as Option[],
            keywordHints: Array.isArray(data.keywordHints) ? data.keywordHints : DEFAULT_KEYWORD_HINTS,
          });
        })
        .catch(() => {})
        .finally(() => {
          if (!ctrl.signal.aborted) setTagsLoadingKey((cur) => (cur === placeTagKey ? null : cur));
        });
    }, 0);

    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [place, regionalPreset, placeTagKey, remoteTags]);

  const activeRemote = !regionalPreset && remoteTags?.key === placeTagKey ? remoteTags : null;
  const availableTags: Option[] = regionalPreset?.tags ?? activeRemote?.tags ?? TAGS;
  const keywordHints: string[] = regionalPreset?.keywordHints ?? activeRemote?.keywordHints ?? DEFAULT_KEYWORD_HINTS;
  const tagRegion = regionalPreset?.region ?? activeRemote?.region ?? "";
  const tagsLoading = !regionalPreset && tagsLoadingKey === placeTagKey;

  const activeTags = useMemo(() => {
    const valid = new Set(availableTags.map((t) => t.id));
    return tags.filter((id) => valid.has(id));
  }, [tags, availableTags]);

  useEffect(() => {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify({ tags, budget, range }));
    } catch {}
  }, [tags, budget, range]);

  useEffect(() => {
    if (phase !== "loading") return;
    const start = Date.now();
    const t = setInterval(() => setElapsed(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(t);
  }, [phase]);

  /* ---------------- save settings / wishlist / share ---------------- */
  const saveUserAi = (next: UserAiSettings) => {
    setUserAi(next);
    try {
      localStorage.setItem(USER_AI_KEY, JSON.stringify(next));
    } catch {}
    showToast(next.apiKey ? "已启用个人 API Key" : "已恢复站点默认配置");
  };

  const toggleSaveSpot = (r: Restaurant, city: string) => {
    const id = spotKey(r, city);
    setWishlist((prev) => {
      const exists = prev.some((x) => x.id === id);
      const next = exists
        ? prev.filter((x) => x.id !== id)
        : [{ id, city, savedAt: new Date().toISOString(), restaurant: r }, ...prev].slice(0, 50);
      try {
        localStorage.setItem(WISHLIST_KEY, JSON.stringify(next));
      } catch {}
      showToast(exists ? "已从想去清单移除" : "已加入想去清单");
      return next;
    });
  };

  const removeSavedSpot = (id: string) => {
    setWishlist((prev) => {
      const next = prev.filter((x) => x.id !== id);
      try {
        localStorage.setItem(WISHLIST_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  const shareSpot = async (r: Restaurant, city: string) => {
    const url = amapNavUrl(r, city, place?.point);
    const dishes = r.must_order.length ? `招牌必点：${r.must_order.join("、")}` : "";
    const text = [
      `【觅食雷达 AI 精选】${r.name}${r.avg_price ? `（${r.avg_price}）` : ""}`,
      r.rating_summary,
      dishes,
      r.address ? `地址：${r.address}` : "",
      `高德导航：${url}`,
    ]
      .filter(Boolean)
      .join("\n");

    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        await navigator.share({ title: r.name, text, url });
        return;
      } catch {
        /* 用户取消或不支持时降级复制 */
      }
    }
    try {
      await navigator.clipboard.writeText(text);
      showToast("推荐卡片已复制，可直接发给朋友");
    } catch {
      showToast("复制失败，请手动复制地址");
    }
  };

  /* ---------------- recommend ---------------- */
  const recommend = useCallback(
    async (fresh = false) => {
      if (!place) return;
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;

      const kw = keyword.trim();
      setPhase("loading");
      setStatus(kw ? `正在围绕「${kw}」分析全平台真实点评…` : "正在理解你的精确位置与口味…");
      setQueries([]);
      setElapsed(0);
      setError("");
      requestAnimationFrame(() => resultsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));

      const placeAtRequest = place;
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (userAi.apiKey.trim()) {
        headers["x-user-ai-key"] = userAi.apiKey.trim();
        headers["x-user-ai-provider"] = userAi.provider;
        if (userAi.model.trim()) headers["x-user-ai-model"] = userAi.model.trim();
      }

      const selectedTagDetails = activeTags
        .map((id) => availableTags.find((t) => t.id === id))
        .filter((t): t is Option => !!t)
        .map((t) => ({ id: t.id, label: t.label, hint: t.hint }));

      try {
        const res = await fetch("/api/recommend", {
          method: "POST",
          headers,
          body: JSON.stringify({
            place: {
              city: place.city,
              district: place.district,
              area: place.area,
              street: place.street,
              formatted: place.formatted,
              point: place.point,
            },
            keyword: kw || undefined,
            tags: activeTags,
            tagDetails: selectedTagDetails,
            budget,
            range,
            fresh,
            clientTime: new Date().toISOString(),
          }),
          signal: ctrl.signal,
        });
        if (!res.ok || !res.body) {
          const json = await res.json().catch(() => ({}));
          throw new Error(json.error || `请求失败（${res.status}）`);
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buf = "";
        let finished = false;
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          const lines = buf.split("\n");
          buf = lines.pop() ?? "";
          for (const line of lines) {
            if (!line.trim()) continue;
            const evt = JSON.parse(line) as StreamEvent;
            if (evt.type === "status") setStatus(evt.text);
            else if (evt.type === "search") setQueries((q) => [...q, evt.query]);
            else if (evt.type === "error") throw new Error(evt.message);
            else if (evt.type === "result") {
              finished = true;
              const saved: Saved = {
                restaurants: evt.restaurants,
                sources: evt.sources,
                meta: evt.meta,
                place: placeAtRequest,
                keyword: kw || undefined,
              };
              setResult(saved);
              setSelectedIdx(0);
              setViewMode("map");
              setPhase("done");
              try {
                localStorage.setItem(LAST_KEY, JSON.stringify(saved));
              } catch {}
            }
          }
        }
        if (!finished) throw new Error("连接中断，请重试");
      } catch (e) {
        if (ctrl.signal.aborted) return;
        setError(e instanceof Error ? e.message : "推荐失败，请重试");
        setPhase("error");
      }
    },
    [place, keyword, activeTags, availableTags, budget, range, userAi],
  );

  const stop = () => {
    abortRef.current?.abort();
    setPhase(result ? "done" : "idle");
  };

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showToast("地址已复制");
    } catch {
      showToast("复制失败，请长按地址手动复制");
    }
  };

  const toggleTag = (id: string) => setTags((t) => (t.includes(id) ? t.filter((x) => x !== id) : [...t, id]));

  const loading = phase === "loading";
  const canGo = !!place && !editing && locStatus !== "locating" && locStatus !== "resolving";
  const activeRestaurant = result?.restaurants[selectedIdx] ?? result?.restaurants[0];
  const savedSet = new Set(wishlist.map((w) => w.id));

  return (
    <>
      <main className="app">
        <header className="topbar">
          <div className="brand">
            <span className="brand__mark">
              <BrandGlyph size={16} />
            </span>
            <span>
              觅食雷达 <span className="brand__sub">FOOD RADAR</span>
            </span>
          </div>
          <div className="topbar__actions">
            <button
              id="wishlist-btn"
              type="button"
              className="textbtn"
              onClick={() => setWishlistOpen(true)}
              aria-label={`打开想去清单（${wishlist.length} 家）`}
            >
              <IconBookmark size={14} filled={wishlist.length > 0} />
              想去{wishlist.length > 0 ? ` ${wishlist.length}` : ""}
            </button>
            <button
              id="settings-btn"
              type="button"
              className={`top-iconbtn ${userAi.apiKey ? "has-key" : ""}`}
              onClick={() => setSettingsOpen(true)}
              aria-label="AI 模型与 API 设置"
              title="AI 模型与 API 设置"
            >
              <IconSettings size={15} />
            </button>
            <InstallButton />
          </div>
        </header>

        <LocationPanel
          place={place}
          status={locStatus}
          message={locMsg}
          liveAccuracy={liveAccuracy}
          onRelocate={locate}
          onManual={manualLocate}
          editing={editing}
          setEditing={handleSetEditing}
        />

        <section className="section" aria-labelledby="keyword-title">
          <div className="section__head">
            <h2 className="section__title" id="keyword-title">
              关键字搜索
            </h2>
            <span className="section__hint">让 AI 更精准理解你想找什么</span>
          </div>
          <form
            className="searchbox"
            onSubmit={(e) => {
              e.preventDefault();
              if (canGo && !loading) void recommend(false);
            }}
          >
            <IconSearch size={16} className="searchbox__icon" />
            <label htmlFor="keyword-input" className="visually-hidden">
              输入想吃的菜品、菜系或用餐场景关键字
            </label>
            <input
              id="keyword-input"
              type="search"
              className="searchbox__input"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder={`如：${keywordHints.slice(0, 3).join("、")}…`}
              enterKeyHint="search"
              autoComplete="off"
              maxLength={80}
            />
            {keyword && (
              <button
                id="keyword-clear"
                type="button"
                className="searchbox__clear"
                aria-label="清空关键字"
                onClick={() => setKeyword("")}
              >
                <IconClose size={14} />
              </button>
            )}
          </form>
          <div className="search-hints" aria-label="快捷搜索词">
            {keywordHints.map((hint) => (
              <button
                key={hint}
                type="button"
                className={`search-hint ${keyword.trim() === hint ? "is-active" : ""}`}
                onClick={() => setKeyword((prev) => (prev.trim() === hint ? "" : hint))}
              >
                {hint}
              </button>
            ))}
          </div>
        </section>

        <section className="section" aria-labelledby="tags-title">
          <div className="section__head">
            <h2 className="section__title" id="tags-title">
              想吃点什么
            </h2>
            <span className="section__hint">
              {tagsLoading
                ? "正在匹配当地点评热榜…"
                : tagRegion
                  ? activeTags.length
                    ? `${tagRegion}点评热榜 · 已选 ${activeTags.length} 项`
                    : `${tagRegion}点评热榜 · 可多选`
                  : activeTags.length
                    ? `已选 ${activeTags.length} 项`
                    : "可多选 · 不选即不限"}
            </span>
          </div>
          <div className="chips">
            {availableTags.map((t) => (
              <button
                key={t.id}
                id={`tag-${t.id}`}
                type="button"
                className="chip"
                aria-pressed={activeTags.includes(t.id)}
                onClick={() => toggleTag(t.id)}
              >
                {t.label}
              </button>
            ))}
          </div>
        </section>

        <section className="section" aria-labelledby="budget-title">
          <div className="section__head">
            <h2 className="section__title" id="budget-title">
              人均预算
            </h2>
          </div>
          <div className="seg" role="radiogroup" aria-labelledby="budget-title">
            {BUDGETS.map((b) => (
              <button
                key={b.id}
                id={`budget-${b.id}`}
                type="button"
                role="radio"
                className="seg__item"
                aria-checked={budget === b.id}
                onClick={() => setBudget(b.id)}
              >
                {b.label}
              </button>
            ))}
          </div>
        </section>

        <section className="section" aria-labelledby="range-title">
          <div className="section__head">
            <h2 className="section__title" id="range-title">
              步行 / 距离范围
            </h2>
          </div>
          <div className="seg" role="radiogroup" aria-labelledby="range-title">
            {RANGES.map((r) => (
              <button
                key={r.id}
                id={`range-${r.id}`}
                type="button"
                role="radio"
                className="seg__item"
                aria-checked={range === r.id}
                onClick={() => setRange(r.id)}
              >
                {r.label}
              </button>
            ))}
          </div>
        </section>

        <div ref={resultsRef} className="section" style={{ scrollMarginTop: 16 }} aria-live="polite">
          {loading && (
            <>
              <section className="progress" aria-label="检索进度">
                <div className="progress__head">
                  <span className="spinner" />
                  <span>{status}</span>
                  <span className="progress__time">{elapsed}s</span>
                </div>
                <div className="progress__bar">
                  <span />
                </div>
                <ol className="progress__log">
                  {queries.length === 0 && <li className="muted">等待模型发起全平台检索…</li>}
                  {queries.slice(-7).map((q, i) => (
                    <li key={`${q}-${i}`}>检索「{q}」</li>
                  ))}
                </ol>
                <p className="progress__tip">全平台交叉核验 + 计算步行距离通常需要 30–90 秒，请稍候。</p>
              </section>
              {[0, 1].map((i) => (
                <div className="skel-card" key={i} aria-hidden>
                  <div className="skeleton-line" style={{ width: "30%", height: 10 }} />
                  <div className="skeleton-line" style={{ width: "62%", height: 22 }} />
                  <div className="skeleton-line" style={{ width: "92%" }} />
                  <div className="skeleton-line" style={{ width: "80%" }} />
                </div>
              ))}
            </>
          )}

          {phase === "error" && (
            <section className="error" role="alert">
              <h3>这次没能选出店</h3>
              <p>{error}</p>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 12 }}>
                <button type="button" className="textbtn" style={{ marginTop: 0 }} onClick={() => recommend(true)} disabled={!canGo}>
                  <IconRefresh size={14} />
                  再试一次
                </button>
                <button type="button" className="textbtn" style={{ marginTop: 0 }} onClick={() => setSettingsOpen(true)}>
                  <IconSettings size={14} />
                  配置个人 API Key
                </button>
              </div>
            </section>
          )}

          {phase === "done" && result && (
            <section aria-labelledby="results-title">
              <div className="results__head">
                <h2 className="results__title" id="results-title">
                  为你挑了 {result.restaurants.length} 家
                </h2>
                <div className="results__tools">
                  <div className="view-toggle" role="tablist" aria-label="视图切换">
                    <button
                      id="view-map-btn"
                      type="button"
                      role="tab"
                      aria-selected={viewMode === "map"}
                      onClick={() => setViewMode("map")}
                    >
                      <IconMap size={13} />
                      地图
                    </button>
                    <button
                      id="view-list-btn"
                      type="button"
                      role="tab"
                      aria-selected={viewMode === "list"}
                      onClick={() => setViewMode("list")}
                    >
                      <IconList size={13} />
                      列表
                    </button>
                  </div>
                  <button
                    id="regenerate-btn"
                    type="button"
                    className="textbtn"
                    onClick={() => recommend(true)}
                    disabled={!canGo}
                  >
                    <IconRefresh size={14} />
                    换一批
                  </button>
                </div>
              </div>
              <p className="results__meta">
                {[result.place.city, result.place.area].filter(Boolean).join(" · ")} · {timeLabel(result.meta.generatedAt)}
                {result.keyword ? ` · 关键词「${result.keyword}」` : ""}
                <br />
                {result.meta.model} · AI 深度分析多平台点评
                {result.meta.verified ? " · 高德 POI & 步行路线实测" : ""}
              </p>

              {result.meta.mock && (
                <div className="notice">
                  <IconInfo size={16} style={{ flex: "none", marginTop: 2 }} />
                  <span>
                    <b>演示模式</b>：当前未启用公用 AI Key，以下门店为示例数据。点右上角「设置」填入个人 Key 或在服务端配置
                    AI_API_KEY 即可真实联网检索。
                  </span>
                </div>
              )}

              {viewMode === "map" ? (
                <>
                  <FoodMap
                    key={result.meta.generatedAt}
                    restaurants={result.restaurants}
                    origin={result.place.point}
                    accuracy={result.place.accuracy}
                    city={result.place.city}
                    selected={selectedIdx}
                    onSelect={setSelectedIdx}
                  />
                  {activeRestaurant && (
                    <ul className="cards" style={{ marginTop: 14 }}>
                      <RestaurantCard
                        r={activeRestaurant}
                        index={selectedIdx}
                        city={result.place.city}
                        origin={result.place.point}
                        selected
                        saved={savedSet.has(spotKey(activeRestaurant, result.place.city))}
                        onToggleSave={() => toggleSaveSpot(activeRestaurant, result.place.city)}
                        onShare={() => shareSpot(activeRestaurant, result.place.city)}
                        onCopy={copy}
                      />
                    </ul>
                  )}
                </>
              ) : (
                <ul className="cards">
                  {result.restaurants.map((r, i) => (
                    <RestaurantCard
                      key={`${r.name}-${i}`}
                      r={r}
                      index={i}
                      city={result.place.city}
                      origin={result.place.point}
                      selected={i === selectedIdx}
                      saved={savedSet.has(spotKey(r, result.place.city))}
                      onSelect={() => setSelectedIdx(i)}
                      onToggleSave={() => toggleSaveSpot(r, result.place.city)}
                      onShare={() => shareSpot(r, result.place.city)}
                      onCopy={copy}
                    />
                  ))}
                </ul>
              )}

              {result.sources.length > 0 && (
                <details className="sources">
                  <summary>参考来源（{result.sources.length}）</summary>
                  <ol>
                    {result.sources.map((s) => (
                      <li key={s.url}>
                        <a href={s.url} target="_blank" rel="noopener noreferrer">
                          {s.title}
                        </a>
                      </li>
                    ))}
                  </ol>
                </details>
              )}
            </section>
          )}
        </div>

        <footer className="foot">
          推荐由 AI 联网检索中国主流点评平台生成，营业信息可能变化
          <br />
          出发前请以高德地图与门店实际情况为准
        </footer>
      </main>

      <div className="cta">
        <div className="cta__inner">
          {loading ? (
            <button id="stop-btn" type="button" className="cta__btn cta__btn--stop" onClick={stop}>
              停止检索
            </button>
          ) : (
            <button id="ai-pick-btn" type="button" className="cta__btn" onClick={() => recommend(false)} disabled={!canGo}>
              {canGo ? "AI 帮我选店" : locStatus === "locating" || locStatus === "resolving" ? "正在高精度定位…" : "请先确定位置"}
              {canGo && <IconArrow size={18} className="arrow" />}
            </button>
          )}
        </div>
      </div>

      <SettingsSheet
        open={settingsOpen}
        status={serverStatus}
        value={userAi}
        onSave={saveUserAi}
        onClose={() => setSettingsOpen(false)}
      />

      <WishlistSheet
        open={wishlistOpen}
        items={wishlist}
        origin={place?.point}
        onRemove={removeSavedSpot}
        onShare={shareSpot}
        onClose={() => setWishlistOpen(false)}
      />

      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </>
  );
}
