import { NavGate } from "@picoframe/frame";
import type { ReactNode } from "react";
import { useMpRevealed } from "./navPredicates";
import { useMultiplayer } from "./store";

/**
 * Route guard for a page that needs a connection seen this session: sends
 * anybody who has none to the lobby page. A reload can reach the page before
 * the connections Rust kept open are reattached, so it draws nothing until they
 * are, rather than sending a player whose room is still up away (issue #6262).
 */
export function RevealedRouteGate({ children }: { children: ReactNode }) {
  const { reattaching } = useMultiplayer();
  if (reattaching) return null;
  return (
    <NavGate use={useMpRevealed} redirectTo="/lobby">
      {children}
    </NavGate>
  );
}
