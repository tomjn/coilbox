import { Trans } from "@lingui/react/macro";
import { Button, buttonVariants } from "@picoframe/frame";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Bug, ExternalLink, Scale, Star } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { formatCompact, formatNumber } from "@/lib/format";
import { API_URL, ISSUE_URL, REPO_URL } from "../errorReport";

/** Compact star count: 1234 -> "1.2K" under en, below 1000 shown as-is. */
function formatStars(n: number): string {
  return n >= 1000
    ? formatCompact(n, { maximumFractionDigits: 1 })
    : formatNumber(n);
}

/**
 * The "About Coilbox" block on the General settings page: links out to the
 * GitHub repo, the new-issue chooser, and a Star button that shows the live
 * star count, and to the licences page. The count is a best-effort anonymous fetch of the public GitHub
 * API on mount; if it fails or is rate-limited (60 req/hr/IP unauthenticated)
 * the button silently falls back to a plain "Star on GitHub". Every other link opens
 * in the system browser via the Tauri opener.
 */
export function AboutCoilbox() {
  const [stars, setStars] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(API_URL)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("bad status"))))
      .then((data) => {
        if (!cancelled && typeof data?.stargazers_count === "number") {
          setStars(data.stargazers_count);
        }
      })
      .catch(() => {
        // Offline / rate-limited: keep the plain Star button, no count.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-sm font-semibold">
        <Trans>About Coilbox</Trans>
      </h2>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="outline"
          className="gap-1.5"
          onClick={() => openUrl(REPO_URL).catch(() => {})}
        >
          <ExternalLink className="size-4" /> <Trans>Coilbox on GitHub</Trans>
        </Button>
        <Button
          size="sm"
          variant="outline"
          className="gap-1.5"
          onClick={() => openUrl(ISSUE_URL).catch(() => {})}
        >
          <Bug className="size-4" /> <Trans>Report an issue</Trans>
        </Button>
        <Button
          size="sm"
          variant="outline"
          className="gap-1.5"
          onClick={() => openUrl(REPO_URL).catch(() => {})}
        >
          <Star className="size-4" /> <Trans>Star on GitHub</Trans>
          {stars !== null && (
            <span className="text-muted-foreground">
              · {formatStars(stars)}
            </span>
          )}
        </Button>
        <Link
          to="/licences"
          className={buttonVariants({ variant: "outline", size: "sm" })}
        >
          <Scale className="size-4" /> <Trans>Open source licences</Trans>
        </Link>
      </div>
    </section>
  );
}
