import { useLingui } from "@lingui/react/macro";
import { ErrorBanner } from "../../../content/pages/components/states";

/**
 * Shown by the campaign pages in place of anything that reads progress, so a
 * file that cannot be read is not shown as a campaign nobody has played
 * (issue #6207).
 */
export function ProgressUnreadable({ error }: { error: string }) {
  const { t } = useLingui();
  return (
    <ErrorBanner
      message={t`Campaign progress could not be read. Campaigns are not shown. ${error}`}
    />
  );
}
