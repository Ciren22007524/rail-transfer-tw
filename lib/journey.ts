export const minute = 60_000;
export const taipeiDate = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit",
});
const taipeiClock = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Taipei", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

export const instant = (date: string, time: string) => Date.parse(`${date}T${time}:00+08:00`);
export const offsetDate = (date: string, days: number) => taipeiDate.format(instant(date, "12:00") + days * 1440 * minute);
export const clock = (time: number) => taipeiClock.format(time);
export function displayTime(time: number, date: string) {
  const day = taipeiDate.format(time);
  const prefix = day === date ? "" : day === offsetDate(date, 1) ? "次日 " : day === offsetDate(date, -1) ? "前日 " : day.slice(5).replace("-", "/") + " ";
  return prefix + clock(time);
}

export type Station = { id: string; name: string };
export type Catalog = { rail: Station[]; metro: Station[]; metroAll: Station[]; hsr: Station[]; network: Station[] };
type Ride = {
  from: string;
  to: string;
  departure: number;
  arrival: number;
  label: string;
  number?: string;
  serviceDate?: string;
  express?: boolean;
  metro?: boolean;
  highSpeed?: boolean;
  estimated?: boolean;
  originWait?: number;
};
export type MetroChange = { incoming: Ride; outgoing: Ride; walking: number };
export type Leg = Ride & { metroChange?: MetroChange };

export function metroChangeWait(change: MetroChange) {
  return Math.floor((change.outgoing.departure - change.incoming.arrival) / minute - change.walking);
}

export function connectMetroLines(incoming: Ride[], outgoing: Ride[], walking: number): Leg[] {
  const byLatestDeparture = incoming.filter((ride) => ride.metro).sort((a, b) => b.departure - a.departure);
  return outgoing.flatMap((next) => {
    if (!next.metro) return [];
    const deadline = next.departure - walking * minute;
    // For a given second train, the latest feasible feeder leaves the most time at the origin.
    const feeder = byLatestDeparture.find((ride) => ride.to === next.from && ride.arrival <= deadline);
    if (!feeder) return [];
    return [joinMetroRides(feeder, next, walking)];
  });
}
function joinMetroRides(incoming: Ride, outgoing: Ride, walking: number): Leg {
  return {
    from: incoming.from, to: outgoing.to, departure: incoming.departure, arrival: outgoing.arrival,
    label: `${incoming.label} → ${outgoing.label}`, metro: true, estimated: incoming.estimated || outgoing.estimated,
    originWait: incoming.originWait, metroChange: { incoming, outgoing, walking },
  };
}

type MetroBand = { start: number; end: number; headway: number; ride: number; label: string };
export type Window = MetroBand & {
  change?: { station: string; walking: number; incoming: MetroBand; outgoing: MetroBand };
};
type MetroService = { first: Leg[]; windows: Window[] };

function windowRide(window: Window, from: string, to: string, departure: number): Leg {
  const change = window.change;
  if (change) {
    const incoming = windowRide(change.incoming, from, change.station, departure);
    const goesAt = incoming.arrival + (change.walking + change.outgoing.headway) * minute;
    return joinMetroRides(incoming, windowRide(change.outgoing, change.station, to, goesAt), change.walking);
  }
  return {
    from, to, departure, arrival: departure + window.ride * minute,
    metro: true, estimated: true, originWait: window.headway, label: window.label,
  };
}

