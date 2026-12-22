import { instant, noTransfer, taipeiDate, automaticTransfer, type Query } from "../lib/journey.ts";
import { liveCatalog, liveSearch } from "../lib/tdx.ts";

async function verify() {
  if (!process.env.TDX_CLIENT_ID || !process.env.TDX_CLIENT_SECRET) {
    throw new Error("請設定 TDX_CLIENT_ID 與 TDX_CLIENT_SECRET，才能驗證正式資料。");
  }
  const date = process.argv[2] ?? taipeiDate.format(Date.now());
  const midnight = instant(date, "00:00");
  if (!Number.isFinite(midnight) || taipeiDate.format(midnight) !== date) {
    throw new Error("請使用 YYYY-MM-DD 格式指定查詢日期。");
  }

  const catalog = await liveCatalog();
  console.log(`已載入 ${catalog.rail.length} 個台鐵站、${catalog.hsr.length} 個高鐵站、${catalog.metroAll.length} 個捷運站。`);
  const base = { date, time: "08:00", express: false, minimum: 10, walking: 8, buffer: 5, entry: 2 };
  const cases: { name: string; query: Query }[] = [
    { name: "松山往台北", query: { ...base, mode: "rail", origin: "1020", transfer: automaticTransfer, destination: "1040" } },
    { name: "高鐵台北往台中", query: { ...base, mode: "hsr", origin: "H1000", transfer: noTransfer, destination: "H1040" } },
    { name: "捷運中山往台北車站", query: { ...base, mode: "metroDirect", origin: "R11", transfer: noTransfer, destination: "R10" } },
    { name: "捷運西門經板橋接高鐵", query: { ...base, mode: "metroHsr", origin: "BL11", transfer: "H1010", destination: "H1040" } },
  ];
  for (const { name, query } of cases) {
    try {
      const outcome = await liveSearch(query);
      const count = outcome.itineraries?.length ?? outcome.matches?.length ?? 0;
      if (!count) throw new Error("查無行程，請確認日期與資料服務。");
      console.log(`${name}，取得 ${count} 組行程。`);
    } catch (error) {
      process.exitCode = 1;
      console.error(`${name}，${error instanceof Error ? error.message : "驗證失敗。"}`);
    }
  }
}

verify().catch((error: unknown) => {
  process.exitCode = 1;
  console.error(error instanceof Error ? error.message : "TDX 驗證失敗。");
});
