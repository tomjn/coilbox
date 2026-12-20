import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { Download, Loader2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { SlideDrawer } from "@/components/SlideDrawer";
import { fetchHubSkin, type HubResult, type HubSkin } from "@/hub/api";
import { isHubOrigin, useHubUrl } from "@/hub/config";
import { errorText } from "@/lib/helpers";
import { skinDiscard } from "./bindings";
import { stageLinkedSkin } from "./linked";
import type { PendingSkin } from "./SkinInstallDrawer";

/**
 * A skin's hub listing, read from the configured hub (issue #5805). GitHub is
 * contacted only when the player presses the button, and `onPending` then takes
 * what was staged to the install drawer.
 */
export function HubSkinDrawer({
  id,
  onClose,
  onPending,
}: {
  /** The listing to show, or null while the drawer is closed. */
  id: string | null;
  onClose: () => void;
  onPending: (pending: PendingSkin) => void;
}) {
  const { t } = useLingui();
  return (
    <SlideDrawer
      open={id !== null}
      title={t`Skin on the hub`}
      onClose={onClose}
    >
      {id !== null && <Listing key={id} id={id} onPending={onPending} />}
    </SlideDrawer>
  );
}

function Listing({
  id,
  onPending,
}: {
  id: string;
  onPending: (pending: PendingSkin) => void;
}) {
  const hubUrl = useHubUrl();
  const [answer, setAnswer] = useState<HubResult<HubSkin> | null>(null);
  const [busy, setBusy] = useState(false);
  const [installed, setInstalled] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // False once the drawer is closed, so a download that ends after that is
  // thrown away.
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);

  useEffect(() => {
    const abort = new AbortController();
    setAnswer(null);
    void fetchHubSkin(hubUrl, id, abort.signal).then((found) => {
      if (!abort.signal.aborted) setAnswer(found);
    });
    return () => abort.abort();
  }, [hubUrl, id]);

  if (!answer) {
    return (
      <div role="status" className="flex justify-center p-4">
        <Loader2 className="size-5 motion-safe:animate-spin" aria-hidden />
        <span className="sr-only">
          <Trans>Reading the hub's listing.</Trans>
        </span>
      </div>
    );
  }
  if (!answer.ok) {
    return (
      <p role="alert" className="break-words p-4 text-sm text-destructive">
        {answer.reason}
      </p>
    );
  }
  const { title, author, description, repo, imageUrl } = answer.value;

  const get = async () => {
    setBusy(true);
    setError(null);
    try {
      const linked = await stageLinkedSkin(repo);
      if ("installed" in linked) setInstalled(linked.installed.name);
      else if (open.current) onPending({ ...linked.pending, hubSkinId: id });
      else if (linked.pending.staged) {
        await skinDiscard({ token: linked.pending.staged.token });
      }
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto break-words p-4 text-sm">
        {/* Only a picture the hub serves, so showing it contacts nobody new. */}
        {imageUrl && isHubOrigin(imageUrl, hubUrl) && (
          <img
            src={imageUrl}
            alt=""
            className="aspect-3/2 w-full rounded-md border border-border object-cover"
          />
        )}
        <h3 className="text-base font-semibold">{title}</h3>
        {author && (
          <p className="text-muted-foreground">
            <Trans>By {author}</Trans>
          </p>
        )}
        {description && <p>{description}</p>}
        <p className="break-all font-mono text-xs">github.com/{repo}</p>
        {installed && (
          <p role="status">
            <Trans>{installed} is already installed.</Trans>
          </p>
        )}
        {error && (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        )}
      </div>
      {!installed && (
        <div className="border-t border-border p-4">
          <Button size="sm" onClick={get} disabled={busy} aria-busy={busy}>
            <Download aria-hidden />
            {busy ? <Trans>Adding</Trans> : <Trans>Get from GitHub</Trans>}
          </Button>
        </div>
      )}
    </>
  );
}