export function connectMetroServices(incoming: MetroService, outgoing: MetroService, origin: string, interchange: string,
  destination: string, walking: number): MetroService {
  const feeders = incoming.first.map((leg) => ({ ...leg, to: interchange }));
  const fixed = connectMetroLines(feeders, outgoing.first, walking);
  const startEstimated = outgoing.first.flatMap((next) => incoming.windows.flatMap((band) => {
    const departure = Math.min(next.departure - (walking + band.ride) * minute, band.end - minute);
    if (departure - band.headway * minute < band.start) return [];
    return [joinMetroRides(windowRide(band, origin, interchange, departure), next, walking)];
  }));
  const endEstimated = feeders.flatMap((first) => outgoing.windows.flatMap((band) => {
    const departure = Math.max(first.arrival + walking * minute, band.start) + band.headway * minute;
    if (departure >= band.end) return [];
    return [joinMetroRides(first, windowRide(band, interchange, destination, departure), walking)];
  }));
  const windows = incoming.windows.flatMap((from) => outgoing.windows.flatMap((to) => {
    // Limit the first boarding to times for which the second line's full headway is usable.
    const beforeChange = from.ride + walking;
    const start = Math.max(from.start, to.start - (beforeChange + from.headway) * minute);
    const end = Math.min(from.end, to.end - (beforeChange + to.headway) * minute);
    if (start + from.headway * minute >= end) return [];
    return [{
      start, end, headway: from.headway, ride: beforeChange + to.headway + to.ride,
      label: `${from.label} → ${to.label}`, change: { station: interchange, walking, incoming: from, outgoing: to },
    }];
  }));
  return { first: [...fixed, ...startEstimated, ...endEstimated], windows };
}
type ConnectionOptions = { spareMinutes: number; backup?: Leg };
export type Match = { first: Leg; second: Leg; wait: number } & ConnectionOptions;
export type Itinerary = (Match | { direct: Leg }) & { routeQuery?: Query };
export type ItineraryFilter = "all" | "direct" | "margin";
export const minimumFilterMargin = 5;

export function filterItineraries(trips: Itinerary[], filter: ItineraryFilter) {
  if (filter === "all") return trips;
  if (filter === "direct") return trips.filter((trip) => "direct" in trip && !trip.direct.metroChange);
  return trips.filter((trip) => !("direct" in trip) && trip.spareMinutes >= minimumFilterMargin);
}

export const automaticTransfer = "auto";
export const queryModes = {
  network: { label: "綜合查詢", origin: "network", destination: "network" },
  rail: { label: "台鐵", origin: "rail", destination: "rail" },
  hsr: { label: "高鐵", origin: "hsr", destination: "hsr" },
  metroDirect: { label: "捷運", origin: "metroAll", destination: "metroAll" },
  metro: { label: "捷運轉台鐵", origin: "metroAll", destination: "rail" },
  metroHsr: { label: "捷運轉高鐵", origin: "metroAll", destination: "hsr" },
  railHsr: { label: "台鐵轉高鐵", origin: "rail", destination: "hsr" },
  hsrRail: { label: "高鐵轉台鐵", origin: "hsr", destination: "rail" },
  railMetro: { label: "台鐵轉捷運", origin: "rail", destination: "metroAll" },
  hsrMetro: { label: "高鐵轉捷運", origin: "hsr", destination: "metroAll" },
  reverse: { label: "反查時間", origin: "metroAll", destination: "rail" },
  reverseHsr: { label: "反查接高鐵", origin: "metroAll", destination: "hsr" },
} as const;
export type QueryMode = keyof typeof queryModes;
export const noTransfer = "none";
export const directMode = (mode: QueryMode) => mode === "hsr" || mode === "metroDirect";
export const endpointMode = (mode: QueryMode) => directMode(mode) || mode === "network";
export const reverseMode = (mode: QueryMode) => mode === "reverse" || mode === "reverseHsr";
export const hubTransferMode = (mode: QueryMode) =>
  mode === "metroHsr" || mode === "railHsr" || mode === "hsrRail" ||
  mode === "railMetro" || mode === "hsrMetro" || mode === "reverseHsr";

export const highSpeedHubs = [
  { id: "H1000", name: "台北車站", rail: "1040", metro: ["R10", "BL12"], walking: 8 },
  { id: "H1010", name: "板橋車站", rail: "1080", metro: ["BL07"], walking: 10 },
  { id: "H0990", name: "南港車站", rail: "1030", metro: ["BL22"], walking: 8 },
] as const;
export type Advice = {
  train: Leg;
  metro: Leg;
  stationBy: number;
  arriveBy: number;
  entry: number;
  wait: number;
  ride: number;
  walking: number;
  buffer: number;
  spareMinutes: number;
  backup?: Leg;
};
export type Query = {
  mode: QueryMode;
  origin: string;
  transfer: string;
  destination: string;
  date: string;
  time: string;
  express: boolean;
  minimum: number;
  walking: number;
  buffer: number;
  entry: number;
  train?: string;
  recovery?: { firstKey: string; minutes: number };
};
export type RoutePreferences = Omit<Query, "date" | "time" | "train" | "recovery">;

export function routePreferences(query: RoutePreferences): RoutePreferences {
  const { mode, origin, transfer, destination, express, minimum, walking, buffer, entry } = query;
  return { mode, origin, transfer, destination, express, minimum, walking, buffer, entry };
}

