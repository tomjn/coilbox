import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { useRelayHostingKey } from "@/direct/hostingRoute";
import { describeError } from "@/i18n/uiError";
import { useCompactTopbar } from "@/lib/useTopbarWidth";
import { cn } from "@/lib/utils";
import { notify } from "@/notify/notify";
import { usePlay } from "@/play/PlayProvider";
import {
  ASK_EVERY_MS,
  relayCarryingDetail,
  relayCarryingLabel,
} from "@/play/relayCarrying";
import { battleRoomHref } from "./battle/battleRoomKey";
import { leaveBattle } from "./battle/leaveBattle";
import { LeftoverRelayAgent } from "./battles/LeftoverRelayAgent";
import {
  mpLeftoverRelayAgent,
  mpRelayLeftRunning,
  mpRelayTraffic,
} from "./bindings";
import { relayPingLabel, useRelayPing } from "./relayPing";

/**
 * topbar.right slot: one pill for the relay on this machine, on every page,
 * whichever battle it is carrying.
 *
 * There are two relays it can be about, and they need opposite things. One is
 * carrying a battle this coilbox is hosting, and the host can go back to it or
 * close it. The other was left running by an earlier coilbox for a game that
 * may still be being played, which coilbox cannot end and can only ask to stop
 * (issue #2062). The first used to be a word in the battle room's header, gone
 * the moment the host looked anywhere else, and the second a pill with nothing
 * to press (issue #2074).
 *
 * A relayed game can outlast the hosted battle, when the host leaves the room or
 * the page reloads. Its figure then shows as plain text (issue #6210).
 */
export default function RelayIndicator() {
  const { running, relayed } = usePlay();
  // The connection whose battle goes through the relay, which need not be the
  // one in focus once several servers are open (issue #2844).
  const hostingKey = useRelayHostingKey();
  const playingThroughIt = running && relayed;
  const ours = useOurRelay(hostingKey !== null || playingThroughIt);
  const leftover = useRelayLeftRunning(ours !== null);
  const [compact, measure] = useCompactTopbar();
  if (ours && hostingKey) {
    return (
      <OurRelay
        serverKey={hostingKey}
        detail={playingThroughIt ? relayCarryingDetail() : undefined}
        {...ours}
      />
    );
  }
  // With no hosted battle the relay looks left behind. Under a relayed game it
  // is carrying that game, so there is nothing to go to or close.
  if (ours && playingThroughIt) {
    return (
      <span
        ref={measure}
        title={
          compact
            ? `${relayCarryingLabel(ours.bytesPerSecond)}\n${relayCarryingDetail()}`
            : relayCarryingDetail()
        }
        className="flex items-center px-3 py-1 text-xs font-medium text-muted-foreground"
      >
        {compact && (
          <span aria-hidden className="size-2 rounded-full bg-emerald-500" />
        )}
        <span className={compact ? "sr-only" : undefined}>
          {relayCarryingLabel(ours.bytesPerSecond)}
        </span>
      </span>
    );
  }
  if (leftover && !playingThroughIt) {
    return <LeftRelay bytesPerSecond={leftover.bytesPerSecond} />;
  }
  return null;
}

/** What a relay says it is carrying, or null when it has not said. */
type Carrying = { bytesPerSecond: number | null };

/**
 * Our own relay's figure and who it is carrying, null when it has not said,
 * and whether it is reached over TLS.
 */
type OurCarrying = Carrying & {
  letThrough: number | null;
  heardFrom: number | null;
  overTls: boolean;
};

const QUIET_PILL =
  "flex items-center gap-1.5 rounded-full border border-border px-3 py-1 text-xs font-medium text-muted-foreground hover:text-foreground";

const WARM_PILL =
  "flex animate-pulse items-center gap-1.5 rounded-full bg-orange-500/15 px-3 py-1 text-xs font-medium text-orange-600 hover:bg-orange-500/25 motion-reduce:animate-none dark:text-orange-400";

/**
 * The relay carrying this coilbox's battle or game, asked once a second while
 * `ours` is true, and not at all otherwise.
 *
 * `ours` is a hosted battle on the relay route, which the hosting form records
 * only once a battle is open and leaving it clears, or a relayed game that is
 * running. So an ordinary session never asks, and a relayed one asks for as long
 * as the backend says the relay is there and stops the moment it is not.
 */
