import { t } from "@lingui/core/macro";
import { useCallback, useRef, useState } from "react";
import { loadReplays } from "@/content/replayList";
import { useReplayUserState } from "@/content/replayUserState";
import { describeError } from "@/i18n/uiError";
import { lobbyServerOfKey } from "@/lobby-servers/hostForms";
import { notify } from "@/notify/notify";
import type { BattleConfig } from "@/play/bindings";
import type { PlayTarget } from "@/play/config";
import { usePlay } from "@/play/PlayProvider";
import { tagAndIngestFreshReplay } from "@/play/tagReplayProvenance";
import {
  type HostProbeOutcome,
  mpBuildBattleConfig,
  mpBuildHostConfig,
  mpFollowHostedGame,
  mpProbeHost,
  mpWatchEngine,
} from "../bindings";
import { battleRoomHref } from "./battleRoomKey";
import { checkHostAddress } from "./hostAddress";

/**
 * Tell the relay sidecar which process this game is, if there is a sidecar to
 * tell (issue #2065).
 *
 * The sidecar is only there for a battle this coilbox opened through the relay,
 * so that is the only launch that says anything. Every other game returns
 * nothing here and makes no call at all, which is deliberate: the sidecar stops
 * relaying when the process it was told about exits, and an engine that is
 * nothing to do with a relay is not a process anything should be deciding on.
 *
 * Best-effort. A sidecar that cannot be reached has already stopped, and one
 * that is never told falls back to its own traffic backstop, so a failure here
 * costs four minutes of an allocation and never a game.
 */
function tellTheRelayAboutTheEngine(
  relayed: boolean,
  serverKey: string,
): ((runId: string) => void) | undefined {
  if (!relayed) return undefined;
  return (runId) => {
    void mpWatchEngine({ serverKey, runId }).catch(() => {});
  };
}

/**
 * Have a game hosted on a lobby server hear about players who join its battle
 * again, so they can get back in. Without it the game runs all the same.
 */
function letPlayersBackIn(serverKey: string, runId: string) {
  void mpFollowHostedGame({ serverKey, runId }).catch((e) =>
    console.warn("battle: players who rejoin may not get back in", e),
  );
}

/**
 * Vet the address we are about to point the engine at, while the player can
 * still see a message. Once the engine is up it says nothing but "Connecting
 * to", forever, whatever is wrong.
 *
 * Returns a reason to refuse the launch, or null to go ahead. Only facts block:
 * an address that cannot work, or one that does not resolve. Everything else
 * notifies and launches anyway, because a host that looks unreachable from here
 * may simply not have started their game yet.
 */
async function vetHostAddress(
  ip: string | undefined,
  port: number | undefined,
  natType: string,
): Promise<string | null> {
  const verdict = checkHostAddress(ip, port);
  if (verdict.kind === "blocked") return verdict.reason;
  if (verdict.kind === "warning") {
    await notify({
      title: t`Check the host's address`,
      body: verdict.reason,
      level: "error",
    });
  }
  // Anything other than "0" means the host expects the lobbies either side to
  // open a path through their routers first. We do not do that, so we connect
  // straight to the advertised address and it works only if the host's port is
  // reachable on its own.
  if (natType !== "" && natType !== "0") {
    await notify({
      title: t`This battle expects NAT traversal`,
      body: t`The host says players need help getting through their router, which coilbox does not do yet. Joining still works if their port is open.`,
      level: "error",
    });
  }
  // Blank values are already blocked above, so this only narrows the types.
  if (!ip || !port) return null;

  let outcome: HostProbeOutcome;
  try {
    ({ outcome } = await mpProbeHost({ host: ip, port }));
  } catch {
    return null; // A probe we could not run tells us nothing.
  }
  if (outcome === "unresolved") {
    return t`The host's address (${ip}) does not resolve, so the engine cannot connect to it.`;
  }
  if (outcome === "refused") {
    await notify({
      title: t`The host is not listening`,
      body: t`Nothing is bound to ${ip}:${port}. The host may not have started the game yet, or their port may not be forwarded.`,
      level: "error",
    });
  }
  return null;
}

/**
 * Launch the current battle: ask the backend to map it to a `play` `BattleConfig`
 * then launch the engine via the shared `PlayProvider`, the same launch path the
 * singleplayer skirmish uses. When `host` is set we build a host-mode config
 * (`isHost:true`, bound to our HOSTPORT), otherwise a client config pointing at
 * the host, vetted first by [`vetHostAddress`]. `running` is app-wide (one game
 * at a time) and means nothing while `looking`, `error` is local, and the
 * launch resolves when the engine exits.
 *
 * `blocked` is a reason the local install cannot play this battle at all, from
 * [`launchBlock`]. Every way a match can start funnels through here (the host's
 * Start, a joiner auto-launching when the host goes in-game, a Tachyon server's
 * start signal, the manual Rejoin), so refusing here is what makes sure nobody
 * points the engine at a game or map they do not have and watches it fail with
 * nothing said (issue #1572).
 *
 * `replace` is for a new match the server sent us to. Zero-K can end a match
 * and start the next while our engine is still loading the first, so the
 * battle engine we already have up is stopped and the new one launched in its
 * place, as Chobby does. Any other kind of run still refuses the launch.
 *
 * `directRoom` is a room this client hosted or joined rather than a lobby
 * server. Any other match's replay is tagged with the lobby server it was
 * played on, which goes to the hub with it (issue #5576).
 *
 * `battleId` is the battle the player is in, which the topbar needs to tell this
 * run from one launched in another room (issue #6210). Null for a matchmaking
 * match, which has no battle.
 */
