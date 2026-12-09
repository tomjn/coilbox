import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { ArrowUp, ExternalLink } from "lucide-react";
import { useState } from "react";
import { ErrorBanner } from "@/content/pages/components/states";
import { openExternal } from "@/home/navItem";
import { useHubUrl } from "@/hub/config";
import { SignedInOnly } from "@/hub/pages/components/SignedInOnly";
import { addSkinToHub } from "@/hub/skinListing";
import type { ListingResult } from "@/hub/widgetListing";

/**
 * The drawer behind a skin's "Show on the hub" button (issue #5805). The hub
 * reads the skin's details from the repo, so the repo is all that is sent.
 */
export function ShowSkinOnHub({ repo }: { repo: string }) {
  const hubUrl = useHubUrl();
  return (
    <SignedInOnly hubUrl={hubUrl}>
      {(problem) => <Send repo={repo} hubUrl={hubUrl} problem={problem} />}
    </SignedInOnly>
  );
}

function Send({
  repo,
  hubUrl,
  problem,
}: {
  repo: string;
  hubUrl: string;
  problem: string | null;
}) {
  const { t } = useLingui();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ListingResult | null>(null);

  const send = async () => {
    setBusy(true);
    setResult(null);
    setResult(await addSkinToHub(hubUrl, repo));
    setBusy(false);
  };
  const page = result?.page;

  return (
    <div className="flex min-h-0 flex-col gap-3 overflow-y-auto p-4">
      {problem && <p className="text-xs text-destructive">{problem}</p>}
      <p className="break-all font-mono text-xs">github.com/{repo}</p>
      {result?.ok ? (
        <p role="status" className="text-sm">
          <Trans>Added to the Coilbox hub.</Trans>
        </p>
      ) : (
        result && <ErrorBanner message={result.reason} />
      )}
      {page && (
        <>
          <p className="break-all text-xs text-muted-foreground">{page}</p>
          <Button variant="outline" onClick={() => openExternal(page)}>
            <ExternalLink className="mr-1.5 size-4" aria-hidden />{" "}
            <Trans>View on the hub</Trans>
          </Button>
        </>
      )}
      {!result?.ok && (
        <Button onClick={send} disabled={busy} aria-busy={busy}>
          <ArrowUp className="mr-1.5 size-4" aria-hidden />
          {busy ? t`Sending…` : t`Send to hub`}
        </Button>
      )}
    </div>
  );
}
