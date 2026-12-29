import { t } from "@lingui/core/macro";
import type { KeptRule } from "../../mapDoc";

/** What the author sees a rule of Automatic ground called, or those of Automatic features. */
export function ruleName(rule: KeptRule): string {
  switch (rule) {
    case "slopes":
      return t({ message: "Slopes", context: "rule for the ground" });
    case "shore":
      return t({ message: "Shore", context: "rule for the ground" });
    case "seaBed":
      return t({ message: "Sea bed", context: "rule for the ground" });
    case "features":
      return t`Features`;
  }
}
