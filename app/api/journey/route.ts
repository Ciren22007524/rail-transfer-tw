import { demoCatalog, demoSearch } from "../../../lib/demo";
import { automaticTransfer, endpointMode, instant, isRoutePreferences, reverseMode, routeExists, taipeiDate, type Query } from "../../../lib/journey";
import { searchNetwork } from "../../../lib/network";
import { dataSource, liveCatalog, liveSearch, QueryError } from "../../../lib/tdx";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const unavailable = "資料服務暫時無法使用。請稍後重試，已填寫的查詢條件會保留。";
const response = (data: object, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "no-store" } });

export async function GET() {
  try {
    const source = dataSource();
    return response({ source, catalog: source === "demo" ? demoCatalog : await liveCatalog() });
  } catch {
    return response({ error: unavailable }, 503);
  }
}

function validate(value: unknown): Query {
  if (!value || typeof value !== "object") throw new QueryError("請填寫查詢條件。");
  const q = value as Query;
  if (!isRoutePreferences(q) ||
      typeof q.time !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(q.time) ||
      typeof q.date !== "string" || !/^20\d\d-\d\d-\d\d$/.test(q.date) ||
      !Number.isFinite(instant(q.date, "00:00")) || taipeiDate.format(instant(q.date, "00:00")) !== q.date ||
      (q.train !== undefined && (typeof q.train !== "string" || !/^20\d\d-\d\d-\d\d\/[A-Za-z0-9]{1,12}$/.test(q.train)))) {
    throw new QueryError("請檢查車站、日期與時間。轉乘設定可輸入 0 至 120 分鐘。");
  }
  if (q.recovery !== undefined && (
    !q.recovery || typeof q.recovery.firstKey !== "string" || !q.recovery.firstKey || q.recovery.firstKey.length > 500 ||
    !Number.isInteger(q.recovery.minutes) || q.recovery.minutes < 0 || q.recovery.minutes > 180 ||
    endpointMode(q.mode) || reverseMode(q.mode) || q.transfer === automaticTransfer
  )) throw new QueryError("請輸入 0 至 180 分鐘，並指定要重算的轉乘行程。");
  return q;
}

export async function POST(request: Request) {
  try {
    const query = validate(await request.json());
    if (dataSource() === "live") return response(await liveSearch(query));
    if (!routeExists(demoCatalog, query)) throw new QueryError("請重新選擇起點、轉乘站與目的地。");
    return response(query.mode === "network" ? await searchNetwork(query, demoCatalog, demoSearch) : demoSearch(query));
  } catch (error) {
    if (error instanceof QueryError) return response({ error: error.message }, 400);
    if (error instanceof SyntaxError) return response({ error: "查詢格式有誤。" }, 400);
    return response({ error: unavailable }, 503);
  }
}
