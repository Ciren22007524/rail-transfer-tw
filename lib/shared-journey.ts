import type { Advice, Itinerary } from "./journey.ts";
import { journeySummary, type SummaryOptions } from "./journey-summary.ts";

export type SharedJourney = {
  v: 1;
  route: string;
  demo: boolean;
  summary: string;
};

const maxEncodedLength = 4000;

export function sharedJourneyUrl(origin: string, trip: Itinerary | Advice, options: SummaryOptions): string | null {
  const first = "train" in trip ? trip.metro : "direct" in trip ? trip.direct : trip.first;
  const last = "train" in trip ? trip.train : "direct" in trip ? trip.direct : trip.second;
  const snapshot: SharedJourney = {
    v: 1,
    route: `${options.name(first.from)} → ${options.name(last.to)}`,
    demo: options.demo,
    summary: journeySummary(trip, options),
  };
  const bytes = new TextEncoder().encode(JSON.stringify(snapshot));
  if (bytes.length > maxEncodedLength * 3 / 4) return null;
  const encoded = btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
  return new URL(`/share#${encoded}`, origin).href;
}

export function readSharedJourney(hash: string): SharedJourney | null {
  const encoded = hash.startsWith("#") ? hash.slice(1) : hash;
  if (!encoded || encoded.length > maxEncodedLength || !/^[A-Za-z0-9_-]+$/.test(encoded)) return null;
  try {
    const binary = atob(encoded.replaceAll("-", "+").replaceAll("_", "/"));
    const json = new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)));
    const data: unknown = JSON.parse(json);
    if (!data || typeof data !== "object") return null;
    const { v, route, demo, summary } = data as Partial<SharedJourney>;
    if (v !== 1 || typeof route !== "string" || !route.trim() || typeof demo !== "boolean" || typeof summary !== "string") return null;
    const lines = summary.split("\n");
    const header = demo ? 1 : 0;
    const validHeading = ["路網｜行程摘要", "接上了｜行程摘要"].includes(lines[header]);
    if ((demo && lines[0] !== "【示範資料，請勿用於實際搭乘】") || !validHeading ||
        !/^搭乘日期 \d{4}\/\d{2}\/\d{2}（台灣時間）$/.test(lines[header + 1] ?? "") || lines.length < header + 3) return null;
    return { v, route, demo, summary };
  } catch {
    return null;
  }
}
