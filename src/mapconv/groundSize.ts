import { t } from "@lingui/core/macro";
import { formatNumber } from "@/lib/format";

/**
 * `mapcompile` holds the ground picture as RGBA and fails at 2^32 bytes of it,
 * which is this many pixels (issue #6533). `project.rs` refuses the same size.
 */
export const TOO_MANY_PIXELS = 2 ** 30;

/** The memory in GB that `mapcompile` holds a ground picture in, at four bytes a pixel. */
export const compileGigabytes = (width: number, height: number): number =>
  (width * height * 4) / 1e9;

/** Whether a ground picture this many pixels a side is too large to compile. */
export function tooLargeToCompile(width: number, height: number): boolean {
  return width * height >= TOO_MANY_PIXELS;
}

export function tooLargeText(width: number, height: number): string {
  const most = formatNumber(TOO_MANY_PIXELS);
  return t`The ground picture is ${width} × ${height}px, which is too large to compile. It must have fewer than ${most} pixels.`;
}
