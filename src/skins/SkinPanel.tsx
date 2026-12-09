import { useLingui } from "@lingui/react/macro";
import { useTheme } from "@picoframe/frame";
import {
  type CSSProperties,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { useNavigate } from "react-router";
import { quitApp } from "../general/quit";
import { skinAssetUrl } from "../lib/assetUrl";
import { filePath, readSourceFile, skinFiles } from "../profile/fileSource";
import { activeSkinId } from "./activeSkin";
import {
  buildPanelDocument,
  panelLoading,
  readPanelMessage,
  themeMessage,
} from "./panelDocument";
import { panelsRun } from "./panelPlatform";

/**
 * One of the active skin's HTML files in a sandboxed frame (issue #5798). Draws
 * nothing without an installed skin, on a platform where panels are off, or for
 * a path outside the skin's folder.
 *
 * The frame is removed with the screen it is on, so a title screen stops
 * animating once the player has moved on.
 */
export default function SkinPanel({
  path,
  className,
  style,
}: {
  /** The HTML file's path in the skin's folder. */
  path: string;
  className?: string;
  style?: CSSProperties;
}) {
  const { t } = useLingui();
  const id = activeSkinId();
  const file = id === null ? null : filePath(skinFiles(id), path);
  const run = id !== null && file !== null && panelsRun();
  const loading = panelLoading();
  const [doc, setDoc] = useState<string | null>(null);
  const ref = useRef<HTMLIFrameElement>(null);
  const navigate = useNavigate();
  const { accent, base, resolved } = useTheme();

  useEffect(() => {
    if (!run || id === null || file === null || loading !== "srcdoc") return;
    let live = true;
    readSourceFile(skinFiles(id), file).then(({ text, ok }) => {
      if (!live) return;
      if (!ok)
        console.warn(
          `skins: the panel ${file} of skin ${id} could not be read`,
        );
      setDoc(ok ? buildPanelDocument(id, file, text) : null);
    });
    return () => {
      live = false;
    };
  }, [run, id, file, loading]);

  useEffect(() => {
    if (!run || id === null) return;
    const onMessage = (e: MessageEvent) => {
      // Only this frame's own window, which no other frame can stand in for.
      const own = ref.current?.contentWindow;
      if (!own || e.source !== own) return;
      const request = readPanelMessage(id, e.data);
      if (!request) {
        console.warn("skins: ignored a message from a panel", e.data);
        return;
      }
      if (request.kind === "quit") quitApp();
      else navigate(request.to);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [run, id, navigate]);

  const sendTheme = useCallback(() => {
    const style = getComputedStyle(document.documentElement);
    // A sandboxed frame has no origin of its own, so "*" is the only target.
    ref.current?.contentWindow?.postMessage(
      themeMessage(resolved, (name) => style.getPropertyValue(name)),
      "*",
    );
  }, [resolved]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the theme axes are the trigger. The new variables can be read one frame after any of them moves, as in useThemeColor.
  useEffect(() => {
    if (!run) return;
    const raf = requestAnimationFrame(sendTheme);
    return () => cancelAnimationFrame(raf);
  }, [run, sendTheme, accent, base]);

  if (!run || id === null || file === null) return null;
  if (loading === "srcdoc" && doc === null) return null;
  return (
    <iframe
      ref={ref}
      title={t`Skin panel`}
      sandbox="allow-scripts"
      className={className}
      style={{ border: 0, display: "block", ...style }}
      onLoad={sendTheme}
      {...(loading === "srcdoc"
        ? { srcDoc: doc ?? "" }
        : { src: skinAssetUrl(id, file) })}
    />
  );
}
