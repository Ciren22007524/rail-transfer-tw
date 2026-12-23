import { metroTransfer } from "./demo.ts";
import { networkStations, searchNetwork } from "./network.ts";
import { automaticTransfer, connectMetroServices, highSpeedHubs, legsBetween, instant, minute, offsetDate, parseClock, railRuns, routeExists, search, searchDirect, searchRailAutomatically, searchToMetro, taipeiDate, type Catalog, type Leg, type Outcome, type Query, type RawTrain, type Window } from "./journey.ts";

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
  readonly status: number;
  constructor(status: number) {
    super(`TDX HTTP ${status}`);
    this.status = status;
  }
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
type HighSpeedTimetable = { DailyTrainInfo: { TrainNo: string }; StopTimes: RawTrain["StopTimes"] };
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
const hsrPath = "v2/Rail/THSR";
const hsrId = (station: string) => `H${station}`;
const metroLineNames: Record<string, string> = {
  R: "淡水信義線", G: "松山新店線", O: "中和新蘆線", BL: "板南線", BR: "文湖線", Y: "環狀線",
};
const metroInterchanges = [
  { stations: ["G14", "R11"], walking: 4 },
  { stations: ["R10", "BL12"], walking: 6 },
  { stations: ["G12", "BL11"], walking: 4 },
  { stations: ["R08", "G10"], walking: 5 },
  { stations: ["G15", "O08"], walking: 5 },
  { stations: ["BL14", "O07"], walking: 5 },
  { stations: ["BL15", "BR10"], walking: 6 },
  { stations: ["R07", "O06"], walking: 5 },
  { stations: ["G09", "O05"], walking: 5 },
  { stations: ["G16", "BR11"], walking: 5 },
] as const;

