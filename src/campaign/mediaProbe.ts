import { useEffect, useState } from "react";
import { mediaKind } from "../lib/assetUrl";
import { playableMediaUrl } from "../lib/mediaStream";
import type { ImageRef } from "./model";
import { useCampaignMedia } from "./panorama";

/**
 * Whether a picture or video at `src` failed to load. A panorama is drawn as a
 * CSS background, which reports nothing when it fails, so the file is loaded a
 * second time here to find out. False while it loads and once it has.
 */
export function useMediaFailed(src: string | undefined): boolean {
  const [failedSrc, setFailedSrc] = useState<string>();
  useEffect(() => {
    if (!src) return;
    let off = false;
    const fail = () => {
      if (!off) setFailedSrc(src);
    };
    const el =
      mediaKind(src) === "video"
        ? document.createElement("video")
        : new window.Image();
    if (el instanceof HTMLVideoElement) {
      el.preload = "metadata";
      el.muted = true;
    }
    el.onerror = fail;
    el.src = el instanceof HTMLVideoElement ? playableMediaUrl(src) : src;
    return () => {
      off = true;
      el.onerror = null;
    };
  }, [src]);
  return !!src && failedSrc === src;
}

/** Whether a campaign's picture or video could not be read or loaded. */
export function useCampaignMediaFailed(
  campaignId: string,
  ref: ImageRef | undefined,
): boolean {
  const { src, failed } = useCampaignMedia(campaignId, ref);
  const broken = useMediaFailed(src);
  return !!ref && (failed || broken);
}
