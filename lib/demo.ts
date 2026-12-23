import { automaticTransfer, connectMetroLines, highSpeedHubs, instant, legsBetween, minute, offsetDate, search, searchDirect, searchRailAutomatically, searchToMetro, type Catalog, type Leg, type Outcome, type Query, type RailRun, type Window } from "./journey.ts";
import { demoHighSpeed, demoHighSpeedStations, demoMetroStations, demoMetroTrips } from "./demo-network.ts";
import { networkStations } from "./network.ts";

const songjiangRoute = { origin: "G15", interchange: "R11", walking: 4 };

const demoStations = {
  rail: [
    { id: "1040", name: "臺北" }, { id: "1020", name: "松山" }, { id: "1080", name: "板橋" }, { id: "1030", name: "南港" },
    { id: "1210", name: "新竹" }, { id: "3230", name: "豐原" }, { id: "3240", name: "栗林" }, { id: "3260", name: "頭家厝" },
    { id: "3300", name: "臺中" },
  ],
  metro: [{ id: "R12", name: "雙連" }, { id: "R11", name: "中山" }, { id: songjiangRoute.origin, name: "松江南京" }],
  metroAll: demoMetroStations,
  hsr: demoHighSpeedStations,
};
export const demoCatalog: Catalog = { ...demoStations, network: networkStations(demoStations) };
export const metroTransfer = { metroId: "R10", railId: "1040", walking: 8 };
export const sample: Query = {
  mode: "rail", origin: "3260", transfer: "3230", destination: "1210", date: "",
  time: "07:45", express: true, minimum: 10, walking: metroTransfer.walking, buffer: 5, entry: 2,
};
const rows = [
  ["3260", "3230", "07:56", "08:10", "2114", "區間車"],
  ["3260", "3230", "08:56", "09:10", "2124", "區間車"],
  ["3260", "3230", "23:41", "23:55", "2284", "區間車"],
  ["3260", "1210", "08:00", "09:19", "2118", "區間車"],
  ["3230", "1210", "08:16", "09:01", "108", "自強號"],
  ["3230", "1210", "08:25", "09:12", "112", "自強號"],
  ["3230", "1210", "08:43", "09:50", "2144", "區間車"],
  ["3230", "1210", "09:25", "10:12", "118", "自強號"],
  ["3230", "1210", "00:10", "00:57", "138", "自強號"],
  ["1040", "1210", "09:00", "10:03", "117", "自強號"],
  ["1040", "1210", "09:28", "10:35", "119", "自強號"],
  ["1040", "1210", "09:46", "11:02", "1163", "區間車"],
  ["1020", "1080", "08:23", "08:42", "1137", "區間車"],
  ["1080", "1020", "10:51", "11:10", "1154", "區間車"],
];
export function demoSearch(query: Query): Outcome {
  if (query.mode === "hsr") return searchDirect(query, demoHighSpeed(query.date, query.origin, query.destination));
  if (query.mode === "metroDirect") {
    const rides = demoMetroTrips(query.date, query.origin, query.destination);
    return rides.length ? searchDirect(query, rides) : { reason: "metroRoute" };
  }

  const runs: RailRun[] = [query.date, offsetDate(query.date, 1)].flatMap((serviceDate) =>
    rows.filter((row) => serviceDate === query.date || row[2] === "00:10").map(([from, to, depart, arrive, number, label]) => {
      const stop = (id: string, arrival: string, departure: string) => ({
        id, arrival: instant(serviceDate, arrival), departure: instant(serviceDate, departure),
      });
      const stops = [stop(from, "", depart), stop(to, arrive, "")];
      if (number === "2114") stops.splice(1, 0, stop("3240", "08:03", "08:04"));
      if (number === "108") {
        stops[0].arrival = instant(serviceDate, "08:15");
        stops.unshift(stop("3240", "", "08:14"));
      }
      if (number === "1137") stops.splice(1, 0, stop("1040", "08:30", "08:31"));
      if (number === "1154") stops.splice(1, 0, stop("1040", "11:03", "11:04"));
      return { number, label, serviceDate, express: label === "自強號", stops };
    }),
  );
  const hub = highSpeedHubs.find(({ id }) => id === query.transfer);
  if (hub && (query.mode === "metroHsr" || query.mode === "railHsr" || query.mode === "hsrRail" || query.mode === "reverseHsr")) {
    if (query.mode === "hsrRail") {
      return search(query, demoHighSpeed(query.date, query.origin, hub.id), legsBetween(runs, hub.rail, query.destination));
    }
    const first = query.mode === "railHsr" ? legsBetween(runs, query.origin, hub.rail) :
      hub.metro.flatMap((station) => demoMetroTrips(query.date, query.origin, station));
    return search(query, first, demoHighSpeed(query.date, hub.id, query.destination));
  }
  if (hub && (query.mode === "railMetro" || query.mode === "hsrMetro")) {
    const first = query.mode === "railMetro" ? legsBetween(runs, query.origin, hub.rail) :
      demoHighSpeed(query.date, query.origin, hub.id);
    const second = hub.metro.flatMap((station) => demoMetroTrips(query.date, station, query.destination));
    return second.length ? searchToMetro(query, first, second) : { reason: "metroRoute" };
  }
  if (query.mode === "rail" && query.transfer === automaticTransfer) return searchRailAutomatically(query, runs);
  const second = legsBetween(runs, query.transfer, query.destination);
  if (query.mode === "rail") {
    return search(query, legsBetween(runs, query.origin, query.transfer), second);
  }
  if (query.transfer !== metroTransfer.railId || !demoCatalog.metro.some((station) => station.id === query.origin)) {
    const railHub = highSpeedHubs.find(({ rail }) => rail === query.transfer);
    const rides = railHub?.metro.flatMap((station) => demoMetroTrips(query.date, query.origin, station)) ?? [];
    return rides.length ? search(query, rides, second) : { reason: "metroRoute" };
  }
  const label = "淡水信義線・往象山";
  const ride = query.origin === "R12" ? 5 : 3;
  const from = query.origin;
  const to = query.transfer;
  if (!demoCatalog.metro.some((station) => station.id === from) || to !== metroTransfer.railId) return { reason: "metro" } as const;
  if (from === "R12") {
    const windows: Window[] = [{ start: instant(query.date, "06:00"), end: instant(query.date, "23:59") + minute, headway: 6, ride, label }];
    return search(query, [], second, windows);
  }
  const start = instant(query.date, "06:00");
  const departureTimes = Array.from({ length: 180 }, (_, index) => start + index * 6 * minute)
    .filter((time) => time !== instant(query.date, "08:48"));
  departureTimes.push(instant(query.date, "08:44"), instant(query.date, "08:45"));
  const crossLine = from === songjiangRoute.origin;
  const first: Leg[] = departureTimes.map((departure) => ({
    from: crossLine ? songjiangRoute.interchange : from,
    to, departure, arrival: departure + ride * minute, metro: true, label,
  }));
  if (crossLine) {
    // Both line platforms use the same physical Zhongshan station ID in the demo.
    const feeders: Leg[] = Array.from({ length: 216 }, (_, index) => {
      const departure = start + index * 5 * minute;
      return {
        from, to: songjiangRoute.interchange, departure, arrival: departure + 3 * minute,
        metro: true, label: "松山新店線・往新店",
      };
    });
    return search(query, connectMetroLines(feeders, first, songjiangRoute.walking), second);
  }
  return search(query, first, second);
}
