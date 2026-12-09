import { msg } from "@lingui/core/macro";
import type { FramePlugin } from "@picoframe/plugin-sdk";
import { Brush } from "lucide-react";
import {
  createElement,
  Fragment,
  type ReactNode,
  useSyncExternalStore,
} from "react";
import { lazyText } from "../i18n/pluginText";
import { getActiveSkin, subscribeActiveSkin } from "./activeSkin";
import { useSkinsOffered } from "./offer";
import SkinBackdrop from "./SkinBackdrop";
import SkinsSettings from "./SkinsSettings";

/** On a distribution the section shows only once there is something to choose. */
function useSkinsSectionVisible(): boolean {
  const { problem } = useSyncExternalStore(subscribeActiveSkin, getActiveSkin);
  return useSkinsOffered(problem !== null);
}

/**
 * The skins plugin: the "Skins" settings section (`/settings/skins`), and the
 * skin's backdrop, drawn from the Provider so it stays loaded across screens. The trial
 * bar is drawn by `main.tsx`, outside the frame. Pair it with the
 * `tauri-plugin-coilbox-skins` crate (ACL id `coilbox-skins`).
 *
 * Top level, so hiding a group cannot take it along. A skin cannot hide it
 * either: `readSkin` drops `skins` from a skin's `hideSettings`.
 *
 * The settings Component is imported eagerly (not lazy): the frame settings page
 * renders it directly without a Suspense boundary, so React.lazy can't be used.
 */
const skinsPlugin: FramePlugin = {
  id: "skins",
  version: "0.0.0",
  routes: [],
  Provider: ({ children }: { children: ReactNode }) =>
    createElement(Fragment, null, createElement(SkinBackdrop), children),
  settings: [
    {
      id: "skins",
      title: lazyText(msg`Skins`),
      // After Appearance, which the frame places at 10.
      order: 15,
      icon: Brush,
      Component: SkinsSettings,
      useVisible: useSkinsSectionVisible,
    },
  ],
};

export default skinsPlugin;