export function useBattleLaunch(
  serverKey: string | null,
  target: PlayTarget | null,
  host = false,
  blocked: string | null = null,
  directRoom = false,
  battleId: number | null = null,
) {
  const { running, looking, kind, launch, cancel } = usePlay();
  const { setProvenance } = useReplayUserState();
  const [error, setError] = useState<string | null>(null);
  // Read at the moment of launching rather than from the render that built
  // the callback, which may be one behind.
  const kindRef = useRef(kind);
  kindRef.current = kind;
  // Counts launches, so one that a newer launch replaced neither starts an
  // engine nor reports how the engine it lost ended.
  const latestRef = useRef(0);

  const doLaunch = useCallback(
    async (opts?: {
      /** Called once the engine process exists. */
      onEngineStarted?: () => void;
      /** Stop the battle engine already up and launch this one instead. */
      replace?: boolean;
      /** The screen to go back to, when it is not the battle's room. */
      screen?: string;
    }) => {
      if (!serverKey || !target) return;
      const battle =
        battleId === null
          ? undefined
          : { serverKey, id: battleId, hosted: host };
      const mine = ++latestRef.current;
      const current = () => latestRef.current === mine;
      if (blocked) {
        setError(blocked);
        return;
      }
      setError(null);
      // Snapshot the replays before the engine runs, so any new file afterwards
      // can be tagged as multiplayer. Best-effort: a failure here just disables
      // tagging for this launch, never the launch itself.
      let beforePaths: Set<string> | null = null;
      try {
        const replays = await loadReplays(target.dataDir, true);
        beforePaths = new Set(replays.map((r) => r.path));
      } catch {
        beforePaths = null;
      }
      try {
        // A host connects to nobody, so only joiners get vetted. That holds on
        // the relay route too: the host binds loopback and the relay agent dials
        // in, so there is still no remote address for this machine to reach.
        let config: BattleConfig;
        // Whether this machine's relay is carrying the game about to start
        // (issues #2097 and #2099). Two things read it: the topbar's X, which
        // warns that it ends the game for everybody, and the sidecar, which is
        // told which process to stop relaying behind.
        //
        // It comes back with the config rather than being worked out here,
        // because the config is built from the relay handle held against this
        // connection and this is that same handle said out loud. Nothing out here
        // can pair the config for one battle with the verdict for another. The
        // route the hosting form settled on is deliberately not read: it is a
        // record of what the form chose, not of what the connection is doing,
        // and `serverKey` here is the battle room's own connection (issue #2844).
        //
        // A joiner is never relaying. Only the host runs a sidecar, and only for
        // the battle they opened.
        let relayed = false;
        if (host) {
          const built = await mpBuildHostConfig({
            serverKey,
            direct: directRoom,
          });
          config = built.config;
          relayed = built.relayed;
        } else {
          const built = await mpBuildBattleConfig({ serverKey });
          const refusal = await vetHostAddress(
            built.config.hostIp,
            built.config.hostPort,
            built.natType,
          );
          if (refusal) {
            setError(refusal);
            return;
          }
          config = built.config;
        }
        if (!current()) return;
        if (opts?.replace && kindRef.current === "battle") await cancel();
        if (!current()) return;
        const tellTheRelay = tellTheRelayAboutTheEngine(relayed, serverKey);
        const res = await launch("battle", {
          about: {
            screen: opts?.screen ?? battleRoomHref(serverKey),
            battle,
          },
          config,
          executable: target.executable,
          dataDir: target.dataDir,
          relayed,
          onEngineStarted: (runId) => {
            opts?.onEngineStarted?.();
            tellTheRelay?.(runId);
            if (host && !directRoom) letPlayersBackIn(serverKey, runId);
          },
        });
        if (!current()) return;
        if (res.exitCode && res.exitCode !== 0) {
          const code = res.exitCode;
          setError(t`Engine exited with code ${code}.`);
        }
        if (beforePaths && res.exitCode !== null) {
          const lobbyServer = directRoom ? null : lobbyServerOfKey(serverKey);
          tagAndIngestFreshReplay(
            target,
            beforePaths,
            lobbyServer
              ? { mode: "multiplayer", lobbyServer }
              : { mode: "multiplayer" },
            setProvenance,
          );
        }
      } catch (e) {
        if (current()) setError(describeError(e));
      }
    },
    [
      serverKey,
      target,
      host,
      blocked,
      directRoom,
      battleId,
      launch,
      cancel,
      setProvenance,
    ],
  );

  return { running, looking, error, launch: doLaunch };
}
