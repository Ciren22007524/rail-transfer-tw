import assert from "node:assert/strict";
import { test } from "node:test";
import { demoCatalog, demoSearch, sample } from "../lib/demo.ts";
import { automaticTransfer } from "../lib/journey.ts";
import { journeySummary } from "../lib/journey-summary.ts";

const date = "2026-12-10";
const query = { ...sample, date };
const name = (id: string) => [...demoCatalog.rail, ...demoCatalog.metro]
  .find((station) => station.id === id)?.name.replace("臺", "台") ?? id;
const options = { date, name, demo: true };

test("includes the demo warning, both train legs and the chosen backup", () => {
  const [trip] = demoSearch(query).matches!;
  assert.equal(journeySummary(trip, options), [
    "【示範資料，請勿用於實際搭乘】",
    "接上了｜行程摘要",
    "搭乘日期 2026/12/10（台灣時間）",
    "區間車 2114 次｜頭家厝 07:56 → 豐原 08:10",
    "豐原轉乘｜轉乘間隔 15 分鐘・轉乘餘裕 5 分鐘",
    "自強號 112 次｜豐原 08:25 → 新竹 09:12",
    "錯過後可搭 自強號 118 次｜豐原 09:25 → 新竹 10:12",
  ].join("\n"));
});

test("preserves next-day departure and arrival times in the shared text", () => {
  const [trip] = demoSearch({ ...query, time: "23:30" }).matches!;
  const summary = journeySummary(trip, options);
  assert.match(summary, /豐原 次日 00:10 → 新竹 次日 00:57/);
  assert.match(summary, /查詢範圍內無後續班次/);
});

test("formats a direct trip and keeps an estimated reverse lookup visibly estimated", () => {
  const direct = demoSearch({ ...query, transfer: automaticTransfer, express: false }).itineraries!
    .find((trip) => "direct" in trip)!;
  const summary = journeySummary(direct, { ...options, demo: false });
  assert.match(summary, /直達｜區間車 2118 次｜頭家厝 08:00 → 新竹 09:19/);
  assert.doesNotMatch(summary, /錯過後|示範資料/);

  const reverse = demoSearch({ ...query, mode: "reverse", origin: "R12", transfer: "1040", train: `${date}/117` }).advice!;
  const advice = journeySummary(reverse, options);
  assert.match(advice, /最晚建議到達捷運雙連站 08:34（預估）/);
  assert.match(advice, /淡水信義線・往象山（預估）/);
  assert.match(advice, /台北轉乘｜捷運最晚抵達 08:47・預估餘裕 0 分鐘/);
  assert.match(advice, /錯過後可搭 自強號 119 次/);
});
