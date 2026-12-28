import { Input } from "@picoframe/frame";
import { useState } from "react";

/** The fewest places a battle can have. */
const MIN = 2;

/**
 * The Max players box. It shows what was typed until the host leaves it or
 * presses Enter, so 16 can be typed one digit at a time. `onChange` always gets
 * a number the battle can use.
 */
export function MaxPlayersInput({
  value,
  max = 32,
  onChange,
}: {
  value: number;
  max?: number;
  onChange: (maxPlayers: number) => void;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <Input
      type="number"
      min={MIN}
      max={max}
      value={typed ?? value}
      onChange={(e) => {
        setTyped(e.target.value);
        onChange(
          Math.max(MIN, Math.min(max, Math.trunc(Number(e.target.value)))),
        );
      }}
      onBlur={() => setTyped(null)}
      onKeyDown={(e) => {
        if (e.key === "Enter") setTyped(null);
      }}
    />
  );
}
