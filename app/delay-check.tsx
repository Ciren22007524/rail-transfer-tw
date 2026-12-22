"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { ChevronDown, TimerReset } from "lucide-react";
import { automaticTransfer, displayTime, legKey, minute, type Match, type Outcome, type Query } from "../lib/journey";

export default function DelayCheck({ query, match, name }: {
  query: Query;
  match: Match;
  name: (id: string) => string;
}) {
  const [minutes, setMinutes] = useState("5");
  const [outcome, setOutcome] = useState<{ match?: Match; minutes: number; keepsTrain: boolean } | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  async function recalculate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const delay = Number(minutes);
    const firstKey = legKey(match.first);
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setOutcome(null);
    setError("");
    try {
      const response = await fetch("/api/journey", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          ...query,
          transfer: query.transfer === automaticTransfer ? match.second.from : query.transfer,
          recovery: { firstKey, minutes: delay },
        }),
      });
      const data: Outcome & { error?: string } = await response.json();
      if (controller.signal.aborted) return;
      if (!response.ok) {
        setError(data.error ?? "暫時無法重算行程，請重試。");
        return;
      }
      if (data.reason === "first") {
        setError("目前時刻表找不到原本的首段班次，請重新查詢行程。");
        return;
      }
      const planned = data.matches?.find((option) => legKey(option.second) === legKey(match.second));
      setOutcome({ match: planned ?? data.matches?.[0], minutes: delay, keepsTrain: !!planned });
    } catch {
      if (!controller.signal.aborted) setError("暫時無法重算行程，請重試。");
    } finally {
      if (!controller.signal.aborted) setPending(false);
    }
  }

  const time = (value: number) => displayTime(value, query.date);
  return <details className="delay-check">
    <summary><TimerReset size={15} aria-hidden="true" />模擬首段晚到<ChevronDown size={15} aria-hidden="true" /></summary>
    <div className="delay-body">
      <form onSubmit={recalculate}>
        <label className="field"><span>首段晚到分鐘數</span>
          <input type="number" min="0" max="180" step="1" required value={minutes} onChange={(event) => setMinutes(event.target.value)} />
        </label>
        <button type="submit" className="secondary-button" disabled={pending}>{pending ? "重算中…" : "重算轉乘"}</button>
      </form>
      <p>使用你輸入的時間模擬轉乘。</p>
      <div aria-live="polite">
        {error && <p className="delay-error">{error}</p>}
        {outcome && <div className="delay-result">
          <p>首段延後 {outcome.minutes} 分鐘，預計 {time(match.first.arrival + outcome.minutes * minute)} 抵達 {name(match.first.to)}。</p>
          {outcome.match ? <>
            <strong>{outcome.keepsTrain ? "仍可接原班次" : match.second.estimated ? "更新後的接駁" : "可改搭"}</strong>
            <p>{outcome.match.second.label}{outcome.match.second.number && ` ${outcome.match.second.number} 次`} {time(outcome.match.second.departure)} 出發，{time(outcome.match.second.arrival)} 抵達 {name(outcome.match.second.to)}{outcome.match.second.estimated && "（預估）"}。</p>
          </> : <strong>查詢範圍內沒有接得上的班次。</strong>}
        </div>}
      </div>
    </div>
  </details>;
}
