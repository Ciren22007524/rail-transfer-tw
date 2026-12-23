import {
  automaticTransfer, highSpeedHubs, isRoutePreferences, legKey, noTransfer, routeExists,
  type Catalog, type Itinerary, type Outcome, type Query, type QueryMode, type Station,
} from "./journey.ts";

type System = "rail" | "hsr" | "metroAll";
export type NetworkSystem = System;
type Networks = Pick<Catalog, System>;
type Platform = { system: System; id: string };
type Place = Station & { platforms: Platform[] };

const systems: System[] = ["rail", "hsr", "metroAll"];
const names = { rail: "台鐵", hsr: "高鐵", metroAll: "捷運" };
const direct: Record<System, QueryMode> = { rail: "rail", hsr: "hsr", metroAll: "metroDirect" };
const cross: Partial<Record<`${System}/${System}`, QueryMode>> = {
  "rail/hsr": "railHsr",
  "rail/metroAll": "railMetro",
  "hsr/rail": "hsrRail",
  "hsr/metroAll": "hsrMetro",
  "metroAll/rail": "metro",
  "metroAll/hsr": "metroHsr",
};
const hubId = (id: string) => `X${id.slice(1)}`;

function networkPlaces(catalog: Networks): Place[] {
  const covered = new Set<string>();
  const hubs = highSpeedHubs.flatMap((hub) => {
    const options: Platform[] = [
      { system: "rail", id: hub.rail }, { system: "hsr", id: hub.id },
      ...hub.metro.map((id): Platform => ({ system: "metroAll", id })),
    ];
    const platforms = options.filter(({ system, id }) => catalog[system].some((station) => station.id === id));
    if (platforms.length < 2) return [];
    platforms.forEach(({ id }) => covered.add(id));
    return [{ id: hubId(hub.id), name: hub.name, platforms }];
  });
  const elsewhere = systems.flatMap((system) => catalog[system].flatMap(({ id, name }) =>
    covered.has(id) ? [] : [{ id, name: `${names[system]}・${name}`, platforms: [{ system, id }] }]));
  return [...hubs, ...elsewhere];
}

export function networkStations(catalog: Networks): Station[] {
  return networkPlaces(catalog).map(({ id, name }) => ({ id, name }));
}

export function includesSystem(trip: Itinerary, system: NetworkSystem) {
  const legs = "direct" in trip ? [trip.direct] : [trip.first, trip.second];
  return legs.some((leg) => (leg.metro ? "metroAll" : leg.highSpeed ? "hsr" : "rail") === system);
}

function candidateQueries(query: Query, catalog: Catalog) {
  const places = networkPlaces(catalog);
  const from = places.find(({ id }) => id === query.origin);
  const to = places.find(({ id }) => id === query.destination);
  if (!from || !to) return [];

  return from.platforms.flatMap((origin) => to.platforms.flatMap((destination) => {
    const pair = { ...query, origin: origin.id, destination: destination.id, express: false };
    if (origin.system === destination.system) {
      const transfer = origin.system === "rail" ? automaticTransfer : noTransfer;
      return [{ ...pair, mode: direct[origin.system], transfer }];
    }
    const mode = cross[`${origin.system}/${destination.system}`];
    if (!mode) return [];
    return highSpeedHubs.flatMap((hub) => {
      if (hubId(hub.id) === from.id || hubId(hub.id) === to.id) return [];
      const hasPlatform = (system: System) => system === "metroAll"
        ? catalog.metroAll.some(({ id }) => (hub.metro as readonly string[]).includes(id))
        : catalog[system].some(({ id }) => id === (system === "rail" ? hub.rail : hub.id));
      if (!hasPlatform(origin.system) || !hasPlatform(destination.system)) return [];
      const transfer = mode === "metro" ? hub.rail : hub.id;
      return [{ ...pair, mode, transfer, walking: hub.walking }];
    });
  })).filter((candidate) => isRoutePreferences(candidate) && routeExists(catalog, candidate));
}

export async function searchNetwork(query: Query, catalog: Catalog, search: (query: Query) => Outcome | Promise<Outcome>): Promise<Outcome> {
  const requests = candidateQueries(query, catalog);
  const responses = await Promise.allSettled(requests.map(async (route) => ({ route, outcome: await search(route) })));
  const unique = new Map<string, Itinerary>();
  let failure: PromiseRejectedResult | undefined;
  let partial = systems.some((system) => catalog[system].length === 0);
  for (const response of responses) {
    if (response.status === "rejected") {
      failure ??= response;
      partial = true;
      continue;
    }
    const { route, outcome } = response.value;
    if (outcome.reason === "metro") partial = true;
    for (const trip of outcome.itineraries ?? outcome.matches ?? []) {
      const key = "direct" in trip ? legKey(trip.direct) : `${legKey(trip.first)}/${legKey(trip.second)}`;
      if (!unique.has(key)) unique.set(key, { ...trip, routeQuery: route });
    }
  }
  const itineraries = [...unique.values()].sort((a, b) => {
    const arrivalA = ("direct" in a ? a.direct : a.second).arrival;
    const arrivalB = ("direct" in b ? b.direct : b.second).arrival;
    const waitA = "direct" in a ? 0 : a.wait;
    const waitB = "direct" in b ? 0 : b.wait;
    const departureA = ("direct" in a ? a.direct : a.first).departure;
    const departureB = ("direct" in b ? b.direct : b.first).departure;
    return arrivalA - arrivalB || waitA - waitB || departureA - departureB;
  });
  if (itineraries.length) return { itineraries, partial };
  if (failure && responses.every(({ status }) => status === "rejected")) throw failure.reason;
  return { reason: "network", partial };
}