export function isRoutePreferences(value: unknown): value is RoutePreferences {
  if (!value || typeof value !== "object") return false;
  const q = value as RoutePreferences;
  const validStation = (id: unknown) => typeof id === "string" && /^[A-Z0-9]{2,12}$/.test(id);
  const validMinutes = (n: unknown) => typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 120;
  return typeof q.mode === "string" && Object.hasOwn(queryModes, q.mode) &&
    [q.origin, q.destination].every(validStation) &&
    (endpointMode(q.mode) ? q.transfer === noTransfer && q.origin !== q.destination :
      validStation(q.transfer) || (q.mode === "rail" && q.transfer === automaticTransfer)) &&
    q.transfer !== q.destination && (q.mode !== "rail" || q.origin !== q.transfer) &&
    (q.transfer !== automaticTransfer || q.origin !== q.destination) &&
    typeof q.express === "boolean" && [q.minimum, q.walking, q.buffer, q.entry].every(validMinutes);
}

export function routeExists(catalog: Catalog, route: RoutePreferences) {
  const mode = queryModes[route.mode];
  if (!catalog[mode.origin].some((station) => station.id === route.origin) ||
      !catalog[mode.destination].some((station) => station.id === route.destination)) return false;
  if (endpointMode(route.mode)) return true;
  if (hubTransferMode(route.mode)) {
    const hub = highSpeedHubs.find(({ id }) => id === route.transfer);
    if (!hub) return false;
    const metroIds: readonly string[] = hub.metro;
    if (route.mode === "metroHsr" || route.mode === "reverseHsr") return !metroIds.includes(route.origin);
    if (route.mode === "railHsr") return route.origin !== hub.rail;
    if (route.mode === "railMetro") return route.origin !== hub.rail && !metroIds.includes(route.destination);
    if (route.mode === "hsrMetro") return route.origin !== hub.id && !metroIds.includes(route.destination);
    return route.origin !== hub.id && route.destination !== hub.rail;
  }
  if (route.mode !== "rail") {
    const hub = highSpeedHubs.find(({ rail }) => rail === route.transfer);
    const metroIds: readonly string[] = hub?.metro ?? [];
    return !!hub && !metroIds.includes(route.origin);
  }
  return route.transfer === automaticTransfer || catalog.rail.some((station) => station.id === route.transfer);
}

export type Outcome = {
  matches?: Match[];
  itineraries?: Itinerary[];
  trains?: Leg[];
  advice?: Advice;
  partial?: boolean;
  reason?: "first" | "second" | "connection" | "metro" | "metroRoute" | "railAuto" | "direct" | "network";
};
export function trainKey(leg: Leg) {
  return `${leg.serviceDate}/${leg.number}`;
}

export function legKey(leg: Leg) {
  return JSON.stringify([leg.from, leg.to, leg.label, leg.number, leg.serviceDate, leg.departure, leg.arrival,
    leg.metroChange?.outgoing.departure]);
}

function recoverFirst(legs: Leg[], recovery: Query["recovery"]) {
  if (!recovery) return legs;
  return legs.filter((leg) => legKey(leg) === recovery.firstKey)
    .map((leg) => ({ ...leg, arrival: leg.arrival + recovery.minutes * minute }));
}

const byDeparture = (a: Leg, b: Leg) => a.departure - b.departure || a.arrival - b.arrival;
const platformBy = (leg: Leg) => leg.departure - (leg.originWait ?? 0) * minute;
const originReady = (leg: Leg, entry: number) => leg.originWait ? platformBy(leg) - entry * minute : leg.departure;
function ridingMinutes(leg: Leg) {
  const rides = leg.metroChange ? [leg.metroChange.incoming, leg.metroChange.outgoing] : [leg];
  return Math.ceil(rides.reduce((elapsed, ride) => elapsed + ride.arrival - ride.departure, 0) / minute);
}
const sameTrain = (a: Leg, b: Leg) => !!a.number && !!b.number &&
  Boolean(a.highSpeed) === Boolean(b.highSpeed) && trainKey(a) === trainKey(b);

function nextTrain(trains: Leg[], index: number, incoming?: Leg, readyAt = -Infinity) {
  const planned = trains[index];
  for (let next = index + 1; next < trains.length; next++) {
    const candidate = trains[next];
    if (candidate.departure > planned.departure && candidate.from === planned.from && candidate.to === planned.to &&
        platformBy(candidate) >= readyAt &&
        !sameTrain(candidate, planned) &&
        (!incoming || incoming.metro || !sameTrain(incoming, candidate))) return candidate;
  }
}

