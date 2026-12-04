import { Trans, useLingui } from "@lingui/react/macro";
import { useSetting } from "@picoframe/frame";
import { SettingList, SettingRow } from "@/components/SettingRow";
import { Switch } from "@/components/ui/switch";
import { USAGE_REPORT_ENABLED_KEY } from "../../usageReport";

/**
 * The switch in Settings > Coilbox hub for the daily usage report (issue
 * #5606). On by default, and it says exactly what is sent.
 */
export function UsageReportControl() {
  const { t } = useLingui();
  const [on, setOn] = useSetting<boolean>(USAGE_REPORT_ENABLED_KEY, true);
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-sm font-semibold">
        <Trans>Usage report</Trans>
      </h2>
      <SettingList>
        <SettingRow
          id="hub-usage-report"
          label={t`Send an anonymous usage report once a day`}
          description={t`Sends only your Coilbox version, and whether this is the first report this week.`}
        >
          <Switch
            id="hub-usage-report"
            checked={on}
            onCheckedChange={setOn}
            aria-describedby="hub-usage-report-description"
          />
        </SettingRow>
      </SettingList>
    </section>
  );
}
