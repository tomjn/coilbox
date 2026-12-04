import { useSetting } from "@picoframe/frame";
import { getVersion } from "@tauri-apps/api/app";
import { useEffect } from "react";
import { useTrustedHubUrl } from "./config";
import { sendUsageReportIfDue, USAGE_REPORT_ENABLED_KEY } from "./usageReport";

/** How often to look whether the day has changed while Coilbox stays open. */
const CHECK_EVERY_MS = 60 * 60 * 1000;

/**
 * Sends the daily usage report (issue #5606) on start and, while the app stays
 * open, once the day turns over. It draws nothing, and sits in the topbar only
 * because that is mounted for as long as the app is. Nothing is sent while the
 * player's switch is off or the profile has switched the hub off.
 */
export default function UsageReportSender() {
  const [on] = useSetting<boolean>(USAGE_REPORT_ENABLED_KEY, true);
  const hubUrl = useTrustedHubUrl();
  useEffect(() => {
    if (!on || !hubUrl) return;
    let cancelled = false;
    const check = () => {
      void getVersion()
        .then((version) => {
          if (!cancelled) return sendUsageReportIfDue(hubUrl, version);
        })
        .catch(() => undefined);
    };
    check();
    const timer = setInterval(check, CHECK_EVERY_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [on, hubUrl]);
  return null;
}
