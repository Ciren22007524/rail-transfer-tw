"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Bookmark, ChevronDown, Trash2 } from "lucide-react";
import { automaticTransfer, isRoutePreferences, noTransfer, queryModes, routePreferences, type RoutePreferences } from "../lib/journey";

type Favorite = { name: string; route: RoutePreferences; savedAt: number };
const storagePrefix = "rail-transfer-tw:favorites:v1:";
const nameLimit = 50;

function readFavorites(): Favorite[] {
  const favorites: Favorite[] = [];
  const keys = Object.keys(localStorage).filter((key) => key.startsWith(storagePrefix));
  for (const key of keys) {
    const name = key.slice(storagePrefix.length);
    const stored = localStorage.getItem(key);
    if (!name || name.length > nameLimit || !stored) continue;
    let item: { route?: unknown; savedAt?: unknown } | null;
    try {
      item = JSON.parse(stored);
    } catch {
      continue;
    }
    if (isRoutePreferences(item?.route) && typeof item.savedAt === "number" && Number.isFinite(item.savedAt)) {
      favorites.push({ name, route: routePreferences(item.route), savedAt: item.savedAt });
    }
  }
  return favorites.sort((a, b) => b.savedAt - a.savedAt || a.name.localeCompare(b.name, "zh-Hant-TW"));
}

export default function Favorites({ current, canUseRoute, onApply, stationName }: {
  current: RoutePreferences;
  canUseRoute: (route: RoutePreferences) => boolean;
  onApply: (route: RoutePreferences) => void;
  stationName: (id: string) => string;
}) {
  const [favorites, setFavorites] = useState<Favorite[]>([]);
  const [name, setName] = useState("");
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const details = useRef<HTMLDetailsElement>(null);
  const summary = useRef<HTMLElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    function refresh() {
      try {
        setFavorites(readFavorites());
      } catch {
        setError("此瀏覽器目前無法讀取收藏。");
      }
    }
    function sync(event: StorageEvent) {
      if (event.key === null || event.key.startsWith(storagePrefix)) refresh();
    }
    refresh();
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus("");
    setError("");
    const label = name.trim();
    if (!label) {
      setError("請輸入收藏名稱。");
      nameInput.current?.focus();
      return;
    }
    if (!canUseRoute(current)) {
      setError("請先確認車站和轉乘設定。");
      return;
    }
    try {
      const key = storagePrefix + label;
      if (localStorage.getItem(key) !== null) {
        setError("已有相同的收藏名稱，請換一個名稱。");
        nameInput.current?.focus();
        return;
      }
      localStorage.setItem(key, JSON.stringify({ route: routePreferences(current), savedAt: Date.now() }));
      setFavorites(readFavorites());
      setName("");
      setStatus(`已收藏「${label}」。`);
    } catch {
      setError("無法儲存收藏，請確認瀏覽器允許此網站儲存資料。");
    }
  }

  function apply(favorite: Favorite) {
    setStatus("");
    setError("");
    if (!canUseRoute(favorite.route)) {
      setError("目前的車站清單無法套用這條路線。");
      return;
    }
    onApply(favorite.route);
    if (details.current) details.current.open = false;
    summary.current?.focus();
    setStatus(`已套用「${favorite.name}」。`);
  }

  function remove(favorite: Favorite) {
    setStatus("");
    setError("");
    try {
      localStorage.removeItem(storagePrefix + favorite.name);
      setFavorites(readFavorites());
      nameInput.current?.focus();
      setStatus(`已刪除「${favorite.name}」。`);
    } catch {
      setError("暫時無法刪除收藏，請重試。");
    }
  }

  return <div className="favorites">
    <details className="favorites-panel" ref={details}>
      <summary ref={summary}>
        <Bookmark size={16} aria-hidden="true" />
        <span>收藏路線</span>
        {favorites.length > 0 && <span className="favorite-count">{favorites.length} 條</span>}
        <ChevronDown className="favorites-chevron" size={16} aria-hidden="true" />
      </summary>
      <div className="favorites-body">
        {favorites.length > 0 && <ul className="favorite-list">{favorites.map((favorite) => {
          const { route } = favorite;
          const transfer = route.transfer === automaticTransfer ? "自動轉乘" : stationName(route.transfer);
          return <li className="favorite-row" key={favorite.name}>
            <div className="favorite-description">
              <strong>{favorite.name}</strong>
              <span>{queryModes[route.mode].label} · {stationName(route.origin)} → {route.transfer !== noTransfer && <>{transfer} → </>}{stationName(route.destination)}</span>
            </div>
            <button className="favorite-apply" type="button" onClick={() => apply(favorite)} aria-label={`套用 ${favorite.name}`}>套用</button>
            <button className="favorite-remove" type="button" onClick={() => remove(favorite)} aria-label={`刪除 ${favorite.name}`} title="刪除收藏">
              <Trash2 size={15} aria-hidden="true" />
            </button>
          </li>;
        })}</ul>}
        <form className="favorite-form" onSubmit={save}>
          <label className="field" htmlFor="favorite-name">
            <span>收藏目前設定</span>
            <input id="favorite-name" ref={nameInput} value={name} onChange={(event) => setName(event.target.value)}
              maxLength={nameLimit} placeholder="例如平日通勤" required />
          </label>
          <button className="secondary-button" type="submit">儲存收藏</button>
        </form>
        <p className="favorite-note">收藏儲存在目前的瀏覽器。</p>
      </div>
    </details>
    <div className={error ? "favorite-message error" : "favorite-message"} role="status">{error || status}</div>
  </div>;
}
