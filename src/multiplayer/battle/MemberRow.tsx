import { Trans, useLingui } from "@lingui/react/macro";
import {
  AlertTriangle,
  BellRing,
  Bot as BotIcon,
  CheckCircle2,
  Crown,
  Eye,
  UserX,
  XCircle,
} from "lucide-react";
import type { ReactNode } from "react";
import { OptionSelect } from "@/components/OptionSelect";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { TableCell, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { BotNameField } from "@/play/BotNameField";
import {
  MenuItem,
  MemberActionsMenu as PlayerMenu,
} from "../chat/MemberActionsMenu";
import type { PlayerActions } from "../chat/usePlayerActions";
import { NameMarkIcon } from "../NameMarkIcon";
import { NoteButton } from "../NoteButton";
import { NAME_MARK_CLASS, type NameMark } from "../nameMark";
import { CountryFlag, RankBadge, RatingBadge } from "../UserBadges";
import { BonusButton } from "./BonusButton";
import { allyLetter, type MemberRow as Row } from "./config";

/**
 * Actions over another member (host) or over a bot we own, bound to its name.
 * Each one is optional because what a member may do to another depends on the
 * protocol: Tachyon has no way to force a seat, and it appoints bosses where
 * TASServer has a founder.
 */
export interface MemberControls {
  onForceTeam?: (team: number) => void;
  onForceAlly?: (ally: number) => void;
  /** Bots we own/host only: set the bot's faction. TASServer alone carries it. */
  onForceSide?: (side: number) => void;
  onForceColor?: (hex: string) => void;
  onForceSpectator?: () => void;
  /** Host only: ring this member's client to get their attention. */
  onRing?: () => void;
  onKick: () => void;
  /** Bots we own/host only: change the bot's AI in place (issue #532). */
  onChangeAi?: (aiShortName: string) => void;
  /** Bots we own only: rename the bot from its name (issue #5603). */
  rename?: {
    refusal: (next: string) => string | null;
    onRename: (next: string) => void;
  };
  /** Make this member a boss of the lobby, so they may change it. */
  onAppointBoss?: () => void;
  /** Stand this boss down. */
  onUnboss?: () => void;
}

/**
 * Size of every button in a row: the 24 by 24 pixel minimum target size of
 * WCAG 2.2 (success criterion 2.5.8), so a row can be compact without a control
 * shrinking below it.
 */
export const CONTROL_SIZE = "size-6";

/**
 * Trigger classes for a select in a row. The sm select is `h-8` through a
 * `data-[size=sm]` variant, which only a class on the same variant replaces.
 */
export const SELECT_SIZE = "py-0 data-[size=sm]:h-6";

/**
 * A team or ally cell. A narrow list has no header over it, so it names itself
 * from `data-label`.
 */
const SEAT_CELL =
  "px-2 py-1 @max-4xl:order-3 @max-4xl:px-1 @max-4xl:flex @max-4xl:items-center @max-4xl:gap-1.5 @max-4xl:empty:hidden @max-4xl:before:text-xs @max-4xl:before:text-muted-foreground @max-4xl:before:content-[attr(data-label)]";

/** Ready state as a round check/cross; spectators show an eye (always "ready"). */
function ReadyIcon({ row }: { row: Row }) {
  const { t } = useLingui();
  if (row.spectator) {
    return (
      <Eye
        className="size-4 text-muted-foreground"
        aria-label={t`Spectating`}
      />
    );
  }
  return row.ready ? (
    <CheckCircle2 className="size-4 text-green-500" aria-label={t`Ready`} />
  ) : (
    <XCircle className="size-4 text-destructive" aria-label={t`Not ready`} />
  );
}

/**
 * One player/bot row. The logged-in user's own row is editable (faction, team,
 * ally, colour → MYBATTLESTATUS). In a battle WE host, `control` is also supplied
 * for OTHER members so the host can force their team/ally/colour (inline), and
 * spectate or kick them from a trailing `⋮` menu (there's no force-faction
 * command, so side stays read-only for others). Bots we own get `control` too, for
 * removal only. Every remaining row is read-only, though another
 * human's still has the menu for the entries in `personal`.
 *
 * `showActions` reserves the trailing actions column so every row lines up even
 * when a particular row has no menu (our own row, or a battle we neither host nor
 * have a bot in).
 */
export function MemberRow({
  row,
  editable,
  aiInvalid,
  control,
  personal,
  sharedWith,
  striped,
  showActions,
  serverAssignsSeat,
  flashIngame,
  sideOptions,
  showFaction,
  showTeam,
  teamOptions,
  allyOptions,
  aiOptions,
  mark,
  note,
  onSetNote,
  statsSummary,
  onSetBonus,
  onSide,
  onTeam,
  onAlly,
  onColor,
}: {
  row: Row;
  editable: boolean;
  /** Bots only: this bot's AI isn't in the game's addable list (#501). Flagged
   * inline so an invalid config from a cross-game/version preset reads as such. */
  aiInvalid?: boolean;
  control?: MemberControls | null;
  /** The follow, friend and ignore entries of this row's menu. Humans only,
   * and never on our own row. */
  personal?: PlayerActions | null;
  /** The earlier row leading this row's team, when the team is shared. The row
   * then shows a branch glyph and Co-player badge instead of colour/side/ally —
   * display-only; the member's own wire state is untouched and the team picker
   * stays live so they can leave. */
  sharedWith?: Row;
  /** Every other row (#3191): a faint tint so the eye can track a row across
   * the gap between the name on the left and faction/team/ally on the right. */
  striped?: boolean;
  showActions: boolean;
  /**
   * The server picks colours, factions and teams, so those three cells are
   * read-only whoever is looking. True on a Tachyon connection, where a colour
   * is assigned when the match starts, so the swatch shows unset rather than the
   * black that colour 0 would otherwise paint.
   */
  serverAssignsSeat: boolean;
  /** Briefly highlight this row because the player just launched the game. */
  flashIngame?: boolean;
  sideOptions: { value: string; label: string; icon?: ReactNode }[];
  /** Whether this table has a faction column at all. False for a game with one
   * faction, and for one that is not installed, so the cell is dropped rather
   * than drawn as a picker with nothing to pick. */
  showFaction: boolean;
  /** Whether this table has a team column at all. False where the server
   * assigns the seat, because a team number is a field only TASServer has. */
  showTeam: boolean;
  teamOptions: {
    value: string;
    label: string;
    description?: string;
    /** Dropdown-only leading glyph (a team colour swatch). */
    icon?: ReactNode;
  }[];
  allyOptions: { value: string; label: string }[];
  /** The game's addable AIs, for a bot row's in-place AI picker (issue #532). */
  aiOptions?: { value: string; label: string; description?: string }[];
  /** Who this row is to the player (themselves, a friend, in their party),
   * which colours the name and puts a labelled glyph after it (issue #336).
   * The team colour stays on the swatch, so the two never share a pixel. */
  mark?: NameMark | null;
  /** Current private note on this player ("" for none), and its setter. Humans
   * only, and never on our own row — see `notes.ts` (issue #341). */
  note?: string;
  onSetNote?: (text: string) => void;
  /** "N games with this player…" summary from the local replay-stats database
   * (#375), shown in the note popover alongside the manual note. */
  statsSummary?: string | null;
  /**
   * Set this player's SPADS resource bonus/handicap (issue #346). Humans
   * only, and only offered at all in an autohost battle (see
   * `BattleMembersTable`, which leaves this undefined in a self-hosted room:
   * there is no founder-direct equivalent of SPADS's `!force ... bonus`).
   */
  onSetBonus?: (value: number) => void;
  onSide: (side: number) => void;
  onTeam: (teamId: number) => void;
  onAlly: (ally: number) => void;
  onColor: (hex: string) => void;
}) {
  const { t } = useLingui();
  // Ordinary players get no subtitle at all (#3196): "Player" told nobody
  // anything and made every common row taller than it needed to be.
  const botAi = row.aiDll ?? "AI";
  const aiDll = row.aiDll;
  const rowName = row.name;
  const subtitle = row.host
    ? t`Host`
    : row.boss
      ? t`Boss`
      : row.kind === "bot"
        ? t`Bot · ${botAi}`
        : row.self
          ? t`You`
          : undefined;

  // Colour is settable by us on our own row (MYBATTLESTATUS) or by the host on
  // another HUMAN's row (FORCETEAMCOLOR). Bots keep a read-only swatch: a bot
  // colour input would be a second colour-picker drag surface (flood risk), and
  // colour isn't what the host needs to change on a bot.
  const canEditColor =
    !serverAssignsSeat &&
    (editable || (!!control?.onForceColor && row.kind === "human"));
  // Faction and team are ours on our own row and the host's on another, and a
  // server that assigns them takes both away. The ally team is the one seat
  // field every protocol lets a player choose, so it is gated on its own.
  const canEditSide =
    (editable && !serverAssignsSeat) || !!control?.onForceSide;
  const canEditTeam =
    (editable && !serverAssignsSeat) || !!control?.onForceTeam;
  const canEditAlly = editable || !!control?.onForceAlly;
  // A bot we own/host can have its AI changed in place (issue #532), offered
  // from the same list as the Add AI dropdown. Complements the invalid-AI flag
  // (#501): the host can now fix a bot carrying an AI this game doesn't offer.
  const canChangeAi =
    row.kind === "bot" &&
    !!control?.onChangeAi &&
    !!aiOptions &&
    aiOptions.length > 0;
  const setTeam = (v: number) =>
    editable ? onTeam(v) : control?.onForceTeam?.(v);
  const setSide = (v: number) =>
    editable ? onSide(v) : control?.onForceSide?.(v);
  const setAlly = (v: number) =>
    editable ? onAlly(v) : control?.onForceAlly?.(v);
  const setColor = (hex: string) =>
    editable ? onColor(hex) : control?.onForceColor?.(hex);
  const sharedName = sharedWith?.name;
  const sharedTitle = sharedWith
    ? t`Shares a team with ${sharedName} — team settings come from the first member`
    : undefined;

  return (
    <TableRow
      className={cn(
        "border-border/40 hover:bg-transparent",
        striped && "bg-muted/30",
        flashIngame && "ingame-flash",
        // Two lines in a narrow list. The `after` pseudo-element breaks the
        // line, and the `before` one indents the second past the ready icon.
        "@max-4xl:flex @max-4xl:flex-wrap @max-4xl:items-center @max-4xl:before:order-2 @max-4xl:before:w-8 @max-4xl:after:order-1 @max-4xl:after:basis-full",
      )}
    >
      <TableCell className="px-3 py-1 @max-4xl:w-8 @max-4xl:px-2">
        <div className="flex items-center justify-center gap-1.5">
          <ReadyIcon row={row} />
          {/* Humans only. Sync is whether a player's client has the map and the
              game, and a bot has no client: it runs on whichever machine hosts
              the match, which by definition has both. A bot's status carries
              the field anyway, and it arrives unset, so a room full of AIs read
              as a room full of people missing the map. */}
          {row.kind === "human" && !row.spectator && row.sync === 2 && (
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-600 dark:text-amber-400">
              <AlertTriangle className="size-3.5" />
              <Trans>Unsynced</Trans>
            </span>
          )}
        </div>
      </TableCell>

      {/* `max-w-0` stops a long AI name widening the column, which pushed
          the ally column off the list. */}
      <TableCell className="px-3 py-1 @max-4xl:min-w-0 @max-4xl:flex-1 @4xl:max-w-0">
        <div className="flex items-center gap-2.5">
          {sharedWith ? (
            // A file-explorer-style branch in the team (leader's) colour,
            // marking this row as a member of the team led above it.
            <span
              aria-hidden
              title={sharedTitle}
              className="flex size-6 shrink-0 items-start justify-center"
            >
              <span
                className="h-4 w-3 translate-x-1.5 rounded-bl-md border-b-2 border-l-2"
                style={{ borderColor: sharedWith.colorHex }}
              />
            </span>
          ) : serverAssignsSeat ? null : canEditColor ? (
            <input
              type="color"
              aria-label={t`${rowName} colour`}
              value={row.colorHex}
              onChange={(e) => setColor(e.target.value)}
              className="color-swatch size-6 shrink-0 cursor-pointer rounded border border-white/25 bg-transparent p-0"
            />
          ) : (
            <span
              aria-hidden
              className="size-6 shrink-0 rounded border border-white/25"
              style={{ background: row.colorHex }}
            />
          )}
          <div className="min-w-0 flex-1 leading-tight">
            {/* A bot whose AI can be changed gets a name area of fixed width,
                so its picker starts at the same place on every row and fills
                the rest of the cell. */}
            <div className="flex min-w-0 items-center gap-2">
              <div
                className={cn(
                  "flex items-center gap-1",
                  // Truncating would clip the rename button's focus ring.
                  !control?.rename && "truncate",
                  canChangeAi && "w-32 shrink-0",
                )}
              >
                {row.kind === "bot" && (
                  <BotIcon className="size-3.5 text-muted-foreground" />
                )}
                {row.country && <CountryFlag country={row.country} />}
                {(row.host || row.boss) && (
                  <Crown className="size-3.5 text-amber-500" />
                )}
                {control?.rename ? (
                  <BotNameField
                    name={row.name}
                    controlClassName="h-6"
                    {...control.rename}
                  />
                ) : (
                  <span
                    className={cn(
                      "truncate",
                      mark && NAME_MARK_CLASS[mark],
                      row.self && "font-medium",
                    )}
                    title={note || undefined}
                  >
                    {row.name}
                  </span>
                )}
                {mark && <NameMarkIcon mark={mark} />}
                <RatingBadge rating={row.rating} />
                {!canChangeAi && !aiInvalid && subtitle && (
                  <span className="text-[11px] font-normal text-muted-foreground">
                    {subtitle}
                  </span>
                )}
              </div>
              {canChangeAi && (
                <OptionSelect
                  value={
                    aiOptions?.some((o) => o.value === row.aiDll)
                      ? (row.aiDll ?? "")
                      : ""
                  }
                  onValueChange={(v) => control?.onChangeAi?.(v)}
                  options={aiOptions ?? []}
                  size="sm"
                  className={cn(SELECT_SIZE, "min-w-0 flex-1")}
                  placeholder={row.aiDll ?? t`Select an AI`}
                />
              )}
            </div>
            {aiInvalid && (
              <span className="flex items-center gap-1 text-[11px] font-medium text-amber-600 dark:text-amber-400">
                <AlertTriangle className="size-3 shrink-0" />
                <Trans>{aiDll} isn't available in this game</Trans>
              </span>
            )}
          </div>
        </div>
      </TableCell>

      {/* Rank, note and bonus each get their own narrow column (#3190) rather
          than trailing the name, so they line up down the table instead of
          starting at a different place on every row. Empty when a row has
          nothing to show. */}
      <TableCell className="px-2 py-1 text-center @max-4xl:empty:hidden">
        {row.rank != null && <RankBadge rank={row.rank} />}
      </TableCell>

      <TableCell className="px-2 py-1 text-center @max-4xl:empty:hidden">
        {onSetNote && (
          <NoteButton
            name={row.name}
            note={note ?? ""}
            onSave={onSetNote}
            statsSummary={statsSummary}
            className={CONTROL_SIZE}
          />
        )}
      </TableCell>

      <TableCell className="px-2 py-1 text-center @max-4xl:empty:hidden">
        {row.kind === "human" && onSetBonus && (
          <BonusButton
            name={row.name}
            confirmed={row.handicap}
            onSend={onSetBonus}
          />
        )}
      </TableCell>

      {showFaction && (
        <TableCell className="px-2 py-1 @max-4xl:order-4 @max-4xl:px-1">
          {row.spectator ? (
            <span className="text-xs text-muted-foreground">–</span>
          ) : sharedWith ? (
            <Badge
              variant="outline"
              title={sharedTitle}
              style={{
                color: sharedWith.colorHex,
                borderColor: sharedWith.colorHex,
              }}
            >
              <Trans>Co-player</Trans>
            </Badge>
          ) : canEditSide ? (
            <OptionSelect
              value={String(row.side)}
              size="sm"
              // Matches the skirmish roster: sized to the whole faction name,
              // emblem and chevron, so the shrinking cell cannot cut it off.
              className={cn(SELECT_SIZE, "w-max min-w-28")}
              disabled={sideOptions.length === 0}
              options={sideOptions}
              onValueChange={(v) => setSide(Number(v))}
            />
          ) : (
            (() => {
              const opt = sideOptions.find((o) => o.value === String(row.side));
              return (
                <span className="flex items-center gap-1.5 text-sm">
                  {opt?.icon}
                  {opt?.label ?? "–"}
                </span>
              );
            })()
          )}
        </TableCell>
      )}

      {showTeam && (
        <TableCell data-label={t`Team`} className={SEAT_CELL}>
          {row.spectator ? (
            <span className="text-xs text-muted-foreground">–</span>
          ) : canEditTeam ? (
            <Select
              value={String(row.teamId)}
              onValueChange={(v) => setTeam(Number(v))}
            >
              <SelectTrigger size="sm" className={cn(SELECT_SIZE, "w-16")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {teamOptions.map((o) => (
                  <SelectItem
                    key={o.value}
                    value={o.value}
                    description={o.description}
                    icon={o.icon}
                  >
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <span className="inline-flex h-6 min-w-6 items-center justify-center rounded border border-border/60 bg-muted/40 px-2 text-xs">
              {row.teamId + 1}
            </span>
          )}
        </TableCell>
      )}

      <TableCell data-label={t`Ally`} className={SEAT_CELL}>
        {row.spectator ? (
          <span className="text-xs text-muted-foreground">–</span>
        ) : sharedWith ? null : canEditAlly ? (
          <OptionSelect
            value={String(row.ally)}
            size="sm"
            className={cn(SELECT_SIZE, "w-16")}
            ariaLabel={t`${rowName} ally`}
            options={allyOptions}
            onValueChange={(v) => setAlly(Number(v))}
          />
        ) : (
          <span className="text-sm">{allyLetter(row.ally)}</span>
        )}
      </TableCell>

      {showActions && (
        <TableCell className="px-2 py-1 text-right @max-4xl:empty:hidden">
          <MemberActionsMenu
            row={row}
            control={control ?? null}
            personal={personal}
            triggerClassName={CONTROL_SIZE}
          />
        </TableCell>
      )}
    </TableRow>
  );
}

/**
 * The trailing "⋮" menu. A human other than ourselves gets the personal
 * entries every player list offers (follow, friend, ignore), handed in as
 * `personal`. Under those sit the entries `control` allows: force spectate,
 * appoint/stand down boss, kick/remove. Shared between a full player row and
 * the compact spectator list (#3194), where a spectator can still be kicked
 * or, if a bot, removed, and a human spectator can still be made boss.
 */
export function MemberActionsMenu({
  row,
  control,
  personal,
  triggerClassName,
}: {
  row: Row;
  control: MemberControls | null;
  personal?: PlayerActions | null;
  /** Classes for the menu's trigger button. */
  triggerClassName?: string;
}) {
  const { t } = useLingui();
  if (!control && !personal) return null;
  const canSpectate =
    row.kind === "human" && !row.spectator && !!control?.onForceSpectator;
  return (
    <PlayerMenu
      nick={row.name}
      triggerClassName={triggerClassName}
      {...personal}
      extra={
        control
          ? (close) => (
              <>
                {canSpectate && (
                  <MenuItem
                    icon={<Eye className="size-4" />}
                    label={t`Force spectate`}
                    onClick={() => {
                      close();
                      control.onForceSpectator?.();
                    }}
                  />
                )}
                {control.onRing && (
                  <MenuItem
                    icon={<BellRing className="size-4" />}
                    label={t({ message: "Ring", context: "alert a player" })}
                    onClick={() => {
                      close();
                      control.onRing?.();
                    }}
                  />
                )}
                {control.onAppointBoss && (
                  <MenuItem
                    icon={<Crown className="size-4" />}
                    label={t`Make boss`}
                    onClick={() => {
                      close();
                      control.onAppointBoss?.();
                    }}
                  />
                )}
                {control.onUnboss && (
                  <MenuItem
                    icon={<Crown className="size-4" />}
                    label={t`Stand boss down`}
                    onClick={() => {
                      close();
                      control.onUnboss?.();
                    }}
                  />
                )}
                <MenuItem
                  icon={<UserX className="size-4" />}
                  label={row.kind === "bot" ? t`Remove` : t`Kick`}
                  onClick={() => {
                    close();
                    control.onKick();
                  }}
                  destructive
                />
              </>
            )
          : undefined
      }
    />
  );
}