export async function liveCatalog(): Promise<Catalog> {
  const [rail, metro, routes, hsr] = await Promise.allSettled([
    get<RailStations>("v3/Rail/TRA/Station", stationTTL),
    get<NamedStation[]>(`${metroPath}/Station/TRTC`, stationTTL),
    routeList(),
    get<RailStations>(`${hsrPath}/Station`, stationTTL),
  ]);
  const catalogRows = (result: PromiseSettledResult<RailStations>) => result.status === "fulfilled"
    ? stations(Array.isArray(result.value) ? result.value : result.value.Stations) : [];
  const railStations = catalogRows(rail);
  const metroStations = catalogRows(metro);
  const highSpeedStations = catalogRows(hsr).map((station) => ({ ...station, id: hsrId(station.id) }));
  if (!railStations.length && !metroStations.length && !highSpeedStations.length) {
    throw new Error("No station catalog available");
  }
  const validRoutes = routes.status === "fulfilled" ? routes.value : [];
  const reachable = new Set([metroTransfer.metroId]);
  for (const route of validRoutes.filter(({ Stations }) => Stations.some((station) => reachable.has(station.StationID)))) {
    route.Stations.forEach(({ StationID }) => reachable.add(StationID));
  }
  const connectedPlatforms = new Set<string>(metroInterchanges.flatMap(({ stations: platforms }) =>
    platforms.some((platform) => reachable.has(platform)) ? [...platforms] : []));
  for (const route of validRoutes.filter(({ Stations }) => Stations.some((station) => connectedPlatforms.has(station.StationID)))) {
    route.Stations.forEach(({ StationID }) => reachable.add(StationID));
  }
  const available = {
    rail: railStations,
    metro: metroStations.filter(({ id }) => reachable.has(id) && id !== metroTransfer.metroId),
    metroAll: metroStations,
    hsr: highSpeedStations,
  };
  return { ...available, network: networkStations(available) };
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

async function liveMetroLeg(routes: Route[], date: string, origin: string, destination: string) {
  const candidates = routes.flatMap((route) => {
    const ordered = [...route.Stations].sort((a, b) => a.Sequence - b.Sequence);
    const start = ordered.findIndex(({ StationID }) => StationID === origin);
    const end = ordered.findIndex(({ StationID }) => StationID === destination);
    return start >= 0 && end > start ? [{ route, ordered, start, end }] : [];
  });
  if (!candidates.length) return { first: [], windows: [], connected: false };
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
    const line = route.LineID ?? /^[A-Z]+/.exec(origin)?.[0] ?? route.RouteID;
    const label = `${metroLineNames[line] ?? "台北捷運"}・往${target.StationName.Zh_tw}`;
    function onRoute(row: { RouteID?: string; LineID?: string; Direction?: number }) {
      return (row.RouteID === route.RouteID || (!row.RouteID && row.LineID === line)) &&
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
    for (const day of [offsetDate(date, -1), date, offsetDate(date, 1)]) {
      const applicable = rows(timetable).filter((row) => {
        const terminus = row.DestinationStationID ?? row.DestinationStaionID;
        return onRoute(row) && available(day, row) && (!terminus || terminus === target.StationID);
      });
      const timeAt = (id: string) => applicable.filter((row) => row.StationID === id).flatMap((row) => row.Timetables ?? []);
      const departures = timeAt(origin);
      const arrivals = timeAt(destination);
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
        return [{ from: origin, to: destination, metro: true as const, departure, arrival: matches[0], label }];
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
  return { first, windows, connected: true };
}

async function liveMetro(date: string, origin: string, destinations: readonly string[], resultDestination?: string) {
  const routes = await routeList();
  const stationNames = new Map(routes.flatMap(({ Stations }) => Stations.map((station) =>
    [station.StationID, station.StationName.Zh_tw.replace("臺", "台")] as const)));
  const hasSegment = (from: string, to: string) => routes.some(({ Stations }) => {
    const start = Stations.find((stop) => stop.StationID === from);
    const end = Stations.find((stop) => stop.StationID === to);
    return !!start && !!end && start.Sequence < end.Sequence;
  });
  const options = await Promise.all(destinations.map(async (destination) => {
    const direct = await liveMetroLeg(routes, date, origin, destination);
    if (direct.first.length || direct.windows.length) return direct;
    const connections = metroInterchanges.flatMap(({ stations: [a, b], walking }) => {
      if (!stationNames.get(a) || stationNames.get(a) !== stationNames.get(b)) return [];
      return [[a, b], [b, a]].filter(([from, to]) => hasSegment(origin, from) && hasSegment(to, destination))
        .map(([from, to]) => ({ from, to, walking }));
    });
    const joined = await Promise.all(connections.map(async ({ from, to, walking }) => {
      const [incoming, outgoing] = await Promise.all([
        liveMetroLeg(routes, date, origin, from),
        liveMetroLeg(routes, date, to, destination),
      ]);
      return connectMetroServices(incoming, outgoing, origin, to, destination, walking);
    }));
    return {
      first: joined.flatMap(({ first }) => first),
      windows: joined.flatMap(({ windows }) => windows),
      connected: direct.connected || connections.length > 0,
    };
  }));
  return {
    first: options.flatMap(({ first }) => resultDestination ? first.map((leg) => ({ ...leg, to: resultDestination })) : first),
    windows: options.flatMap(({ windows }) => windows),
    connected: options.some(({ connected }) => connected),
  };
}

async function dailyRail(day: string): Promise<RawTrain[]> {
  const result = await get<{ TrainTimetables?: RawTrain[] } | RawTrain[]>(`v3/Rail/TRA/DailyTrainTimetable/TrainDate/${day}`, scheduleTTL);
  const trains = Array.isArray(result) ? result : result.TrainTimetables;
  if (!Array.isArray(trains)) throw new Error("Invalid TDX timetable");
  return trains;
}

async function datedSchedules<T>(date: string, label: string, load: (day: string) => Promise<T[]>) {
  return Promise.all([-1, 0, 1].map(async (offset) => {
    const day = offsetDate(date, offset);
    try {
      return { day, trains: await load(day) };
    } catch (error) {
      if (!(error instanceof TdxError) || ![400, 404, 422].includes(error.status)) throw error;
      if (offset !== 0) return { day, trains: [] };
      const today = taipeiDate.format(Date.now());
      throw new QueryError(`TDX 尚未提供 ${day} 的${label}時刻表。請確認可查日期，目前台北日期為 ${today}。`);
    }
  }));
}

async function liveRailRuns(date: string) {
  const schedules = await datedSchedules(date, "台鐵", dailyRail);
  const expressCodes = new Set(schedules.flatMap(({ trains }) => trains.flatMap(({ TrainInfo }) =>
    TrainInfo?.TrainTypeCode != null && /自[強强]/.test(TrainInfo.TrainTypeName?.Zh_tw ?? "") ? [String(TrainInfo.TrainTypeCode)] : [])));
  return schedules.flatMap(({ trains, day }) => railRuns(trains, day, expressCodes));
}

async function dailyHighSpeed(day: string): Promise<HighSpeedTimetable[]> {
  const result = await get<HighSpeedTimetable[] | { TrainTimetables: HighSpeedTimetable[] }>(
    `${hsrPath}/DailyTimetable/TrainDate/${day}`, scheduleTTL);
  const trains = Array.isArray(result) ? result : result.TrainTimetables;
  if (!Array.isArray(trains)) throw new Error("Invalid TDX high-speed timetable");
  return trains;
}

async function highSpeedLegs(date: string, from: string, to: string) {
  const schedules = await datedSchedules(date, "高鐵", dailyHighSpeed);
  const runs = schedules.flatMap(({ trains, day }) => railRuns(trains.map((train) => ({
    TrainInfo: { TrainNo: train.DailyTrainInfo.TrainNo, TrainTypeCode: "", TrainTypeName: { Zh_tw: "高鐵" } },
    StopTimes: train.StopTimes.map((stop) => ({ ...stop, StationID: hsrId(stop.StationID) })),
  })), day, new Set()));
  return legsBetween(runs, from, to).map((leg) => ({ ...leg, highSpeed: true }));
}

export async function liveSearch(query: Query): Promise<Outcome> {
  const catalog = await liveCatalog();
  if (!routeExists(catalog, query)) throw new QueryError("請重新選擇起點、轉乘站與目的地。");
  const { mode, date, origin, transfer, destination } = query;
  if (mode === "network") return searchNetwork(query, catalog, liveSearch);
  const nextMidnight = instant(offsetDate(date, 2), "00:00");
  const inWindow = (leg: Leg) => leg.departure < nextMidnight;

  if (mode === "hsr") return searchDirect(query, await highSpeedLegs(date, origin, destination));
  if (mode === "metroDirect") {
    const metro = await liveMetro(date, origin, [destination]);
    if (!metro.connected) return { reason: "metroRoute" };
    if (!metro.first.length && !metro.windows.length) return { reason: "metro" };
    return searchDirect(query, metro.first, metro.windows);
  }

  const hub = highSpeedHubs.find(({ id }) => id === transfer);
  if (hub && (mode === "metroHsr" || mode === "reverseHsr")) {
    const [first, second] = await Promise.all([
      mode === "reverseHsr" && !query.train ? null : liveMetro(date, origin, hub.metro, hub.id),
      highSpeedLegs(date, hub.id, destination),
    ]);
    return !first || first.connected
      ? search(query, first?.first ?? [], second.filter(inWindow), first?.windows) : { reason: "metroRoute" };
  }
  if (hub && (mode === "railHsr" || mode === "hsrRail")) {
    const [rail, highSpeed] = await Promise.all([
      liveRailRuns(date),
      mode === "railHsr" ? highSpeedLegs(date, hub.id, destination) : highSpeedLegs(date, origin, hub.id),
    ]);
    return mode === "railHsr"
      ? search(query, legsBetween(rail, origin, hub.rail), highSpeed.filter(inWindow))
      : search(query, highSpeed, legsBetween(rail, hub.rail, destination).filter(inWindow));
  }
  if (hub && (mode === "railMetro" || mode === "hsrMetro")) {
    const [first, metro] = await Promise.all([
      mode === "railMetro" ? liveRailRuns(date).then((rail) => legsBetween(rail, origin, hub.rail)) : highSpeedLegs(date, origin, hub.id),
      Promise.all(hub.metro.map((station) => liveMetro(date, station, [destination]))),
    ]);
    if (!metro.some(({ connected }) => connected)) return { reason: "metroRoute" };
    return searchToMetro(query, first, metro.flatMap(({ first }) => first).filter(inWindow),
      metro.flatMap(({ windows }) => windows));
  }

  const railHub = highSpeedHubs.find(({ rail }) => rail === transfer);
  const [rail, metro] = await Promise.all([
    liveRailRuns(date),
    railHub && (mode === "metro" || (mode === "reverse" && query.train))
      ? liveMetro(date, origin, railHub.metro, transfer) : null,
  ]);
  if (mode === "rail" && transfer === automaticTransfer) return searchRailAutomatically(query, rail);
  if (metro && !metro.connected) return { reason: "metroRoute" };
  const first = mode === "rail" ? legsBetween(rail, origin, transfer) : metro?.first ?? [];
  return search(query, first, legsBetween(rail, transfer, destination).filter(inWindow), metro?.windows);
}
