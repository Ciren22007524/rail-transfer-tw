import Planner from "./planner";
import { taipeiDate } from "../lib/journey";
import { dataSource } from "../lib/tdx";

export const dynamic = "force-dynamic";

export default function Home() {
  return <Planner today={taipeiDate.format(Date.now())} source={dataSource()} />;
}