export function matchLegs(first: Leg[], second: Leg[], minimum: number): Match[] {
  const departures = [...second].sort(byDeparture);
  return first.flatMap((incoming) => departures.flatMap((outgoing, index) => {
    const gap = outgoing.departure - incoming.arrival;
    const readyAt = incoming.arrival + minimum * minute;
    if (platformBy(outgoing) < readyAt || (!incoming.metro && sameTrain(incoming, outgoing))) return [];
    return [{
      first: incoming, second: outgoing, wait: Math.round(gap / minute),
      spareMinutes: Math.floor((platformBy(outgoing) - readyAt) / minute),
      backup: nextTrain(departures, index, incoming, readyAt),
    }];
  })).sort((a, b) => a.second.arrival - b.second.arrival || a.wait - b.wait || a.first.departure - b.first.departure);
}

function estimatedTrips(windows: Window[], earliest: number, second: Leg[], query: Query): Leg[] {
  const trips = new Map<string, Leg>();
  const entry = query.entry * minute;
  const connection = (query.walking + query.buffer) * minute;
  for (const train of second) {
    // Estimate a conservative boarding time from a possible station arrival.
    // Anchor each option to its connection deadline instead of inventing a timetable.
    const arriveBy = train.departure - connection;
    for (const window of windows) {
      const departure = Math.min(arriveBy - window.ride * minute, window.end - minute);
      const stationBy = departure - window.headway * minute - entry;
      if (stationBy < earliest || stationBy + entry < window.start) continue;
      const leg = windowRide(window, query.origin, query.transfer, departure);
      trips.set(legKey(leg), leg);
    }
  }
  return [...trips.values()];
}

export function searchDirect(query: Query, scheduled: Leg[], windows: Window[] = []): Outcome {
  const earliest = instant(query.date, query.time);
  const end = instant(offsetDate(query.date, 1), "00:00");
  const estimated: Leg[] = windows.flatMap((window) => {
    const departure = Math.max(earliest + query.entry * minute, window.start) + window.headway * minute;
    if (departure >= window.end) return [];
    return [windowRide(window, query.origin, query.destination, departure)];
  });
  const distinct = new Map<string, Leg>();
  for (const leg of [...scheduled, ...estimated]) {
    if (originReady(leg, query.entry) < earliest || leg.departure >= end) continue;
    const key = [leg.departure, leg.arrival, leg.number, leg.label].join("/");
    if (!distinct.has(key)) distinct.set(key, leg);
  }
  const itineraries = [...distinct.values()].sort((a, b) => a.arrival - b.arrival || byDeparture(a, b))
    .map((direct) => ({ direct }));
  return itineraries.length ? { itineraries } : { reason: "direct" };
}

export function searchToMetro(query: Query, first: Leg[], scheduled: Leg[], windows: Window[] = []): Outcome {
  const earliest = instant(query.date, query.time);
  const dayEnd = instant(offsetDate(query.date, 1), "00:00");
  const eligible = recoverFirst(first.filter((ride) => ride.departure >= earliest && ride.departure < dayEnd), query.recovery);
  if (!eligible.length) return { reason: "first" };
  if (!scheduled.length && !windows.length) return { reason: "metro" };
  const minimum = query.walking + query.buffer;
  const matches = eligible.flatMap((ride) => {
    const ready = ride.arrival + minimum * minute;
    const estimates = windows.flatMap((window) => {
      const departure = Math.max(ready, window.start) + window.headway * minute;
      if (departure >= window.end) return [];
      return [windowRide(window, query.transfer, query.destination, departure)];
    });
    const options = matchLegs([ride], [...scheduled, ...estimates], minimum);
    return options.slice(0, 3);
  }).sort((a, b) => a.second.arrival - b.second.arrival || a.wait - b.wait || a.first.departure - b.first.departure);
  return matches.length ? { matches } : { reason: "connection" };
}

