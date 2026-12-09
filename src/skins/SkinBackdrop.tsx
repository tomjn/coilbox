import { getProfile } from "../profile/profile";
import { activeSkinId } from "./activeSkin";
import { panelsRun } from "./panelPlatform";
import SkinPanel from "./SkinPanel";

/**
 * The active skin's `backdrop` panel, across the whole window behind the app
 * (issue #5799). It takes no clicks and no keyboard focus. `index.css` stops
 * `<body>` painting over it, so only the app's own surfaces cover it.
 */
export default function SkinBackdrop() {
  const path = getProfile().backdrop?.panel;
  if (typeof path !== "string" || activeSkinId() === null || !panelsRun())
    return null;
  return (
    <div
      data-skin-backdrop
      inert
      className="pointer-events-none fixed inset-0 -z-10"
    >
      <SkinPanel path={path} className="h-full w-full" />
    </div>
  );
}
