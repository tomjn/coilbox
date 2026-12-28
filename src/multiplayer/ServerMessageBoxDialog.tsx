import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { openUrl } from "@tauri-apps/plugin-opener";
import type { ReactNode } from "react";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { linkifyTitle } from "./battle/linkifyTitle";

/**
 * App-level modal for a `SERVERMSGBOX` — a server message the server explicitly
 * flagged as "make sure they see this". Unlike the plain `SERVERMSG` toast this is
 * blocking: it stays until the user acknowledges it. Rendered inside
 * `MultiplayerProvider` so it appears on any route.
 *
 * `text` is the front of the box queue (null when empty), across every
 * connection (issue #2847), so a box on a connection nobody is looking at
 * still queues rather than being lost. `onDismiss` pops it. `serverName`
 * names which connection this one is from, once there is more than one to
 * tell apart, so a queued second box does not read as the same one still
 * open. A huge or malformed message cannot break the lobby: the body scrolls
 * and wraps, and any `http(s)` URL in the text is turned into a clickable
 * link opened in the system browser.
 */
export function ServerMessageBoxDialog({
  text,
  serverName,
  onDismiss,
}: {
  text: string | null;
  serverName: string | null;
  onDismiss: () => void;
}) {
  const { t } = useLingui();
  return (
    <Dialog
      open={text != null}
      onOpenChange={(open) => {
        if (!open) onDismiss();
      }}
    >
      <DialogContent
        className="sm:max-w-lg"
        aria-describedby={undefined}
        closeLabel={t`Close`}
      >
        <DialogHeader>
          <DialogTitle>
            {serverName ? (
              <Trans>Server message from {serverName}</Trans>
            ) : (
              <Trans>Server message</Trans>
            )}
          </DialogTitle>
        </DialogHeader>
        <div className="max-h-72 overflow-y-auto whitespace-pre-wrap break-words rounded-md border border-border bg-muted/40 p-3 text-sm">
          {text != null ? linkify(text) : null}
        </div>
        <DialogFooter>
          <Button onClick={onDismiss}>
            <Trans>OK</Trans>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** `text` with a button in place of each `http(s)` link in it. */
function linkify(text: string): ReactNode[] {
  let start = 0;
  return linkifyTitle(text).map(({ text: part, url }) => {
    const key = start;
    start += part.length;
    return url ? (
      <button
        key={key}
        type="button"
        className="text-primary underline underline-offset-2 hover:opacity-80"
        onClick={() => openUrl(url).catch(() => {})}
      >
        <bdi dir="ltr">{part}</bdi>
      </button>
    ) : (
      <span key={key}>{part}</span>
    );
  });
}
