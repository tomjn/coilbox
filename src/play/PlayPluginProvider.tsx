import type { ReactNode } from "react";
import { FollowedPacksStartRefresh } from "./followedPacks";
import { HoldViewsForGame } from "./HoldViewsForGame";
import { PlayProvider } from "./PlayProvider";

/**
 * What the play plugin mounts for the life of the app: the shared game run, the
 * refresh of followed preset packs at app start, and the hold on 3D views while
 * a game is in front. Kept out of `PlayProvider`,
 * which is mounted bare wherever a test needs a launch, because the refresh reads
 * the frame's settings.
 */
export function PlayPluginProvider({ children }: { children: ReactNode }) {
  return (
    <PlayProvider>
      <FollowedPacksStartRefresh />
      <HoldViewsForGame />
      {children}
    </PlayProvider>
  );
}
