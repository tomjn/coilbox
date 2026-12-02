import { t as coreT } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { cn } from "@picoframe/frame";
import { UserCheck } from "lucide-react";
import { Children, type ReactNode } from "react";
import { LobbyServerIcon } from "@/components/LobbyServerIcon";
import type { FriendStatus } from "../friendsAcrossServers";
import { PRESENCE_META } from "./presence";

const UNKNOWN_META = {
  get label() {
    return coreT`Unknown, not connected`;
  },
  dotClass: "border border-muted-foreground/60",
};

/**
 * One friend, as drawn in the chat sidebar. The per-connection Friends section
 * and the all-servers list both use this row, so anything a friend's row gains
 * (such as Join and Watch buttons) is added here once.
 *
 * `children` are actions that position themselves absolutely over the right of
 * the row (the `⋮` menu and Follow). They need the row's wrapping `<li>`, which
 * this renders, and the extra right padding it adds when present.
 */
export function FriendRow({
  name,
  status,
  battle,
  serverLabel,
  serverIconUrl,
  serverTitle,
  serverFriend,
  active,
  disabled,
  trailing,
  battleAction,
  onOpen,
  children,
}: {
  name: string;
  status: FriendStatus;
  /** The battle the friend is in, when the row should say so. */
  battle?: { id: number; title: string } | null;
  /** The server's name, for a list that mixes servers. */
  serverLabel?: string;
  /** The server's icon from the hub, drawn before its name. */
  serverIconUrl?: string | null;
  /** Longer hover text for the server, such as the account and server. */
  serverTitle?: string;
  serverFriend: boolean;
  active?: boolean;
  /** True when the row cannot be opened, such as a server that is not connected. */
  disabled?: boolean;
  /** Content after the name inside the button, such as an unread badge. */
  trailing?: ReactNode;
  /** Join or Watch for the friend's battle, shown under the name. It sits beside
   * the row's button, not inside it, because a button cannot nest in a button. */
  battleAction?: ReactNode;
  onOpen: () => void;
  children?: ReactNode;
}) {
  const { t } = useLingui();
  const meta = status === "unknown" ? UNKNOWN_META : PRESENCE_META[status];
  const dim = status === "offline" || status === "unknown";
  const battleId = battle?.id;
  const battleName = battle ? battle.title || t`battle ${battleId}` : "";
  const battleLabel = battle ? t`In ${battleName}` : null;
  const subline = [serverLabel, battleLabel].filter(Boolean).join(" · ");
  // The menu is 32px wide and Follow 24px, side by side from the right.
  const actions = Children.toArray(children).length;
  return (
    <li className="group relative">
      <button
        type="button"
        disabled={disabled}
        title={disabled ? serverTitle : undefined}
        className={cn(
          "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm",
          active ? "bg-muted font-medium" : "hover:bg-muted",
          disabled && "cursor-default hover:bg-transparent",
          actions > 0 && "pr-16",
        )}
        onClick={onOpen}
      >
        <span
          aria-hidden
          className={cn("size-2 shrink-0 rounded-full", meta.dotClass)}
          title={meta.label}
        />
        {subline ? (
          <span className="flex min-w-0 flex-col" title={serverTitle}>
            <span className={cn("truncate", dim && "text-muted-foreground")}>
              {name}
            </span>
            <span className="flex items-center gap-1 text-xs font-normal text-muted-foreground">
              {serverLabel && (
                <LobbyServerIcon url={serverIconUrl} className="size-3" />
              )}
              <span className="truncate">{subline}</span>
            </span>
          </span>
        ) : (
          <span className={cn("truncate", dim && "text-muted-foreground")}>
            {name}
          </span>
        )}
        {serverFriend && (
          <UserCheck
            className="size-3.5 shrink-0 text-sky-500"
            aria-label={t`Server friend`}
          />
        )}
        {trailing}
      </button>
      {battleAction && <div className="px-2 pb-1.5 pl-6">{battleAction}</div>}
      {children}
    </li>
  );
}
