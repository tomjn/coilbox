import { Trans, useLingui } from "@lingui/react/macro";
import { Button, Input } from "@picoframe/frame";
import { Check, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { identifierFieldProps } from "@/lib/identifierField";
import { mpListChannels } from "../bindings";
import { useConnection, useMultiplayer } from "../store";
import { stripIrcFormatting } from "./ircFormatting";

/**
 * A right-edge slide-in drawer listing a connection's public channels.
 * Requests the directory each time it opens. Join sends `JOIN` and hands the
 * name back so the hub can select it once the join lands. Motion is disabled
 * under prefers-reduced-motion via the `motion-reduce:` variants.
 *
 * `serverKey` names which connection to browse and join on (issue #2843), so
 * opening the browser from one connection's sidebar group never joins a
 * channel on another.
 */
export function ChannelBrowser({
  serverKey,
  open,
  onClose,
  onJoined,
}: {
  serverKey: string;
  open: boolean;
  onClose: () => void;
  onJoined: (name: string) => void;
}) {
  const { t } = useLingui();
  const { requestJoinChannel } = useMultiplayer();
  const mirror = useConnection(serverKey)?.mirror;
  const [loading, setLoading] = useState(false);
  const [newName, setNewName] = useState("");
  const directory = mirror?.state?.channelDirectory ?? [];
  // Channels we're already in (keyed by bare name), so the directory can show
  // "Joined" instead of an active Join button for them.
  const joinedChannels = mirror?.state?.channels ?? {};
  // The server's `ENDOFCHANNELS` bumps this counter. We record its value when a
  // request goes out and end loading once it advances past that, the honest
  // completion signal, which fires whether the directory is full or empty.
  const receivedSeq = mirror?.channelListReceivedSeq;
  const requestedSeqRef = useRef(receivedSeq);

  function refresh() {
    requestedSeqRef.current = receivedSeq;
    setLoading(true);
    mpListChannels({ serverKey }).catch(() => setLoading(false));
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: request-on-open keyed intentionally on [open, serverKey]
  useEffect(() => {
    if (!open) return;
    refresh();
    // Failsafe: if the server never sends ENDOFCHANNELS, resolve to the empty
    // state rather than spinning forever. The completion counter clears it first
    // in the normal case.
    const timer = setTimeout(() => setLoading(false), 4000);
    return () => clearTimeout(timer);
  }, [open, serverKey]);

  // Completion (channelListReceived advances the counter) ends loading, so an
  // empty directory reaches its "no channels" state at once instead of on timeout.
  useEffect(() => {
    if (receivedSeq !== requestedSeqRef.current) setLoading(false);
  }, [receivedSeq]);

  async function join(name: string) {
    try {
      // `requestJoinChannel` marks this as a user-chosen join; the store persists it
      // to the autojoin list only when the server confirms (the `channelJoined`
      // delta), so a channel the server refuses (JOINFAILED) is never remembered.
      // We still select it optimistically for responsiveness.
      await requestJoinChannel(name, undefined, serverKey);
      onJoined(name);
      onClose();
    } catch {
      // Channel-join failures are surfaced via the protocol layer, not here.
    }
  }

  // Join a channel typed by name. TASServer creates the channel on JOIN if it
  // doesn't exist, so this doubles as "create". The leading `#` some users type
  // isn't part of the wire name, so strip it.
  function joinTyped() {
    const name = newName.trim().replace(/^#+/, "");
    if (!name) return;
    setNewName("");
    void join(name);
  }

  return (
    <>
      {open && (
        <button
          type="button"
          aria-label={t`Close channel browser`}
          className="absolute inset-0 z-10 bg-black/20"
          onClick={onClose}
        />
      )}
      <aside
        className={`absolute inset-y-0 right-0 z-20 flex w-80 flex-col border-l border-border bg-background shadow-lg transition-transform motion-reduce:transition-none ${
          open ? "translate-x-0" : "translate-x-full"
        }`}
        inert={!open}
      >
        <header className="flex items-center justify-between border-b border-border px-4 py-3">
          <h2 className="text-sm font-semibold">
            <Trans>Browse channels</Trans>
          </h2>
          <div className="flex items-center gap-1">
            <Button variant="secondary" className="h-7 px-2" onClick={refresh}>
              <Trans>Refresh</Trans>
            </Button>
            <Button
              variant="secondary"
              className="h-7 px-2"
              onClick={onClose}
              aria-label={t`Close`}
            >
              <X className="size-4" />
            </Button>
          </div>
        </header>
        <form
          className="flex gap-1 border-b border-border px-3 py-2"
          onSubmit={(e) => {
            e.preventDefault();
            joinTyped();
          }}
        >
          <Input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder={t`Join or create a channel…`}
            aria-label={t`Channel name to join or create`}
            className="h-7"
            {...identifierFieldProps}
          />
          <Button
            type="submit"
            className="h-7 px-2"
            disabled={newName.trim() === ""}
          >
            <Trans>Join</Trans>
          </Button>
        </form>
        <ul className="flex flex-col gap-1 overflow-auto p-3">
          {loading && directory.length === 0 && (
            <li className="text-sm text-muted-foreground">
              <Trans>Loading channels…</Trans>
            </li>
          )}
          {!loading && directory.length === 0 && (
            <li className="text-sm text-muted-foreground">
              <Trans>No channels found.</Trans>
            </li>
          )}
          {directory.map((c) => {
            const isJoined = joinedChannels[c.name] != null;
            return (
              <li
                key={c.name}
                className="flex items-center justify-between gap-2 rounded-md border border-border p-2"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">
                    {c.name}{" "}
                    <span className="text-xs text-muted-foreground">
                      ({c.userCount})
                    </span>
                  </p>
                  {c.topic && (
                    <p className="truncate text-xs text-muted-foreground">
                      {stripIrcFormatting(c.topic)}
                    </p>
                  )}
                </div>
                {isJoined ? (
                  <span className="flex shrink-0 items-center gap-1 px-2 text-xs text-muted-foreground">
                    <Check className="size-3.5" />
                    <Trans>Joined</Trans>
                  </span>
                ) : (
                  <Button className="h-7 px-2" onClick={() => join(c.name)}>
                    <Trans>Join</Trans>
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      </aside>
    </>
  );
}
