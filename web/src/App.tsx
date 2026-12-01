import { BatchList } from "./BatchList";
import { Deck } from "./Deck";
import { parseRoute, usePathname } from "./router";

export function App() {
  const route = parseRoute(usePathname());
  if (route.name === "deck") return <Deck key={route.batchId} batchId={route.batchId} />;
  return <BatchList />;
}
