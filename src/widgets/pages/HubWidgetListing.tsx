import { Trans } from "@lingui/react/macro";
import { Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { fetchHubWidget, type HubResult, type HubWidget } from "@/hub/api";
import { useHubUrl } from "@/hub/config";

/**
 * A widget's hub listing, read from the configured hub (issue #5552). Nothing is
 * asked of the address it names: `onAddress` hands that to the drawer, where the
 * player adds from it.
 */
export function HubWidgetListing({
  id,
  onAddress,
}: {
  id: string;
  onAddress: (url: string) => void;
}) {
  const hubUrl = useHubUrl();
  const [answer, setAnswer] = useState<HubResult<HubWidget> | null>(null);

  useEffect(() => {
    const abort = new AbortController();
    setAnswer(null);
    void fetchHubWidget(hubUrl, id, abort.signal).then((found) => {
      if (abort.signal.aborted) return;
      setAnswer(found);
      if (found.ok) onAddress(found.value.sourceUrl);
    });
    return () => abort.abort();
  }, [hubUrl, id, onAddress]);

  if (!answer) return <Loader2 className="size-4 shrink-0 animate-spin" />;
  if (!answer.ok) {
    return (
      <p role="alert" className="break-words text-xs text-destructive">
        {answer.reason}
      </p>
    );
  }
  const { title, author, games, sourceUrl } = answer.value;
  return (
    <div className="flex flex-col gap-1 rounded-md border border-border p-2">
      <p className="break-words font-medium">{title}</p>
      {author && (
        <p className="break-words text-muted-foreground">
          <Trans>By {author}</Trans>
        </p>
      )}
      {games.length > 0 && (
        <p className="break-words text-muted-foreground">{games.join(", ")}</p>
      )}
      <p className="break-all font-mono text-xs">{sourceUrl}</p>
    </div>
  );
}