function useOurRelay(ours: boolean): OurCarrying | null {
  const [relay, setRelay] = useState<OurCarrying | null>(null);
  useEffect(() => {
    if (!ours) {
      setRelay(null);
      return;
    }
    let live = true;
    let asking: ReturnType<typeof setTimeout> | undefined;
    const ask = async () => {
      let answer: Awaited<ReturnType<typeof mpRelayTraffic>> | null = null;
      try {
        answer = await mpRelayTraffic({});
      } catch {
        // Not knowing is not a relay, and a pill on the strength of an error
        // would claim one.
      }
      if (!live) return;
      if (!answer?.relaying) {
        setRelay(null);
        return;
      }
      setRelay({
        bytesPerSecond: answer.bytesPerSecond,
        letThrough: answer.letThrough ?? null,
        heardFrom: answer.heardFrom ?? null,
        overTls: answer.overTls === true,
      });
      asking = setTimeout(ask, ASK_EVERY_MS);
    };
    void ask();
    return () => {
      live = false;
      clearTimeout(asking);
    };
  }, [ours]);
  return relay;
}

/**
 * A relay running on this machine that this coilbox is not hosting through,
 * kept up to date until it stops.
 *
 * Asked when the pill mounts and again whenever our own relay comes or goes,
 * because a battle that ended with a game still running through it leaves
 * exactly that relay behind. Every second only for as long as the answer is
 * yes. One machine runs one sidecar, so while our own is up there is no other
 * to ask about.
 */
function useRelayLeftRunning(ours: boolean): Carrying | null {
  const [relay, setRelay] = useState<Carrying | null>(null);
  useEffect(() => {
    if (ours) {
      setRelay(null);
      return;
    }
    let live = true;
    let asking: ReturnType<typeof setTimeout> | undefined;
    const ask = async () => {
      let answer: Awaited<ReturnType<typeof mpRelayLeftRunning>> | null = null;
      try {
        answer = await mpRelayLeftRunning({});
      } catch {
        // A command that failed is coilbox not knowing, which is the same
        // answer as no relay and gets the same treatment.
      }
      if (!live) return;
      if (!answer?.relaying) {
        setRelay(null);
        return;
      }
      setRelay({ bytesPerSecond: answer.bytesPerSecond });
      asking = setTimeout(ask, ASK_EVERY_MS);
    };
    void ask();
    return () => {
      live = false;
      clearTimeout(asking);
    };
  }, [ours]);
  return relay;
}

/**
 * The pill for the battle this coilbox is hosting through the relay, with the
 * way back to it and the way to close it.
 *
 * Closing asks first, in the words the battle room's own Close uses, because it
 * removes everybody in the battle.
 */
function OurRelay({
  serverKey,
  bytesPerSecond,
  letThrough,
  heardFrom,
  overTls,
  detail,
}: OurCarrying & { serverKey: string; detail?: string }) {
  const { t } = useLingui();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  // This component only renders while hosting through the relay, so the
  // measurement runs for as long as it is on screen (issue #2798).
  const ping = useRelayPing(serverKey, true);

  function choose(next: boolean) {
    setOpen(next);
    if (!next) setConfirming(false);
  }

  async function close() {
    choose(false);
    try {
      await leaveBattle(serverKey);
      navigate("/battles");
    } catch (e) {
      const reason = describeError(e);
      void notify({
        title: t`The battle is still open`,
        body: t`Coilbox could not close it: ${reason}.`,
        level: "error",
      });
    }
  }

  const label = relayCarryingLabel(bytesPerSecond);
  const [compact, measure] = useCompactTopbar();
  const tip = [compact ? label : undefined, detail].filter(Boolean).join("\n");

  return (
    <Popover open={open} onOpenChange={choose}>
      <PopoverTrigger asChild>
        <button
          ref={measure}
          type="button"
          title={tip || undefined}
          className={cn(QUIET_PILL, compact && "h-6")}
        >
          <span aria-hidden className="size-2 rounded-full bg-emerald-500" />
          <span className={compact ? "sr-only" : undefined}>{label}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 space-y-3">
        {confirming ? (
          <>
            <p className="text-sm">
              <Trans>
                Close this battle? Everyone will be removed and it will
                disappear from the battle list.
              </Trans>
            </p>
            <div className="flex justify-end gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setConfirming(false)}
              >
                <Trans>Cancel</Trans>
              </Button>
              <Button variant="destructive" size="sm" onClick={close}>
                <Trans>Close battle</Trans>
              </Button>
            </div>
          </>
        ) : (
          <>
            <p className="text-sm">
              <Trans>
                Your battle goes through the server's relay, so players reach it
                through the lobby server rather than connecting to you directly.
              </Trans>
            </p>
            {overTls && (
              <p className="text-sm">
                <Trans>
                  Your network gave no answer over the relay's usual route, so
                  coilbox reaches the relay over TLS instead. This can add delay
                  to the game.
                </Trans>
              </p>
            )}
            <p className="text-xs text-muted-foreground">
              {relayPingLabel(ping)}
            </p>
            {letThrough !== null && heardFrom !== null && (
              <RelayPeers letThrough={letThrough} heardFrom={heardFrom} />
            )}
            <div className="flex justify-end gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  choose(false);
                  navigate(battleRoomHref(serverKey));
                }}
              >
                <Trans>Go to battle</Trans>
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setConfirming(true)}
              >
                <Trans>Close</Trans>
              </Button>
            </div>
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}

