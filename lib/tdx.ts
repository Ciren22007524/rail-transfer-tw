import { metroTransfer } from "./demo";
import { automaticTransfer, instant, legsBetween, minute, offsetDate, parseClock, railRuns, search, searchRailAutomatically, taipeiDate, type Catalog, type Leg, type Query, type RawTrain, type Window } from "./journey";

const api = "https://tdx.transportdata.tw/api/basic";
const stationTTL = 24 * 60 * minute;
const scheduleTTL = 15 * minute;
const tokenUrl = "https://tdx.transportdata.tw/auth/realms/TDXConnect/protocol/openid-connect/token";
const cache = new Map<string, { expires: number; value: Promise<unknown> }>();
let accessToken: { value: string; expires: number } | undefined;
let pendingToken: Promise<string> | undefined;

export const dataSource = () => process.env.TDX_CLIENT_ID || process.env.TDX_CLIENT_SECRET ? "live" : "demo";

export class QueryError extends Error {
  constructor(message: string) { super(message); }
}
class TdxError extends Error {
  constructor(public status: number) { super(`TDX HTTP ${status}`); }
}

function cached<T>(path: string, ttl: number, load: () => Promise<T>): Promise<T> {
  const now = Date.now();
  const existing = cache.get(path);
  if (existing && existing.expires > now) return existing.value as Promise<T>;
  for (const [key, entry] of cache) if (entry.expires <= now) cache.delete(key);
  if (cache.size >= 96) cache.delete(cache.keys().next().value!);
  const value = load().catch((error) => {
    if (cache.get(path)?.value === value) cache.delete(path);
    throw error;
  });
  cache.set(path, { expires: now + ttl, value });
  return value;
}
async function token() {
  if (accessToken && accessToken.expires > Date.now()) return accessToken.value;
  pendingToken ??= (async () => {
    if (!process.env.TDX_CLIENT_ID || !process.env.TDX_CLIENT_SECRET) throw new Error("Incomplete TDX credentials");
    const response = await fetch(tokenUrl, {
      method: "POST", cache: "no-store", signal: AbortSignal.timeout(10_000),
      body: new URLSearchParams({
        grant_type: "client_credentials", client_id: process.env.TDX_CLIENT_ID, client_secret: process.env.TDX_CLIENT_SECRET,
      }),
    });
    if (!response.ok) throw new TdxError(response.status);
    const data = await response.json();
    if (typeof data.access_token !== "string" || !(data.expires_in > 0)) throw new Error("Invalid TDX token");
    accessToken = { value: data.access_token, expires: Date.now() + Math.max(0, data.expires_in - 60) * 1000 };
    return accessToken.value;
  })().finally(() => { pendingToken = undefined; });
  return pendingToken;
}
function get<T>(path: string, ttl: number): Promise<T> {
  return cached(path, ttl, async () => {
    const url = `${api}/${path}${path.includes("?") ? "&" : "?"}$format=JSON`;
    async function request(key: string) {
      return fetch(url, { headers: { Authorization: `Bearer ${key}` }, cache: "no-store", signal: AbortSignal.timeout(12_000) });
    }
    const key = await token();
    let response = await request(key);
    if (response.status === 401) {
      if (accessToken?.value === key) accessToken = undefined;
      response = await request(await token());
    }
    if (!response.ok) throw new TdxError(response.status);
    return response.json();
  });
}

type NamedStation = { StationID: string; StationName: { Zh_tw: string } };
type Route = {
  RouteID: string; LineID?: string; Direction: number;
  Stations: (NamedStation & { Sequence: number })[];
};
type RailStations = { Stations: NamedStation[] } | NamedStation[];
type ServiceDay = Record<string, string | number | boolean | undefined>;
type Timetable = {
  StationID: string; RouteID?: string; LineID?: string; Direction: number;
  DestinationStationID?: string; DestinationStaionID?: string;
  ServiceDate?: string; ServiceDay?: ServiceDay; ServiceDays?: ServiceDay;
  Timetables: { TripID?: string; ArrivalTime: string; DepartureTime: string }[];
};
type Travel = {
  RouteID?: string; LineID?: string; Direction?: number;
  TravelTimes: { FromStationID: string; ToStationID: string; RunTime: number; StopTime?: number }[];
};
type Frequency = {
  RouteID?: string; LineID?: string; Direction?: number; ServiceDay?: ServiceDay; ServiceDays?: ServiceDay;
  Headways: { StartTime: string; EndTime: string; MaxHeadwayMins: number }[];
};

