import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { X } from "lucide-react";
import { useEffect, useState } from "react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { mpRelayTraffic } from "@/multiplayer/bindings";
import { usePlay } from "./PlayProvider";
import { ASK_EVERY_MS } from "./relayCarrying";

const X_BUTTON =
  "h-6 shrink-0 px-1 text-muted-foreground hover:text-foreground";

/**
 * The X beside the topbar's game indicator. It force-quits the running game or
 * replay and clears the run state, an escape hatch for when the indicator is
 * stuck because a launch never resolved (#925). Before the engine process exists
 * it abandons the launch. Draws nothing when neither is so.
 *
 * On a game the host is relaying it asks first, because everybody else in that
 * game is connected through this machine and ending it here ends it for all of
 * them (issue #2024).
 *
 * ## The warning does not depend on the figure (issue #2094)
 *
 * The X once asked first only when there was a traffic figure to draw, so
 * anything that took the figure away took the warning with it and left the
 * button doing the dangerous thing on the first press. A figure is a
 * nice-to-have that goes missing for several ordinary reasons. A relay carrying
 * every other player's traffic is a fact about what the X does.
 *
 * ## And it is about this game (issue #2097)
 *
 * `relayed` is a fact about the run that is on screen, put there by the launch
 * that started the relayed battle. It used to be the route this client last
 * hosted at, which describes a battle rather than a game and outlives the
 * battle it describes. A sidecar outlives its game too, by up to the four
 * minutes of its traffic backstop, and between them they put the warning on a
 * single player skirmish started inside that window. Ending that ends it for
 * nobody.
 *
 * It is also the free local check that decides whether to ask the backend
 * anything at all. An ordinary game never polls.
 */
export default function EndGameButton() {
  const { t } = useLingui();
  const { running, starting, relayed, cancel } = usePlay();
  const relaying = useRelayCarrying(running && relayed);
  const [confirmEnd, setConfirmEnd] = useState(false);
  // The question is about one game, so it ends with it.
  useEffect(() => {
    if (!relaying) setConfirmEnd(false);
  }, [relaying]);
  if (!running && !starting) return null;
  const label = starting ? t`Cancel launch` : t`End game`;
  const button = (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      onClick={relaying ? undefined : cancel}
      title={label}
      aria-label={label}
      className={X_BUTTON}
    >
      <X size={12} />
    </Button>
  );
  if (!relaying) return button;
  return (
    <Popover open={confirmEnd} onOpenChange={setConfirmEnd}>
      <PopoverTrigger asChild>{button}</PopoverTrigger>
      <PopoverContent align="end" className="w-64 space-y-3">
        <p className="text-sm">
          <Trans>
            This game runs through your machine's relay. Ending it here ends it
            for everybody playing in it, not just for you.
          </Trans>
        </p>
        <div className="flex justify-end gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setConfirmEnd(false)}
          >
            <Trans>Keep playing</Trans>
          </Button>
          <Button
            variant="destructive"
            size="sm"
            onClick={() => {
              setConfirmEnd(false);
              cancel();
            }}
          >
            <Trans>End it for everybody</Trans>
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

/**
 * Whether a relay on this machine is up and this game's traffic goes through it,
 * asked once a second while `watch` is true and never otherwise.
 *
 * A failed call leaves the last answer. The command cannot fail on the Rust
 * side, so a rejection here is the IPC itself, and treating that as "no relay"
 * would take the warning off the X for a second on the strength of a dropped
 * message.
 */
function useRelayCarrying(watch: boolean): boolean {
  const [relaying, setRelaying] = useState(false);
  useEffect(() => {
    if (!watch) {
      setRelaying(false);
      return;
    }
    let live = true;
    const ask = () => {
      mpRelayTraffic({})
        .then((answer) => {
          if (live) setRelaying(answer.relaying);
        })
        .catch(() => {});
    };
    ask();
    const timer = setInterval(ask, ASK_EVERY_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [watch]);
  return relaying;
}
