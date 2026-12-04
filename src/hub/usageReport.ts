/**
 * The anonymous daily usage report (issue #5606), so the hub can count how many
 * people use Coilbox and on which versions. It carries the app version and
 * whether this is the first report this week, and nothing else: no account, no
 * token and no identifier.
 *
 * The hub keeps no identifiers, so it cannot tell two reports from one install
 * apart. Coilbox sends at most one a day per version, and marks the first of each
 * ISO week, so the hub can count daily and weekly users. A new version counts as
 * a new person for that day and week.
 *
 * Days and weeks are the player's local ones. The record of the last report is
 * kept in settings under {@link USAGE_REPORT_LAST_KEY}, and is written only once
 * the hub has answered with success.
 */

import {
  readStoredSettingIfInstalled,
  writeStoredSetting,
} from "@/lib/storedSetting";
import { DEFAULT_HUB_URL, LEGACY_HUB_ORIGIN } from "./config";

/** The player's switch, on by default. */
export const USAGE_REPORT_ENABLED_KEY = "hub.usageReport.enabled";

/** The last report the hub accepted. Nothing renders from it. */
export const USAGE_REPORT_LAST_KEY = "hub.usageReport.last";

/** The last report the hub accepted, in the player's local calendar. */
export interface UsageReportRecord {
  version: string;
  /** `YYYY-MM-DD`. */
  day: string;
  /** ISO week, `YYYY-Www`. */
  week: string;
}

function pad(n: number, width = 2): string {
  return String(n).padStart(width, "0");
}

/** The local calendar day of `now`, as `YYYY-MM-DD`. */
export function localDay(now: Date): string {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/**
 * The ISO week the local day of `now` falls in, as `YYYY-Www`. Weeks start on
 * Monday, and week 1 is the one holding the year's first Thursday, so the year
 * here can differ from the calendar year at either end of it.
 */
export function isoWeek(now: Date): string {
  // The local date's own numbers, laid out in UTC so no clock change moves a day.
  const mondayBased = (now.getDay() + 6) % 7;
  const thursday = new Date(
    Date.UTC(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() + 3 - mondayBased,
    ),
  );
  const year = thursday.getUTCFullYear();
  const dayOfYear = (thursday.getTime() - Date.UTC(year, 0, 1)) / 86_400_000;
  return `${year}-W${pad(Math.floor(dayOfYear / 7) + 1)}`;
}

/**
 * The version as the hub wants it, `1.35.0`, or null when this build should
 * send nothing. A dev build is `0.0.0`. A release cut as `1.36` is padded to
 * `1.36.0`. Anything else is not a release.
 */
export function reportableVersion(version: string): string | null {
  const v = version.trim();
  if (/^\d+\.\d+$/.test(v)) return `${v}.0`;
  if (!/^\d+\.\d+\.\d+$/.test(v)) return null;
  return v === "0.0.0" ? null : v;
}

/**
 * Whether a report is due for `version` at `now`, given the last one the hub
 * accepted, and if so whether it is the first this ISO week. Null means none is
 * due: one for this version was already sent today. A different version is
 * treated as if nothing had been sent.
 */
export function usageReportDue(
  last: UsageReportRecord | null,
  version: string,
  now: Date,
): { firstThisWeek: boolean } | null {
  if (!last || last.version !== version) return { firstThisWeek: true };
  if (last.day === localDay(now)) return null;
  return { firstThisWeek: last.week !== isoWeek(now) };
}

/**
 * Where to send the report. Same prefix handling as the download count. A hub
 * address still set to the hub's old Vercel address is sent to the hub itself,
 * because everything through Vercel arrives from Vercel's addresses and would
 * share one rate limit.
 */
export function usageReportUrl(base: string): string {
  let hub = base;
  try {
    // By host, so `http://` or a port still counts as the old address.
    const legacyHost = new URL(LEGACY_HUB_ORIGIN).hostname;
    if (new URL(base).hostname === legacyHost) hub = DEFAULT_HUB_URL;
  } catch {
    // Not a URL, so the fetch fails like any other bad address.
  }
  return `${hub.replace(/\/+$/, "")}/api/v1/usage`;
}

/**
 * The day this session last tried to send, whatever came of it, so a failed
 * report is not tried again until tomorrow or the next start.
 */
let triedDay: string | null = null;

/** Forget the attempt above. For tests. */
export function resetUsageReportAttempt(): void {
  triedDay = null;
}

/**
 * Send the report if one is due, and record it once the hub accepts it. Never
 * throws and never says anything to the player: a hub that is down, refuses the
 * report or does not know the route yet is the same as no report.
 */
export async function sendUsageReportIfDue(
  base: string,
  appVersion: string,
  now: Date = new Date(),
): Promise<void> {
  try {
    const version = reportableVersion(appVersion);
    if (!version) return;
    const day = localDay(now);
    if (triedDay === day) return;
    const last = readStoredSettingIfInstalled<UsageReportRecord | null>(
      USAGE_REPORT_LAST_KEY,
      null,
    );
    const due = usageReportDue(last, version, now);
    if (!due) return;
    triedDay = day;
    const res = await fetch(usageReportUrl(base), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ version, first_this_week: due.firstThisWeek }),
    });
    if (!res.ok) return;
    writeStoredSetting<UsageReportRecord>(USAGE_REPORT_LAST_KEY, {
      version,
      day,
      week: isoWeek(now),
    });
  } catch {
    // A report must never affect anything else.
  }
}
