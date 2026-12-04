import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  installSettingsStorage,
  memorySettingsStorage,
  readStoredSetting,
} from "@/lib/storedSetting";
import {
  isoWeek,
  localDay,
  reportableVersion,
  resetUsageReportAttempt,
  sendUsageReportIfDue,
  USAGE_REPORT_LAST_KEY,
  type UsageReportRecord,
  usageReportDue,
  usageReportUrl,
} from "./usageReport";

const HUB = "https://hub.test";
// Local times, so the tests hold in any time zone. 2026-12-02 is a Wednesday.
const wed = new Date(2026, 11, 2, 9, 0);
const wedLate = new Date(2026, 11, 2, 23, 30);
const thu = new Date(2026, 11, 3, 0, 15);
const nextMon = new Date(2026, 11, 7, 12, 0);

describe("localDay and isoWeek", () => {
  it("reads the local calendar", () => {
    expect(localDay(wed)).toBe("2026-12-02");
    expect(isoWeek(wed)).toBe("2026-W49");
    expect(isoWeek(new Date(2026, 11, 6))).toBe("2026-W49"); // Sunday
    expect(isoWeek(nextMon)).toBe("2026-W50");
  });

  it("puts days at the turn of the year in the right ISO year", () => {
    // 2027-01-01 is a Friday, so it belongs to the last week of 2026.
    expect(isoWeek(new Date(2027, 0, 1))).toBe("2026-W53");
    expect(isoWeek(new Date(2027, 0, 4))).toBe("2027-W01");
    // 2024-12-30 is a Monday in week 1 of 2025.
    expect(isoWeek(new Date(2024, 11, 30))).toBe("2025-W01");
  });
});

describe("reportableVersion", () => {
  it("sends nothing from a dev build or a version that is not a release", () => {
    expect(reportableVersion("0.0.0")).toBeNull();
    expect(reportableVersion("1.35.0-beta")).toBeNull();
    expect(reportableVersion("")).toBeNull();
  });

  it("passes a release through and pads a two part one", () => {
    expect(reportableVersion("1.35.0")).toBe("1.35.0");
    expect(reportableVersion("1.36")).toBe("1.36.0");
  });
});

describe("usageReportDue", () => {
  const sentWed: UsageReportRecord = {
    version: "1.35.0",
    day: "2026-12-02",
    week: "2026-W49",
  };

  it("is due and first this week when nothing was ever sent", () => {
    expect(usageReportDue(null, "1.35.0", wed)).toEqual({
      firstThisWeek: true,
    });
  });

  it("is not due again the same day", () => {
    expect(usageReportDue(sentWed, "1.35.0", wedLate)).toBeNull();
  });

  it("is due the next day in the same week, not first this week", () => {
    expect(usageReportDue(sentWed, "1.35.0", thu)).toEqual({
      firstThisWeek: false,
    });
  });

  it("is first this week once the ISO week turns over", () => {
    expect(usageReportDue(sentWed, "1.35.0", nextMon)).toEqual({
      firstThisWeek: true,
    });
  });

  it("treats a new version as if nothing was sent", () => {
    expect(usageReportDue(sentWed, "1.36.0", wedLate)).toEqual({
      firstThisWeek: true,
    });
  });
});

describe("sendUsageReportIfDue", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    installSettingsStorage(memorySettingsStorage());
    resetUsageReportAttempt();
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    installSettingsStorage(null);
  });

  const bodies = () =>
    fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body as string));

  it("sends one report on first start and no more that day", async () => {
    await sendUsageReportIfDue(HUB, "1.35.0", wed);
    await sendUsageReportIfDue(HUB, "1.35.0", wedLate);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe(`${HUB}/api/v1/usage`);
    expect(fetchMock.mock.calls[0][1].method).toBe("POST");
    expect(bodies()).toEqual([{ version: "1.35.0", first_this_week: true }]);
  });

  it("sends the next day with first_this_week false", async () => {
    await sendUsageReportIfDue(HUB, "1.35.0", wed);
    await sendUsageReportIfDue(HUB, "1.35.0", thu);
    expect(bodies()).toEqual([
      { version: "1.35.0", first_this_week: true },
      { version: "1.35.0", first_this_week: false },
    ]);
  });

  it("sends again the same day after an upgrade", async () => {
    await sendUsageReportIfDue(HUB, "1.35.0", wed);
    resetUsageReportAttempt(); // An upgrade restarts the app.
    await sendUsageReportIfDue(HUB, "1.36.0", wedLate);
    expect(bodies()).toEqual([
      { version: "1.35.0", first_this_week: true },
      { version: "1.36.0", first_this_week: true },
    ]);
  });

  it("sends nothing from a dev build", async () => {
    await sendUsageReportIfDue(HUB, "0.0.0", wed);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("records nothing and does not retry that day when the hub refuses", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 404 }));
    await sendUsageReportIfDue(HUB, "1.35.0", wed);
    await sendUsageReportIfDue(HUB, "1.35.0", wedLate);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(readStoredSetting(USAGE_REPORT_LAST_KEY, null)).toBeNull();

    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    await sendUsageReportIfDue(HUB, "1.35.0", thu);
    // Nothing was recorded, so the next day's report is still the week's first.
    expect(bodies()[1]).toEqual({ version: "1.35.0", first_this_week: true });
  });

  it("never throws when the network fails", async () => {
    fetchMock.mockRejectedValue(new TypeError("offline"));
    await expect(
      sendUsageReportIfDue(HUB, "1.35.0", wed),
    ).resolves.toBeUndefined();
    expect(readStoredSetting(USAGE_REPORT_LAST_KEY, null)).toBeNull();
  });

  it("sends to the hub itself, never its old Vercel address", () => {
    for (const old of [
      "https://coilbox-hub.vercel.app/",
      "http://coilbox-hub.vercel.app",
      "https://coilbox-hub.vercel.app:443/hub",
    ]) {
      expect(usageReportUrl(old)).toBe("https://hub.coilbox.org/api/v1/usage");
    }
  });

  it("builds the address under a prefixed hub", () => {
    expect(usageReportUrl("https://hub.test/sub/")).toBe(
      "https://hub.test/sub/api/v1/usage",
    );
  });
});