export function reverseLookup(train: Leg, scheduled: Leg[], windows: Window[], query: Query): Advice | undefined {
  const { walking, buffer, entry } = query;
  const arriveBy = train.departure - (walking + buffer) * minute;
  const last = scheduled.filter((leg) => leg.arrival <= arriveBy)
    .sort((a, b) => platformBy(b) - platformBy(a) || a.arrival - b.arrival)[0];
  const common = { train, arriveBy, walking, buffer, entry };
  let latest: Advice | undefined = last ? {
    ...common, metro: last, stationBy: platformBy(last) - entry * minute, wait: last.originWait ?? 0,
    spareMinutes: Math.floor((arriveBy - last.arrival) / minute),
    ride: ridingMinutes(last),
  } : undefined;

  for (const window of windows) {
    const ride = window.ride;
    const wait = window.headway;
    const departure = Math.min(arriveBy - ride * minute, window.end - minute);
    const stationBy = departure - (wait + entry) * minute;
    if (stationBy + entry < window.start || (latest && stationBy <= latest.stationBy)) continue;
    const metro = windowRide(window, query.origin, query.transfer, departure);
    latest = {
      ...common, stationBy, ride: ridingMinutes(metro), wait, metro,
      spareMinutes: Math.floor((arriveBy - departure - ride * minute) / minute),
    };
  }
  return latest;
}

export function search(query: Query, first: Leg[], second: Leg[], windows: Window[] = []): Outcome {
  const dayStart = instant(query.date, "00:00");
  const dayEnd = dayStart + 1440 * minute;
  if (reverseMode(query.mode)) {
    const departures = second.filter((leg) => leg.departure >= dayStart).sort(byDeparture);
    const trains = departures.filter((leg) => leg.departure < dayEnd);
    if (!trains.length) return { trains, reason: "second" };
    if (!query.train) return { trains };
    const train = trains.find((leg) => trainKey(leg) === query.train);
    if (!train) return { trains, reason: "second" };
    const advice = reverseLookup(train, first, windows, query);
    if (advice) advice.backup = nextTrain(departures, departures.indexOf(train));
    return advice ? { trains, advice } : { trains, reason: first.length || windows.length ? "connection" : "metro" };
  }
  const earliest = instant(query.date, query.time);
  const validSecond = second.filter((leg) => leg.departure >= earliest && (!query.express || leg.express || leg.highSpeed));
  const validFirst = first.filter((leg) => originReady(leg, query.entry) >= earliest && leg.departure < dayEnd);
  const metroFeeder = query.mode === "metro" || query.mode === "metroHsr";
  if (!metroFeeder && !validFirst.length) return { reason: "first" };
  if (!validSecond.length) return { reason: "second" };
  if (metroFeeder) {
    if (!first.length && !windows.length) return { reason: "metro" };
    const activeWindows = windows.filter((window) => window.start < dayEnd && window.end > earliest);
    if (first.length && !validFirst.length && !activeWindows.length) return { reason: "first" };
    if (!first.length && !activeWindows.length) return { reason: "metro" };
    validFirst.push(...estimatedTrips(activeWindows, earliest, validSecond, query)
      .filter((leg) => leg.departure < dayEnd));
  }
  const feeders = recoverFirst(validFirst, query.recovery);
  if (query.recovery && !feeders.length) return { reason: "first" };
  const matches = matchLegs(feeders, validSecond, query.mode === "rail" ? query.minimum : query.walking + query.buffer);
  return matches.length ? { matches } : { reason: "connection" };
}

export type RawStop = {
  StationID: string;
  StopSequence: number;
  ArrivalTime: string;
  DepartureTime: string;
};
export type RawTrain = {
  TrainInfo: {
    TrainNo: string;
    TrainTypeCode: string;
    TrainTypeName?: { Zh_tw?: string };
  };
  StopTimes: RawStop[];
};
export function parseClock(date: string, value: string) {
  const parts = /^(\d{1,2}):([0-5]\d)(?::([0-5]\d))?$/.exec(value);
  if (!parts || Number(parts[1]) >= 48) return NaN;
  return instant(date, "00:00") + (Number(parts[1]) * 60 + Number(parts[2])) * minute + Number(parts[3] ?? 0) * 1000;
}

type RailStop = { id: string; arrival: number; departure: number };
export type RailRun = Pick<Leg, "label" | "express"> & { number: string; serviceDate: string; stops: RailStop[] };

