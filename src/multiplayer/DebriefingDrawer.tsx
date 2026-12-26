import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Trophy, X } from "lucide-react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
// The one place a side's one-based name is written down, shared with replay
// detail so a Zero-K team 1 and a replay team 1 cannot drift apart.
import { teamLabel } from "@/content/replaySideLabel";
import type { Debriefing, DebriefingPlayer } from "./bindings";
import { conversationHref } from "./chat/conversation";
import {
  categoryLabel,
  formatRatingChange,
  headline,
  rankMove,
  rankName,
  teams,
} from "./debriefing";
import { isWebAddress } from "./linkEnd";

/**
 * What the Zero-K server said about the game that has just finished (issue
 * #2003): the rating everybody gained or lost, who won, and the awards the game
 * handed out.
 *
 * # Why it is a drawer over the whole app rather than a panel in the room
 *
 * There is no room to put it in on the games that need it most. A matchmaker
 * battle is deleted the moment its game ends, so by the time the debriefing
 * arrives the room the game was played in has gone and the player is back in the
 * lobby. A custom battle survives, but the player may well have walked away from
 * the room already. A drawer mounted with the connection catches both, and
 * matches how coilbox already handles the other things a server pushes at a
 * moment of its own choosing: a found match and a server message box are both
 * mounted beside the provider for the same reason.
 *
 * Zero-K also puts everybody who played into a `debriefing_…` chat channel, and
 * that channel is already in the chat sidebar by the time this opens, joined the
 * ordinary way. So the drawer names it and links to it (issue #2406) rather than
 * hosting a second copy of a conversation that has a home.
 */