const metroPath = "v2/Rail/Metro";
const routeList = () => get<Route[]>(`${metroPath}/StationOfRoute/TRTC`, stationTTL);
const stations = (rows: NamedStation[]) => rows.map(({ StationID, StationName }) => ({ id: String(StationID), name: StationName.Zh_tw }));

export async function liveCatalog(): Promise<Catalog> {
  const [rail, metro, routes] = await Promise.all([
    get<RailStations>("v3/Rail/TRA/Station", stationTTL),
    get<NamedStation[]>(`${metroPath}/Station/TRTC`, stationTTL),
    routeList(),
  ]);
  const validRoutes = routes.filter(({ Stations }) => Stations.some((station) => station.StationID === metroTransfer.metroId));
  const acceptedIds = new Set(validRoutes.flatMap(({ Stations }) => Stations.map(({ StationID }) => StationID)));
  return {
    rail: stations(Array.isArray(rail) ? rail : rail.Stations),
    metro: stations(metro.filter(({ StationID }) => acceptedIds.has(StationID) && StationID !== metroTransfer.metroId)),
  };
}

function available(day: string, data: { ServiceDate?: string; ServiceDay?: ServiceDay; ServiceDays?: ServiceDay }) {
  if (data.ServiceDate) return data.ServiceDate.slice(0, 10) === day;
  const flags = data.ServiceDay ?? data.ServiceDays;
  const weekday = new Date(`${day}T12:00:00Z`).getUTCDay();
  const name = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][weekday];
  return [true, 1, "1"].includes(flags?.[name] as 1);
}
function optionalMetro<T>(path: string): Promise<T[]> {
  return get<T[]>(`${metroPath}/${path}`, scheduleTTL).catch((error) => {
    if (error instanceof TdxError && [404, 405, 501].includes(error.status)) return [];
    throw error;
  });
}

async function liveMetro(query: Query) {
  const routes = await routeList();
  const candidates = routes.flatMap((route) => {
    const ordered = [...route.Stations].sort((a, b) => a.Sequence - b.Sequence);
    const start = ordered.findIndex(({ StationID }) => StationID === query.origin);
    const end = ordered.findIndex(({ StationID }) => StationID === metroTransfer.metroId);
    return start >= 0 && end > start ? [{ route, ordered, start, end }] : [];
  });
  if (!candidates.length) throw new QueryError("請選擇與台北車站同線的捷運起點。");
  const [timetable, travels, frequencies] = await Promise.allSettled([
    optionalMetro<Timetable>("StationTimeTable/TRTC"),
    optionalMetro<Travel>("S2STravelTime/TRTC"),
    optionalMetro<Frequency>("Frequency/TRTC"),
  ]);
  const first: Leg[] = [];
  const windows: Window[] = [];
  const rows = <T>(result: PromiseSettledResult<T[]>): T[] => result.status === "fulfilled" ? result.value : [];
  for (const { route, ordered, start, end } of candidates) {
    const target = ordered.at(-1)!;
    const label = `淡水信義線・往${target.StationName.Zh_tw}`;
    function onRoute(row: { RouteID?: string; LineID?: string; Direction?: number }) {
      return (row.RouteID === route.RouteID || (!row.RouteID && row.LineID === (route.LineID ?? "R"))) &&
        (row.Direction === undefined || row.Direction === route.Direction);
    }
    const segments = rows(travels).filter(onRoute).flatMap((item) => item.TravelTimes ?? []);
    let seconds = 0;
    let complete = true;
    for (let index = start; index < end; index++) {
      const edge = segments.find((part) => part.FromStationID === ordered[index].StationID && part.ToStationID === ordered[index + 1].StationID);
      if (!edge || !Number.isFinite(edge.RunTime) || edge.RunTime <= 0) {
        complete = false;
        break;
      }
      seconds += edge.RunTime + (index < end - 1 ? edge.StopTime ?? 0 : 0);
    }
    for (const day of [offsetDate(query.date, -1), query.date, offsetDate(query.date, 1)]) {
      const applicable = rows(timetable).filter((row) => {
        const terminus = row.DestinationStationID ?? row.DestinationStaionID;
        return onRoute(row) && available(day, row) && (!terminus || terminus === target.StationID);
      });
      const timeAt = (id: string) => applicable.filter((row) => row.StationID === id).flatMap((row) => row.Timetables ?? []);
      const departures = timeAt(query.origin);
      const arrivals = timeAt(metroTransfer.metroId);
      const scheduled = departures.flatMap((trip) => {
        const departure = parseClock(day, trip.DepartureTime);
        if (!Number.isFinite(departure)) return [];
        const matches = arrivals.flatMap((other) => {
          let arrival = parseClock(day, other.ArrivalTime || other.DepartureTime);
          if (!Number.isFinite(arrival)) return [];
          if (arrival < departure) arrival += 1440 * minute;
          const idMatch = Boolean(trip.TripID && trip.TripID === other.TripID);
          const durationMatch = !trip.TripID && !other.TripID && complete && Math.abs(arrival - departure - seconds * 1000) < minute;
          return (idMatch || durationMatch) && arrival > departure && arrival - departure < 120 * minute ? [arrival] : [];
        });
        if (matches.length !== 1) return [];
        return [{ from: query.origin, to: query.transfer, metro: true as const, departure, arrival: matches[0], label }];
      });
      if (departures.length && scheduled.length === departures.length && new Set(scheduled.map((leg) => leg.arrival)).size === scheduled.length) {
        first.push(...scheduled);
      } else if (complete) {
        for (const frequency of rows(frequencies).filter((row) => onRoute(row) && available(day, row))) {
          for (const band of frequency.Headways ?? []) {
            const start = parseClock(day, band.StartTime);
            let end = parseClock(day, band.EndTime);
            if (end < start) end += 1440 * minute;
            if (Number.isFinite(start) && Number.isFinite(end) && end > start && Number.isFinite(band.MaxHeadwayMins) && band.MaxHeadwayMins > 0) {
              windows.push({ start, end, headway: band.MaxHeadwayMins, ride: Math.ceil(seconds / 60), label });
            }
          }
        }
      }
    }
  }
  if (!first.length && !windows.length) {
    const rejected = [timetable, travels, frequencies].find((result) => result.status === "rejected");
    if (rejected?.status === "rejected") throw rejected.reason;
  }
  return { first, windows };
}

