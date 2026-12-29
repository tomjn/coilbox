import { t } from "@lingui/core/macro";
import type { RuleName } from "../../mapDoc";

/** What the author sees a rule of Automatic ground called. */
export function ruleName(rule: RuleName): string {
  switch (rule) {
    case "slopes":
      return t({ message: "Slopes", context: "rule for the ground" });
    case "shore":
      return t({ message: "Shore", context: "rule for the ground" });
    case "seaBed":
      return t({ message: "Sea bed", context: "rule for the ground" });
  }
}
