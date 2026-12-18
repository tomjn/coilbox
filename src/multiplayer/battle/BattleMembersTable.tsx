import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { ChevronUp, Percent, StickyNote } from "lucide-react";
import { useEffect, useState } from "react";
import { OptionSelect } from "@/components/OptionSelect";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type { Side } from "@/content/bindings";
import { FactionLogo } from "@/factions/FactionLogo";
import type { FactionLogoSrc } from "@/factions/fallback";
import { cn } from "@/lib/utils";
import { aiByline, showsFactionColumn } from "@/play/config";
import {
  aiPips,
  type GameAiConfig,
  minigamePips,
  orderedAis,
} from "@/play/gameAi";
import { DifficultyPips } from "@/play/pages/components/DifficultyPips";
import { usePlayerActions } from "../chat/usePlayerActions";
import { NoteButton } from "../NoteButton";
import type { NameMark } from "../nameMark";
import { useConnection } from "../store";
import { CountryFlag, RankBadge } from "../UserBadges";
import { allyLetter, isAiUnavailable, type MemberRow as Row } from "./config";
import { MemberActionsMenu, type MemberControls, MemberRow } from "./MemberRow";

// A stable empty set for a room with no connection behind it.
const NO_NAMES: ReadonlySet<string> = new Set();

const range = (n: number) => Array.from({ length: n }, (_, i) => i);

/**
 * The battle's player + bot list. Purpose-built for multiplayer (rather than
 * adapting play's `ParticipantsTable`): it adds Ready/Sync indicator columns and
 * a host/self/bot distinction, and only the logged-in user's row is editable —
 * `MemberRow` handles the read-only-vs-editable branching per cell.
 */
