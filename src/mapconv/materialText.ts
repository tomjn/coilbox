import { t } from "@lingui/core/macro";
import type { Material } from "./mapDoc";
import { isMaterialKind } from "./materialEdits";

/** What the author sees a material called. */
export function materialName({ id, name, builtIn }: Material): string {
  if (name !== undefined) return name;
  if (builtIn === undefined || !isMaterialKind(builtIn)) return builtIn ?? id;
  switch (builtIn) {
    case "grass":
      return t({ message: "Grass", context: "ground texture" });
    case "dryGrass":
      return t({ message: "Dry grass", context: "ground texture" });
    case "soil":
      return t({ message: "Soil", context: "ground texture" });
    case "sand":
      return t({ message: "Sand", context: "ground texture" });
    case "rock":
      return t({ message: "Rock", context: "ground texture" });
    case "snow":
      return t({ message: "Snow", context: "ground texture" });
    case "seabed":
      return t({ message: "Sea bed", context: "ground texture" });
    case "metal":
      return t({ message: "Metal", context: "ground texture" });
    case "metalRibs":
      return t({ message: "Ribbed metal", context: "ground texture" });
  }
}
