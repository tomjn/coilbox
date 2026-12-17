import type { ReactNode } from "react";
import { usePlay } from "@/play/PlayProvider";
import { MultiplayerProvider } from "./store";

/** The provider, told about the engine that is up. Must sit in `PlayProvider`. */
export function RunAwareMultiplayerProvider({
  children,
}: {
  children: ReactNode;
}) {
  const { looking, running, about } = usePlay();
  const hosted = running && about?.battle?.hosted === true;
  return (
    <MultiplayerProvider hostedRun={looking ? null : hosted}>
      {children}
    </MultiplayerProvider>
  );
}