export function BattleMembersTable({
  serverKey,
  rows,
  sides,
  factionLogos,
  maxSlots,
  startPosType,
  selfHost,
  serverAssignsSeat,
  canKick,
  canBoss,
  canAddBot,
  botsRefused,
  canSetBotAlly,
  hostControls,
  addableAis,
  addableAisReady,
  aiConfig,
  noteFor,
  onSetNote,
  statsSummaryFor,
  onSetBonus,
  onAddBot,
  onSide,
  onTeam,
  onAlly,
  onColor,
  markFor,
}: {
  rows: Row[];
  sides: Side[];
  /** Resolved faction emblems, keyed by lowercased side name (may be empty). */
  factionLogos?: Record<string, FactionLogoSrc>;
  /** Upper bound for the team/ally pickers (typically the battle's maxPlayers). */
  maxSlots: number;
  /** The battle's start-position mode; with 0 (fixed map positions) the team
   * picker notes that team N spawns at the map's start position N. */
  startPosType?: number;
  /** When true, the viewer hosts this battle and may force/kick other members. */
  selfHost: boolean;
  /**
   * The server assigns colour, faction and team, so those cells are read-only
   * for everyone. True on a Tachyon connection, see `useBattleRoom`.
   */
  serverAssignsSeat: boolean;
  /** The viewer may kick another member, which on Tachyon calls a vote. */
  canKick: boolean;
  /** The viewer may appoint and stand down bosses in this lobby. */
  canBoss: boolean;
  /** When true, the viewer may add a bot (any seated member — see `useBattleRoom`). */
  canAddBot: boolean;
  /** Why this room takes no AIs, shown as a tooltip on the disabled Add AI control so
   * it reads as a rule rather than as a missing feature. */
  botsRefused?: string | null;
  /** Whether a bot's ally team may be set, which Tachyon alone does not carry. */
  canSetBotAlly: boolean;
  hostControls: {
    forceTeam: (user: string, team: number) => void;
    forceAlly: (user: string, ally: number) => void;
    forceColor: (user: string, hex: string) => void;
    forceSpectator: (user: string) => void;
    kick: (user: string) => void;
    ring: (user?: string) => void;
    appointBoss: (user: string) => void;
    unboss: (user: string) => void;
    removeBot: (name: string) => void;
    updateBot: (
      name: string,
      patch: { teamId?: number; ally?: number; side?: number },
    ) => void;
    changeBotAi: (name: string, aiShortName: string) => void;
    renameBot: (name: string, newName: string) => void;
    refuseBotName: (name: string, newName: string) => string | null;
  };
  /** AIs addable as bots — native engine AIs and the game's own Lua AIs. */
  addableAis: {
    shortName: string;
    kind: "native" | "lua";
    name?: string;
    version?: string;
    description?: string;
  }[];
  /** Whether `addableAis` has finished loading (#531). Gates the invalid-AI
   * flag below so a bot's AI never reads as unavailable before the list is
   * actually known. */
  addableAisReady: boolean;
  /** The game's AI catalogue, for the difficulty pips and AI ordering. */
  aiConfig?: GameAiConfig;
  /** Current private note for a human row ("" for none). Bots have no account
   * so aren't offered notes (see `MemberRow`'s `onSetNote` gating below). */
  noteFor?: (row: Row) => string;
  onSetNote?: (row: Row, text: string) => void;
  /** "N games with this player…" summary from the local replay-stats database
   * (#375), shown in the note popover alongside the manual note. */
  statsSummaryFor?: (row: Row) => string | null;
  /**
   * Set a human row's SPADS resource bonus/handicap (issue #346). Left
   * undefined in a self-hosted room, where there is no founder-direct
   * equivalent of SPADS's `!force <name> bonus <n>` (see `useBattleRoom`).
   */
  onSetBonus?: (name: string, value: number) => void;
  onAddBot: (aiShortName: string, side?: number) => void;
  onSide: (side: number) => void;
  onTeam: (teamId: number) => void;
  onAlly: (ally: number) => void;
  onColor: (hex: string) => void;
  /** The connection this battle is on, whose players' launches flash their
   *  rows (issue #2844). */
  serverKey: string | null;
  /** Who a name is to the player (themselves, a friend, in their party), from
   * `useNameMark` on this battle's connection (issue #336). */
  markFor?: (name: string) => NameMark | null;
}) {
  const { t } = useLingui();
  const justWentIngame = useConnection(serverKey)?.justWentIngame ?? NO_NAMES;
  // The AI the host will add next; defaults to the first available.
  const [chosenAi, setChosenAi] = useState("");
  const [chosenSide, setChosenSide] = useState("0");
  useEffect(() => {
    if (addableAis.length > 0)
      setChosenAi((c) =>
        addableAis.some((a) => a.shortName === c) ? c : addableAis[0].shortName,
      );
  }, [addableAis]);

  // Bots we added ourselves are ours to remove (REMOVEBOT accepts the owner as
  // well as the founder), which matters in an autohost battle where nobody here is
  // the founder. `self` marks our own row, so the roster already names us.
  const me = rows.find((r) => r.self)?.name;
  const ownsABot = rows.some((r) => r.kind === "bot" && r.owner === me);
  // The bots "Clear AIs" removes: every one when we host, else our own.
  const removableBots = rows.filter(
    (r) => r.kind === "bot" && (selfHost || r.owner === me),
  );
  // Another human's row has a menu whoever is looking, for the friend, follow
  // and ignore entries every player list offers.
  const playerActions = usePlayerActions(serverKey);
  const personalFor = (row: Row) =>
    row.kind === "human" && !row.self ? playerActions(row.name) : null;
  const showActions =
    selfHost ||
    ownsABot ||
    canKick ||
    canBoss ||
    rows.some((r) => r.kind === "human" && !r.self);

  // The host controls other members: humans get force/kick, bots get
  // team/ally edits (UPDATEBOT) plus removal, MemberRow keeps a bot's colour
  // read-only, so onForceColor/onForceSpectator stay no-ops. Our own row
  // stays the self-editable path. Outside a battle we host, we still control
  // the bots we added. Shared between the player table and the compact
  // spectator list (#3194) below it.
  const controlFor = (row: Row): MemberControls | null => {
    if (row.kind === "human" && !row.self && (selfHost || canKick)) {
      return {
        // Only a host forces another member's seat. Tachyon has no such
        // command, so a member there gets the menu for the lobby-scoped
        // actions alone.
        onForceTeam: selfHost
          ? (t) => hostControls.forceTeam(row.name, t)
          : undefined,
        onForceAlly: selfHost
          ? (a) => hostControls.forceAlly(row.name, a)
          : undefined,
        onForceColor: selfHost
          ? (c) => hostControls.forceColor(row.name, c)
          : undefined,
        onForceSpectator: selfHost
          ? () => hostControls.forceSpectator(row.name)
          : undefined,
        onRing: selfHost ? () => hostControls.ring(row.name) : undefined,
        onKick: () => hostControls.kick(row.name),
        onAppointBoss:
          canBoss && !row.boss
            ? () => hostControls.appointBoss(row.name)
            : undefined,
        onUnboss:
          canBoss && row.boss ? () => hostControls.unboss(row.name) : undefined,
      };
    }
    if (row.kind === "bot" && (selfHost || row.owner === me)) {
      return {
        // Tachyon's bot update carries the AI, the name and the bot's
        // options, and nothing about where it sits, so a bot's seat is the
        // server's there. Zero-K sits between: its update carries an ally
        // team but no team number, which nothing on that protocol has.
        onForceTeam: serverAssignsSeat
          ? undefined
          : (t) => hostControls.updateBot(row.name, { teamId: t }),
        onForceAlly: canSetBotAlly
          ? (a) => hostControls.updateBot(row.name, { ally: a })
          : undefined,
        // The faction rides in the TASServer battle status. Neither Tachyon's
        // nor Zero-K's bot message carries one.
        onForceSide: serverAssignsSeat
          ? undefined
          : (s) => hostControls.updateBot(row.name, { side: s }),
        onKick: () => hostControls.removeBot(row.name),
        onChangeAi: (ai) => hostControls.changeBotAi(row.name, ai),
        // Its owner alone: a rename is a remove and an add on two protocols,
        // which would hand somebody else's bot to whoever renamed it.
        rename:
          row.owner === me
            ? {
                refusal: (next) => hostControls.refuseBotName(row.name, next),
                onRename: (next) => hostControls.renameBot(row.name, next),
              }
            : undefined,
      };
    }
    return null;
  };

  // Spectators get a compact list below the table instead of a full row
  // (#3194): their Faction/Team/Ally cells are always empty, so a room with
  // more spectators than players was mostly dashes.
  const players = rows.filter((r) => !r.spectator);
  const spectators = rows.filter((r) => r.spectator);

  const slots = Math.max(2, Math.min(maxSlots || 0, 16));
  // First seated member per team, in row order: the "leader" whose colour marks
  // the team in the picker, and whom later members of the same team visually
  // hang off (branch glyph / Co-player badge). Display-only — wire state (each
  // member's own colour/side/ally) is untouched.
  //
  // Left empty where the server assigns the seat, because a team number is one
  // of the fields those protocols never send. Every member arrives on team 0,
  // so the first seated player would lead a team the whole room appears to have
  // joined, and everyone else would be badged as their co-player.
  const leaderByTeamId = new Map<number, Row>();
  if (!serverAssignsSeat) {
    for (const r of players) {
      if (!leaderByTeamId.has(r.teamId)) leaderByTeamId.set(r.teamId, r);
    }
  }
  const showFaction = showsFactionColumn(sides);
  // A team number is a field only TASServer has. Where the server assigns the
  // seat there is nothing on the wire to show, so every row read as team 1
  // while sitting on different ally teams, which is not a thing a team can do:
  // a team belongs to exactly one ally team, and it is the ally column that
  // says who is with whom.
  const showTeam = !serverAssignsSeat;
  // Group players by team so shared teams sit together. Stable, so join order
  // is kept within a team (leader stays first). Spectators are listed
  // separately below, not in this table (#3194).
  const displayOrder = [...players].sort((a, b) => a.teamId - b.teamId);
  const sideOptions = sides.map((s: Side, i) => {
    const logo = factionLogos?.[s.name.toLowerCase()];
    return {
      value: String(i),
      label: s.name,
      icon: logo ? (
        <FactionLogo logo={logo} sideName={s.name} size={16} />
      ) : undefined,
    };
  });
  // Offer only as many teams as there are seated members (like the skirmish
  // table) rather than every battle slot, but never drop a team number someone
  // already holds, so the select always has its current value.
  const teamSlots = Math.min(
    slots,
    Math.max(players.length, ...players.map((r) => r.teamId + 1), 1),
  );
  const teamOptions = range(teamSlots).map((i) => {
    const leader = leaderByTeamId.get(i);
    const position = i + 1;
    return {
      value: String(i),
      label: String(i + 1),
      // Under fixed start positions the team number *is* the spawn choice — say
      // so in the picker, since nothing else in the room links the two (#456).
      description:
        startPosType === 0 ? t`Spawns at map position ${position}` : undefined,
      // Taken teams show their leader's colour in the open dropdown; an unused
      // slot keeps a blank spacer so the numbers stay aligned.
      icon: (
        <span
          aria-hidden
          className={cn(
            "size-3 shrink-0 rounded-sm",
            leader && "border border-white/25",
          )}
          style={leader ? { background: leader.colorHex } : undefined}
        />
      ),
    };
  });
  const allyOptions = range(slots).map((i) => ({
    value: String(i),
    label: allyLetter(i),
  }));
  // The AI options, shared by the Add AI dropdown and each bot row's in-place AI
  // picker (issue #532), so both offer exactly the game's addable AIs.
  const aiOptions = orderedAis(addableAis, aiConfig).map((a) => {
    // A chicken AI is left out of the ranking on purpose, so its level comes
    // out of its name instead. See `minigamePips`.
    const filled =
      aiPips(a, addableAis, aiConfig) ?? minigamePips(a.name ?? a.shortName);
    return {
      value: a.shortName,
      label: a.name ?? a.shortName,
      description: aiByline(a),
      trailing:
        filled === undefined ? undefined : <DifficultyPips filled={filled} />,
    };
  });

  const addAiControls = (
    <>
      <OptionSelect
        value={chosenAi}
        disabled={!canAddBot}
        onValueChange={setChosenAi}
        options={aiOptions}
        size="sm"
        className="w-auto min-w-40"
        placeholder={
          addableAis.length > 0 ? t`Select an AI` : t`No AIs installed`
        }
      />
      {showFaction && !serverAssignsSeat && (
        <OptionSelect
          value={chosenSide}
          ariaLabel={t`Faction for the new AI`}
          disabled={!canAddBot}
          onValueChange={setChosenSide}
          options={sideOptions}
          size="sm"
          className="w-auto min-w-28"
        />
      )}
      <Button
        className="h-8 px-3"
        disabled={!canAddBot || !chosenAi}
        onClick={() =>
          chosenAi &&
          onAddBot(chosenAi, showFaction ? Number(chosenSide) : undefined)
        }
      >
        <Trans>Add</Trans>
      </Button>
    </>
  );

  return (
    // This card is the part of the room that gives way. It takes the height its
    // rows need and shrinks when the chat would otherwise drop below its
    // minimum. Only the players scroll when it does: the spectators and the Add
    // AI row stay pinned below them, so nobody has to scroll past every player
    // to see who is watching. The `min-h-24` floor is the header plus two rows,
    // so it never collapses.
    <div className="@container flex min-h-24 flex-col overflow-hidden rounded-lg border border-border/50 bg-card">
      {/* `data-scrolls` tells the room split to measure this by what it holds
          rather than by the height it is squeezed to. The table component's own
          `overflow-x-auto` wrapper is switched off, because it made itself the
          sticky header's scroll container while never scrolling, so the header
          never pinned. */}
      <div
        data-scrolls
        className="min-h-0 overflow-auto [&_[data-slot=table-container]]:overflow-visible"
      >
        <Table className="border-collapse @max-4xl:block">
          {/* A list too narrow for one line a player drops the header and
              wraps each row onto two, see `MemberRow`. */}
          <TableHeader className="sticky top-0 z-10 bg-card @max-4xl:hidden">
            <TooltipProvider>
              <TableRow className="text-[11px] uppercase tracking-wide text-muted-foreground border-border/40 hover:bg-transparent">
                <TableHead className="px-3 pb-2 pt-3 text-center font-medium text-muted-foreground">
                  <Trans>Ready</Trans>
                </TableHead>
                <TableHead className="w-full px-3 pb-2 pt-3 text-left font-medium text-muted-foreground">
                  <Trans>Player</Trans>
                </TableHead>
                <TableHead className="px-2 pb-2 pt-3 text-center font-medium text-muted-foreground">
                  <Tooltip>
                    <TooltipTrigger className="inline-flex items-center rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                      <ChevronUp className="size-3.5" aria-hidden />
                      <span className="sr-only">
                        <Trans>Rank</Trans>
                      </span>
                    </TooltipTrigger>
                    <TooltipContent>
                      <Trans>Rank</Trans>
                    </TooltipContent>
                  </Tooltip>
                </TableHead>
                <TableHead className="px-2 pb-2 pt-3 text-center font-medium text-muted-foreground">
                  <Tooltip>
                    <TooltipTrigger className="inline-flex items-center rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                      <StickyNote className="size-3.5" aria-hidden />
                      <span className="sr-only">
                        <Trans>Note</Trans>
                      </span>
                    </TooltipTrigger>
                    <TooltipContent>
                      <Trans>Private note</Trans>
                    </TooltipContent>
                  </Tooltip>
                </TableHead>
                <TableHead className="px-2 pb-2 pt-3 text-center font-medium text-muted-foreground">
                  <Tooltip>
                    <TooltipTrigger className="inline-flex items-center rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                      <Percent className="size-3.5" aria-hidden />
                      <span className="sr-only">
                        <Trans>Bonus</Trans>
                      </span>
                    </TooltipTrigger>
                    <TooltipContent>
                      <Trans>Resource bonus</Trans>
                    </TooltipContent>
                  </Tooltip>
                </TableHead>
                {showFaction && (
                  <TableHead className="px-2 pb-2 pt-3 text-left font-medium text-muted-foreground">
                    <Trans>Faction</Trans>
                  </TableHead>
                )}
                {showTeam && (
                  <TableHead className="px-2 pb-2 pt-3 text-left font-medium text-muted-foreground">
                    <Trans>Team</Trans>
                  </TableHead>
                )}
                <TableHead className="px-2 pb-2 pt-3 text-left font-medium text-muted-foreground">
                  <Trans>Ally</Trans>
                </TableHead>
                {showActions && (
                  <TableHead className="px-2 pb-2 pt-3">
                    <span className="sr-only">
                      <Trans>Actions</Trans>
                    </span>
                  </TableHead>
                )}
              </TableRow>
            </TooltipProvider>
          </TableHeader>
          <TableBody className="@max-4xl:block">
            {displayOrder.map((row, index) => {
              // A seated row whose team is led by an earlier row: it shows the
              // branch glyph / Co-player badge instead of duplicated controls.
              const leader = leaderByTeamId.get(row.teamId);
              const sharedWith = leader && leader !== row ? leader : undefined;
              const control = controlFor(row);
              // Defensive flag (#501): a bot whose AI isn't in this game's
              // addable list at all (a preset or hand-add from another game or
              // version) reads as invalid rather than as a normal bot.
              // `isAiUnavailable` compares by shortName only, so a valid AI
              // whose `aiDll` carries an id/version prefix (#547) isn't
              // flagged, and it never fires before the list has loaded.
              const aiInvalid =
                row.kind === "bot" &&
                isAiUnavailable(row.aiDll, addableAis, addableAisReady);
              return (
                <MemberRow
                  key={`${row.kind}:${row.name}`}
                  row={row}
                  editable={row.self}
                  // A bot is nobody to the player, whatever it is called.
                  mark={
                    row.self
                      ? "you"
                      : row.kind === "human"
                        ? (markFor?.(row.name) ?? null)
                        : null
                  }
                  aiInvalid={aiInvalid}
                  control={control}
                  personal={personalFor(row)}
                  sharedWith={sharedWith}
                  striped={index % 2 === 1}
                  showActions={showActions}
                  serverAssignsSeat={serverAssignsSeat}
                  flashIngame={justWentIngame.has(row.name)}
                  sideOptions={sideOptions}
                  showFaction={showFaction}
                  showTeam={showTeam}
                  teamOptions={teamOptions}
                  allyOptions={allyOptions}
                  aiOptions={aiOptions}
                  note={
                    row.kind === "human" && !row.self && noteFor
                      ? noteFor(row)
                      : undefined
                  }
                  onSetNote={
                    row.kind === "human" && !row.self && onSetNote
                      ? (text) => onSetNote(row, text)
                      : undefined
                  }
                  statsSummary={
                    row.kind === "human" && !row.self
                      ? statsSummaryFor?.(row)
                      : undefined
                  }
                  onSetBonus={
                    row.kind === "human" && onSetBonus
                      ? (v) => onSetBonus(row.name, v)
                      : undefined
                  }
                  onSide={onSide}
                  onTeam={onTeam}
                  onAlly={onAlly}
                  onColor={onColor}
                />
              );
            })}
            {players.length === 0 && (
              <TableRow className="border-border/40 hover:bg-transparent @max-4xl:block">
                <TableCell
                  colSpan={showActions ? 9 : 8}
                  className="px-3 py-6 text-center text-sm text-muted-foreground @max-4xl:block"
                >
                  <Trans>Waiting for players…</Trans>
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>

      {/* A long spectator list scrolls on its own rather than pushing the
          players out of view. */}
      {spectators.length > 0 && (
        <div className="flex max-h-24 shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 overflow-y-auto border-t border-border/40 px-3 py-2">
          <span className="text-xs font-medium text-muted-foreground">
            <Trans>Spectating</Trans>
          </span>
          {spectators.map((row) => {
            const control = controlFor(row);
            return (
              <span
                key={`${row.kind}:${row.name}`}
                className="inline-flex items-center gap-1.5 rounded-md bg-muted/40 py-1 pl-2 pr-1 text-sm"
              >
                <span
                  aria-hidden
                  className="size-3 shrink-0 rounded-full border border-white/25"
                  style={{ background: row.colorHex }}
                />
                {row.country && <CountryFlag country={row.country} />}
                <span className={cn(row.self && "font-medium")}>
                  {row.name}
                </span>
                {row.rank != null && <RankBadge rank={row.rank} />}
                {row.kind === "human" && !row.self && onSetNote && (
                  <NoteButton
                    name={row.name}
                    note={noteFor?.(row) ?? ""}
                    onSave={(text) => onSetNote(row, text)}
                    statsSummary={statsSummaryFor?.(row)}
                  />
                )}
                <MemberActionsMenu
                  row={row}
                  control={control}
                  personal={personalFor(row)}
                />
              </span>
            );
          })}
        </div>
      )}

      {(canAddBot || botsRefused || removableBots.length > 0) && (
        <div className="flex shrink-0 items-center gap-2 border-t border-border/40 bg-card p-2 @max-md:flex-wrap">
          {(canAddBot || botsRefused) && (
            <>
              <span className="text-xs font-medium text-muted-foreground">
                <Trans>Add AI</Trans>
              </span>
              {canAddBot ? (
                addAiControls
              ) : (
                <TooltipProvider>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span className="inline-flex items-center gap-2">
                        {addAiControls}
                      </span>
                    </TooltipTrigger>
                    <TooltipContent>{botsRefused}</TooltipContent>
                  </Tooltip>
                </TooltipProvider>
              )}
            </>
          )}
          {removableBots.length > 0 && (
            <Button
              variant="ghost"
              size="sm"
              className="ml-auto"
              onClick={() => {
                for (const bot of removableBots)
                  hostControls.removeBot(bot.name);
              }}
            >
              <Trans>Clear AIs</Trans>
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