async function dailyRail(day: string): Promise<RawTrain[]> {
  const result = await get<{ TrainTimetables?: RawTrain[] } | RawTrain[]>(`v3/Rail/TRA/DailyTrainTimetable/TrainDate/${day}`, scheduleTTL);
  const trains = Array.isArray(result) ? result : result.TrainTimetables;
  if (!Array.isArray(trains)) throw new Error("Invalid TDX timetable");
  return trains;
}

export async function liveSearch(query: Query) {
  const catalog = await liveCatalog();
  const origins = query.mode === "rail" ? catalog.rail : catalog.metro;
  const auto = query.mode === "rail" && query.transfer === automaticTransfer;
  if (!origins.some(({ id }) => id === query.origin) ||
      (!auto && !catalog.rail.some(({ id }) => id === query.transfer)) ||
      !catalog.rail.some(({ id }) => id === query.destination) ||
      (query.mode !== "rail" && query.transfer !== metroTransfer.railId)) {
    throw new QueryError("請重新選擇起點、轉乘站與目的地。");
  }
  const today = taipeiDate.format(Date.now());
  const days = [-1, 0, 1].map((offset) => offsetDate(query.date, offset));
  const [schedules, metro] = await Promise.all([
    Promise.all(days.map(async (day) => {
      try {
        return { day, trains: await dailyRail(day) };
      } catch (error) {
        if (error instanceof TdxError && [400, 404, 422].includes(error.status)) {
          if (day !== query.date) return { day, trains: [] };
          throw new QueryError(`TDX 尚未提供 ${day} 的台鐵時刻表。請確認可查日期，目前台北日期為 ${today}。`);
        }
        throw error;
      }
    })),
    query.mode !== "rail" && (query.mode !== "reverse" || query.train) ? liveMetro(query) : null,
  ]);
  // Build the code mapping from the current provider's labeled train metadata.
  const expressCodes = new Set(schedules.flatMap(({ trains }) => trains.flatMap(({ TrainInfo }) =>
    TrainInfo?.TrainTypeCode != null && /自[強强]/.test(TrainInfo.TrainTypeName?.Zh_tw ?? "") ? [String(TrainInfo.TrainTypeCode)] : [])));
  const runs = schedules.flatMap(({ trains, day }) => railRuns(trains, day, expressCodes));
  if (auto) return searchRailAutomatically(query, runs);
  const first = query.mode === "rail" ? legsBetween(runs, query.origin, query.transfer) : metro?.first ?? [];
  const nextMidnight = instant(offsetDate(query.date, 2), "00:00");
  return search(query, first, legsBetween(runs, query.transfer, query.destination).filter((leg) => leg.departure < nextMidnight), metro?.windows);
}