export function DebriefingDrawer({
  open,
  report,
  myUsername,
  serverKey,
  serverName,
  onClose,
}: {
  open: boolean;
  report: Debriefing | null;
  myUsername: string | null;
  /** The connection this debriefing arrived on (issue #2843), so "Open chat"
   * lands on that server even when another is focused. Omitted falls back to
   * the active connection, same as any other old-style chat link. */
  serverKey?: string | null;
  /** The same connection's display name, shown under the heading once there
   * is more than one to tell apart (issue #2847), so a debriefing queued
   * behind another does not read as the same result still open. Null hides
   * it, which is every single-connection install. */
  serverName?: string | null;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const me = report?.players.find((player) => player.name === myUsername);
  const navigate = useNavigate();
  const url = report?.url;
  function openChatChannel(channel: string) {
    onClose();
    navigate(
      conversationHref(
        { kind: "channel", name: channel },
        serverKey ?? undefined,
      ),
    );
  }

  return createPortal(
    <>
      {open && report ? (
        <button
          type="button"
          aria-label={t`Close the match result`}
          className="fixed inset-0 z-40 bg-black/20"
          onClick={onClose}
        />
      ) : null}
      <aside
        aria-label={t`Match result`}
        className={`fixed inset-y-0 right-0 z-50 flex w-[28rem] max-w-full flex-col border-l border-border bg-background shadow-lg transition-transform motion-reduce:transition-none ${
          open && report ? "translate-x-0" : "translate-x-full"
        }`}
        inert={!(open && report)}
      >
        <header className="flex items-center justify-between border-b border-border px-4 py-3">
          <div>
            <h2 className="text-sm font-semibold">
              <Trans>Match result</Trans>
            </h2>
            {serverName ? (
              <p className="text-xs text-muted-foreground">{serverName}</p>
            ) : null}
          </div>
          <Button className="h-7 px-2" onClick={onClose} aria-label={t`Close`}>
            <X className="size-4" />
          </Button>
        </header>
        {report ? (
          <div className="flex-1 space-y-4 overflow-auto p-4">
            <p className="text-base font-semibold">{headline(report, me)}</p>
            {report.message ? (
              <Alert>
                <AlertDescription>{report.message}</AlertDescription>
              </Alert>
            ) : null}
            {me ? <YourStanding player={me} report={report} /> : null}
            {report.players.length > 0 ? (
              <Scoreboard report={report} myUsername={myUsername} />
            ) : null}
            {report.chatChannel ? (
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs text-muted-foreground">
                  <Trans>
                    Talk it over in {report.chatChannel}, which is in your chat
                    list.
                  </Trans>
                </p>
                <Button
                  variant="secondary"
                  className="h-7 shrink-0 px-2 text-xs"
                  onClick={() => {
                    const channel = report.chatChannel;
                    if (channel) openChatChannel(channel);
                  }}
                >
                  <Trans>Open chat</Trans>
                </Button>
              </div>
            ) : null}
          </div>
        ) : null}
        {url && isWebAddress(url) ? (
          <footer className="flex flex-col items-start gap-2 border-t border-border p-3">
            <p className="break-all text-xs text-muted-foreground">
              <bdi dir="ltr">{url}</bdi>
            </p>
            <Button onClick={() => openUrl(url).catch(() => {})}>
              <Trans>Open the battle page</Trans>
            </Button>
          </footer>
        ) : null}
      </aside>
    </>,
    document.body,
  );
}

/**
 * Where the reader stands now: the rating the game left them on, their rank, and
 * the experience they earned.
 *
 * Experience is here even on a game that counted toward no rating, because it
 * goes up for playing rather than for winning and is the only thing that moved.
 */
function YourStanding({
  player,
  report,
}: {
  player: DebriefingPlayer;
  report: Debriefing;
}) {
  const { t } = useLingui();
  const moved = rankMove(player);
  const rank = rankName(player.rank);
  const category = categoryLabel(report.ratingCategory);
  const nextRankRating = player.nextRankRating;
  const xp = player.xp;
  return (
    <dl className="space-y-1 text-sm">
      {player.rating != null ? (
        <Row label={t`${category} rating`}>
          {player.rating}
          {player.nextRankRating != null ? (
            <span className="text-muted-foreground">
              {" "}
              <Trans>(next rank at {nextRankRating})</Trans>
            </span>
          ) : null}
        </Row>
      ) : null}
      {rank ? <Row label={t`Rank`}>{rank}</Row> : null}
      {moved ? (
        <Row label={t`Rank change`}>
          <Badge variant={player.rankedUp ? "default" : "destructive"}>
            {moved}
          </Badge>
        </Row>
      ) : null}
      {player.xpChange !== 0 ? (
        <Row label={t`Experience`}>
          {player.xpChange > 0 ? `+${player.xpChange}` : player.xpChange}
          <span className="text-muted-foreground">
            {" "}
            <Trans>(now {xp})</Trans>
          </span>
        </Row>
      ) : null}
      {player.awards.length > 0 ? (
        <Row label={t`Awards`}>
          <ul className="inline-flex flex-wrap gap-1">
            {player.awards.map((award) => (
              <li key={award.key}>
                <Badge variant="secondary">
                  <Trophy className="size-3" aria-hidden="true" />
                  {award.description || award.key}
                </Badge>
              </li>
            ))}
          </ul>
        </Row>
      ) : null}
    </dl>
  );
}

/** One labelled line of the standing list. */
function Row({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex gap-2">
      <dt className="w-36 shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  );
}

/**
 * Everybody who played, by side, with what the game did to each rating.
 *
 * Spectators are absent because the server leaves them out, so this is the
 * people who were in it rather than the people who were watching.
 */
function Scoreboard({
  report,
  myUsername,
}: {
  report: Debriefing;
  myUsername: string | null;
}) {
  return (
    <div className="space-y-3">
      {teams(report.players).map((team) => (
        <section key={team.ally}>
          <h3 className="mb-1 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            {teamLabel(team.ally)}
            {team.won ? (
              <Badge variant="secondary">
                <Trans>Won</Trans>
              </Badge>
            ) : null}
          </h3>
          <ul className="divide-y divide-border rounded-md border border-border">
            {team.players.map((player) => {
              const change = formatRatingChange(player.ratingChange);
              return (
                <li
                  key={player.name}
                  className="flex items-center justify-between gap-2 px-2 py-1 text-sm"
                >
                  <span
                    className={
                      player.name === myUsername ? "font-semibold" : undefined
                    }
                  >
                    {player.name}
                  </span>
                  {change ? (
                    <span
                      className={`font-mono text-xs tabular-nums ${
                        (player.ratingChange ?? 0) < 0
                          ? "text-destructive"
                          : "text-muted-foreground"
                      }`}
                    >
                      {change}
                    </span>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