/**
 * Who the relay is carrying: how many addresses the lobby named and coilbox let
 * through, and how many players the relay has heard from.
 *
 * The second stays at zero until the game starts, because only the game itself
 * sends through the relay. The window is `QUIET_ENOUGH_TO_RECLAIM` in
 * `coilbox-relay-agent`, which is the engine's own reconnect timeout.
 */
function RelayPeers({
  letThrough,
  heardFrom,
}: {
  letThrough: number;
  heardFrom: number;
}) {
  return (
    <div className="space-y-1">
      <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-sm">
        <dt className="text-muted-foreground">
          <Trans>Addresses let through</Trans>
        </dt>
        <dd className="tabular-nums">{letThrough}</dd>
        <dt className="text-muted-foreground">
          <Trans>Heard from in the last 15 seconds</Trans>
        </dt>
        <dd className="tabular-nums">{heardFrom}</dd>
      </dl>
      <p className="text-xs text-muted-foreground">
        <Trans>
          Nobody is heard from until the game starts, because only the game
          itself sends through the relay.
        </Trans>
      </p>
    </div>
  );
}

/** Which process the leftover relay is, as far as coilbox could read it. */
type Agent = { pid: number | null; ours: boolean } | "unreadable" | null;

/**
 * The pill for a relay an earlier coilbox left running, with the one thing
 * coilbox can safely do about it, which is ask. The agent stops only if no
 * player was ever heard through it, so asking cannot end somebody's match.
 */
function LeftRelay({ bytesPerSecond }: Carrying) {
  const [agent, setAgent] = useState<Agent>(null);
  const [compact, measure] = useCompactTopbar();
  const label = relayCarryingLabel(bytesPerSecond);
  useEffect(() => {
    let live = true;
    mpLeftoverRelayAgent({})
      .then((found) => {
        if (live) setAgent(found);
      })
      .catch(() => {
        if (live) setAgent("unreadable");
      });
    return () => {
      live = false;
    };
  }, []);

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          ref={measure}
          type="button"
          title={compact ? label : undefined}
          className={cn(WARM_PILL, compact && "h-6")}
        >
          <span aria-hidden className="size-2 rounded-full bg-orange-500" />
          <span className={compact ? "sr-only" : undefined}>{label}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80">
        {agent === null ? (
          <p className="text-sm text-muted-foreground">
            <Trans>Looking for it…</Trans>
          </p>
        ) : agent === "unreadable" ? (
          <p className="text-sm">
            <Trans>Coilbox could not read which process the relay is.</Trans>
          </p>
        ) : agent.pid === null ? (
          <p className="text-sm">
            <Trans>It has stopped.</Trans>
          </p>
        ) : (
          <LeftoverRelayAgent pid={agent.pid} ours={agent.ours} />
        )}
      </PopoverContent>
    </Popover>
  );
}