export function railRuns(trains: RawTrain[], serviceDate: string, expressCodes: ReadonlySet<string>): RailRun[] {
  return trains.flatMap(({ TrainInfo: train, StopTimes }) => {
    if (!train?.TrainNo || !Array.isArray(StopTimes)) return [];
    let previous = -Infinity;
    const stops = [...StopTimes].sort((a, b) => a.StopSequence - b.StopSequence).map((stop) => {
      function rollover(value: string) {
        let time = parseClock(serviceDate, value);
        if (!Number.isFinite(time)) return NaN;
        while (time < previous) time += 1440 * minute;
        previous = time;
        return time;
      }
      return { id: stop.StationID, arrival: rollover(stop.ArrivalTime), departure: rollover(stop.DepartureTime) };
    });
    const { TrainTypeName, TrainNo, TrainTypeCode } = train;
    return [{
      serviceDate, number: TrainNo, express: expressCodes.has(String(TrainTypeCode)),
      label: TrainTypeName?.Zh_tw || "台鐵", stops,
    }];
  });
}

function railLeg(run: RailRun, from: RailStop, to: RailStop): Leg {
  return {
    from: from.id, to: to.id, departure: from.departure, arrival: to.arrival,
    label: run.label, number: run.number, serviceDate: run.serviceDate, express: run.express,
  };
}

export function legsBetween(runs: RailRun[], from: string, to: string): Leg[] {
  return runs.flatMap((run) => {
    const start = run.stops.findIndex((stop) => stop.id === from && Number.isFinite(stop.departure));
    if (start < 0) return [];
    const end = run.stops.find((stop, index) => index > start && stop.id === to && Number.isFinite(stop.arrival));
    return end ? [railLeg(run, run.stops[start], end)] : [];
  });
}

export function railLegs(trains: RawTrain[], serviceDate: string, from: string, to: string, expressCodes: ReadonlySet<string>): Leg[] {
  return legsBetween(railRuns(trains, serviceDate, expressCodes), from, to);
}

function compareItineraries(a: Itinerary, b: Itinerary) {
  const first = "direct" in a ? a.direct : a.second;
  const second = "direct" in b ? b.direct : b.second;
  return first.arrival - second.arrival ||
    ("direct" in a ? -1 : a.wait) - ("direct" in b ? -1 : b.wait) ||
    ("direct" in a ? a.direct : a.first).departure - ("direct" in b ? b.direct : b.first).departure;
}

export function searchRailAutomatically(query: Query, runs: RailRun[]): Outcome {
  const earliest = instant(query.date, query.time);
  const endOfDay = instant(offsetDate(query.date, 1), "00:00");
  const endOfWindow = instant(offsetDate(query.date, 2), "00:00");
  const incoming = new Map<string, Leg[]>();
  const outgoing = new Map<string, Leg[]>();
  const direct: Itinerary[] = [];

  function addLeg(index: Map<string, Leg[]>, id: string, leg: Leg) {
    const legs = index.get(id);
    if (legs) legs.push(leg);
    else index.set(id, [leg]);
  }

  for (const run of runs) {
    const { stops } = run;
    const start = stops.findIndex((stop) => stop.id === query.origin && stop.departure >= earliest && stop.departure < endOfDay);
    if (start >= 0) {
      for (const stop of stops.slice(start + 1)) {
        if (!Number.isFinite(stop.arrival) || stop.id === query.origin) continue;
        const leg = railLeg(run, stops[start], stop);
        if (stop.id === query.destination) {
          if (!query.express || run.express) direct.push({ direct: leg });
          break;
        }
        addLeg(incoming, stop.id, leg);
      }
    }
    if (query.express && !run.express) continue;
    const destination = stops.findIndex((stop) => stop.id === query.destination && Number.isFinite(stop.arrival));
    if (destination < 0) continue;
    for (const stop of stops.slice(0, destination)) {
      if (stop.id !== query.origin && stop.id !== query.destination && stop.departure >= earliest && stop.departure < endOfWindow) {
        addLeg(outgoing, stop.id, railLeg(run, stop, stops[destination]));
      }
    }
  }

  const connections = new Map<string, Match>();
  for (const [station, first] of incoming) {
    const second = outgoing.get(station);
    if (!second) continue;
    for (const match of matchLegs(first, second, query.minimum)) {
      const key = `${trainKey(match.first)}/${trainKey(match.second)}`;
      const current = connections.get(key);
      if (!current || compareItineraries(match, current) < 0) connections.set(key, match);
    }
  }
  const itineraries = [...direct, ...connections.values()].sort(compareItineraries);
  return itineraries.length ? { itineraries } : { reason: "railAuto" };
}
