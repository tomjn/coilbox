/**
 * Which texture a unit imported from somebody else's model draws with.
 *
 * Not an atlas. A parts unit samples a sheet every part is mapped into, so
 * switching between atlases is safe by construction. An imported model's UVs
 * were hand authored onto one particular image, and this is a pointer to which
 * image that is.
 *
 * Changing it swaps the texture and nothing else. The geometry and its UVs are
 * untouched, and whether the new image suits them is the user's call to make
 * and to undo. There is deliberately no remapping here, no warning, and no
 * check that the new texture "matches": coilbox is not a UV mapping tool.
 *
 * Refresh is the button that gets used. The everyday case is not switching
 * texture, it is the same file being edited in Photoshop or GIMP and the model
 * needing to show the new version. It re-reads the file the texture came from,
 * and because the store is keyed by content the new bytes land on a new key, so
 * the webview has nothing stale behind the old URL. Nothing else moves: the
 * geometry, the camera and the selection are all left where they were.
 *
 * A unit out of a packed game or map has no such file. The import unpacked its
 * texture out of the archive to read it, and an archive holds no path to hand
 * back, so there is nothing to re-read and Refresh is off until a file is
 * chosen (#1903).
 *
 * While the unit is open, the files its textures came from are watched
 * (`lego_texture_watch`, #3225). When one is edited and the editor has finished
 * writing it, an offer to reload appears. Nothing reloads without being asked:
 * accepting the offer does what Refresh does, and Refresh stays for anyone who
 * dismissed it. A texture with no source file has nothing to watch.
 *
 * Refresh is also the fix for a unit imported before issue #1909, whose stored
 * texture had its team-colour mask cut out of it on the way in. Nothing here
 * refreshes such a unit on its own: rewriting somebody's document the moment
 * they open it is a bigger promise than a button, and it is a promise this
 * cannot keep for the units that came out of a packed archive anyway. So it says
 * what happened and leaves the click to the user (#1912). See `textureMask.ts`.
 */

import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { listen } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import { RefreshCw, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { describeError } from "@/i18n/uiError";
import { legoTextureUrl } from "@/lib/assetUrl";
import { TEAM_COLOUR } from "@/lib/springTexture";
import { textureHasAlpha } from "@/lib/textureAlpha";
import { readTexturePixels } from "@/lib/texturePixels";
import {
  forceOpaqueInto,
  hexToRgb,
  mixTeamColourInto,
} from "@/lib/textureTeamColour";
import {
  LEGO_TEXTURE_CHANGED_EVENT,
  legoTextureImport,
  legoTexturePng,
  legoTextureWatch,
} from "../../bindings";
import type { LegoImported, LegoTexture } from "../../model";
import { maskLoss, maskLossNote } from "../../textureMask";

/** Which of the two textures a control is about. */
type Slot = "texture" | "texture2";

/** What the Texture tab needs to show and change the two texture files. */
export interface TextureFiles {
  busy: Slot | null;
  problem: string | null;
  /** Something wrong with the stored colour texture itself. */
  note: string | null;
  /** The texture files edited elsewhere since they were last read. */
  offers: { slot: Slot; title: string }[];
  choose: (slot: Slot) => Promise<void>;
  refresh: (slot: Slot) => Promise<void>;
  forget: (path: string) => void;
}

export function useTextureFiles(
  imported: LegoImported,
  onChange: (change: Partial<LegoImported>) => void,
): TextureFiles {
  const { t } = useLingui();
  const [busy, setBusy] = useState<Slot | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const { changed, forget } = useChangedSources(
    imported.texture?.source,
    imported.texture2?.source,
  );
  const note = maskLossNote(maskLoss(imported.texture, useAlpha(imported)));

  /** Put a file in the store and point the unit at it. */
  async function take(slot: Slot, path: string, invertAlpha?: true) {
    setBusy(slot);
    setProblem(null);
    try {
      const stored = await legoTextureImport({
        path,
        ...(invertAlpha ? { invertAlpha } : {}),
      });
      const texture: LegoTexture = {
        key: stored.key,
        name: stored.name,
        source: path,
        ...(invertAlpha ? { invertAlpha } : {}),
      };
      onChange(
        slot === "texture"
          ? { texture, missingTexture: undefined }
          : { texture2: texture, missingTexture2: undefined },
      );
      forget(path);
    } catch (error) {
      setProblem(describeError(error));
    } finally {
      setBusy(null);
    }
  }

  async function choose(slot: Slot) {
    const picked = await open({
      multiple: false,
      title: slot === "texture" ? t`Choose a texture` : t`Choose a shading map`,
      filters: [
        {
          name: t`Texture`,
          extensions: ["dds", "png", "tga", "bmp", "jpg", "jpeg"],
        },
      ],
    });
    if (typeof picked === "string") await take(slot, picked);
  }

  /** Re-read the file this texture came from, in case it has been edited. */
  async function refresh(slot: Slot) {
    const texture = slot === "texture" ? imported.texture : imported.texture2;
    const source = texture?.source;
    if (!source) {
      setProblem(
        t`This texture has no file to re-read. Choose one, and refresh will pick up edits to it after that.`,
      );
      return;
    }
    await take(slot, source, texture.invertAlpha);
  }

  const offers: { slot: Slot; title: string }[] = [];
  if (imported.texture?.source && changed.includes(imported.texture.source))
    offers.push({ slot: "texture", title: t`The texture file has changed.` });
  if (imported.texture2?.source && changed.includes(imported.texture2.source))
    offers.push({
      slot: "texture2",
      title: t`The shading map file has changed.`,
    });

  return { busy, problem, note, offers, choose, refresh, forget };
}

/** An offer to reload each texture file edited elsewhere. */
export function TextureFileOffers({
  imported,
  files,
}: {
  imported: LegoImported;
  files: TextureFiles;
}) {
  return files.offers.map(({ slot, title }) => {
    const source = (slot === "texture" ? imported.texture : imported.texture2)
      ?.source;
    return (
      <div
        key={slot}
        role="status"
        className="flex items-center justify-between gap-2 rounded-md border border-amber-500/40 bg-background/90 px-2 py-1 text-xs"
      >
        <span>{title}</span>
        <span className="flex shrink-0 gap-1">
          <Button
            size="sm"
            variant="outline"
            disabled={files.busy !== null}
            onClick={() => void files.refresh(slot)}
          >
            <Trans>Reload</Trans>
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              if (source) files.forget(source);
            }}
          >
            <Trans>Dismiss</Trans>
          </Button>
        </span>
      </div>
    );
  });
}

/**
 * Which of the unit's texture files have been edited since the user last
 * reloaded or dismissed them, as the paths the backend was told to watch.
 *
 * Watches exactly the sources it is given, so a unit with none watches nothing,
 * and a texture changed to another file stops watching the old one. The watch
 * ends with the component.
 */
function useChangedSources(...sources: (string | undefined)[]): {
  changed: string[];
  forget: (path: string) => void;
} {
  const [changed, setChanged] = useState<string[]>([]);
  const paths = sources.filter((p): p is string => !!p);
  const key = paths.join("\n");

  useEffect(() => {
    const watching = key === "" ? [] : key.split("\n");
    // An offer for a file the unit no longer uses is not an offer.
    setChanged((prev) => prev.filter((p) => watching.includes(p)));
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    // A watch that cannot start leaves Refresh, which does not depend on it.
    listen<{ path: string }>(LEGO_TEXTURE_CHANGED_EVENT, (event) => {
      const { path } = event.payload;
      setChanged((prev) => (prev.includes(path) ? prev : [...prev, path]));
    })
      .then((fn) => {
        if (cancelled) fn();
        else unlisten = fn;
      })
      .catch(() => {});
    legoTextureWatch({ paths: watching }).catch(() => {});
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [key]);

  useEffect(
    () => () => {
      legoTextureWatch({ paths: [] }).catch(() => {});
    },
    [],
  );

  return {
    changed,
    forget: (path) => setChanged((prev) => prev.filter((p) => p !== path)),
  };
}

/**
 * Whether the stored file this unit is painted with carries an alpha channel.
 *
 * Keyed on the store key, so refreshing a texture asks again about the new bytes
 * and nothing asks twice about the same ones. 128 bytes over a range request,
 * which is what makes it cheap enough to do on every open: see `textureAlpha.ts`.
 */
function useAlpha(imported: LegoImported): boolean | undefined {
  const key = imported.texture?.key;
  const [alpha, setAlpha] = useState<boolean | undefined>(undefined);

  useEffect(() => {
    if (!key) {
      setAlpha(undefined);
      return;
    }
    let live = true;
    void textureHasAlpha(legoTextureUrl(key)).then((has) => {
      if (live) setAlpha(has);
    });
    return () => {
      live = false;
    };
  }, [key]);

  return alpha;
}

/** One of the two textures: what it is, where it came from, and what to do.
 *  Its heading and its explanation are the Texture tab's. */
export function TextureSlot({
  texture,
  missing,
  note,
  busy,
  previewTeamColour,
  onChoose,
  onRefresh,
}: {
  texture: LegoTexture | undefined;
  missing: string | undefined;
  /** Something wrong with the stored file itself, as against with finding it. */
  note?: string | null;
  busy: boolean;
  /** Whether the engine reads this texture's alpha as a team-colour mask, so
   *  its preview should mix that colour in the way the 3D viewport does,
   *  rather than draw the file as-is (the shading map). */
  previewTeamColour: boolean;
  onChoose: () => void;
  onRefresh: () => void;
}) {
  const { t } = useLingui();
  const source = texture?.source;
  const missingName = missing ?? "";
  return (
    <div className="flex flex-col gap-2">
      {texture ? (
        <>
          <TexturePreview
            textureKey={texture.key}
            teamColour={previewTeamColour}
          />
          <code className="break-all text-xs">{texture.name}</code>
          {texture.source ? (
            <p className="break-all text-xs text-muted-foreground">
              <Trans>from {source}</Trans>
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">
              <Trans>No file to re-read</Trans>
            </p>
          )}
        </>
      ) : (
        <p className="text-xs text-muted-foreground">
          {missing
            ? t`The model names ${missingName}, and no such file was found beside it.`
            : t`The model names none.`}
        </p>
      )}
      {note ? (
        <p className="flex gap-1.5 text-xs text-amber-600 dark:text-amber-500">
          <TriangleAlert size={14} aria-hidden className="mt-0.5 shrink-0" />
          <span>{note}</span>
        </p>
      ) : null}
      <div className="flex items-center gap-2">
        <Button variant="outline" size="sm" disabled={busy} onClick={onChoose}>
          {texture ? t`Change` : t`Choose`}
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={busy || !texture?.source}
          onClick={onRefresh}
        >
          <RefreshCw size={14} /> <Trans>Refresh</Trans>
        </Button>
      </div>
    </div>
  );
}

/** The internal canvas resolution a preview is drawn at, in pixels on its
 *  longer side. A shared unit atlas is 8192 square; the preview only ever
 *  needs to look small, so it is downscaled once here rather than costing a
 *  full-resolution `getImageData` on every open. */
const PREVIEW_MAX = 128;

/**
 * A texture, drawn small.
 *
 * A browser image cannot be made from a `.dds`, so one is read through the PNG
 * Rust decodes it to. That decode turns nothing over, so it shows the same way
 * up as the full size view does.
 *
 * Read through `readTexturePixels` rather than a plain `<img>` or a 2D
 * canvas's own `getImageData`, both of which hand back *premultiplied*
 * alpha: an alpha-0 pixel comes back as rgb 0, whatever colour the file
 * actually stored there. Spring's team-colour mask is alpha-0 over most of a
 * texture, so that path turned most of a unit's own colour black before the
 * mix in `textureTeamColour.ts` ever ran. `readTexturePixels` reads the file
 * unpremultiplied over WebGL instead, so the mix sees the real colour.
 *
 * Once mixed, the pixels are opaque (both mixers force alpha to 255), so
 * they are safe to hand to an ordinary 2D canvas from there: only the read
 * back of a still-transparent pixel is where premultiplication bites.
 */
function TexturePreview({
  textureKey,
  teamColour,
}: {
  textureKey: string;
  /** Whether to mix in the builder's team colour the way the 3D viewport
   *  does, or just force the image opaque (the shading map). */
  teamColour: boolean;
}) {
  const { t } = useLingui();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");

  useEffect(() => {
    let live = true;
    setState("loading");
    const url = /\.dds$/i.test(textureKey)
      ? legoTexturePng({ key: textureKey }).then(({ dataUrl }) => dataUrl)
      : Promise.resolve(legoTextureUrl(textureKey));
    url
      .then(readTexturePixels)
      .then(({ width, height, data }) => {
        if (!live) return;
        const canvas = canvasRef.current;
        const context = canvas?.getContext("2d");
        if (!canvas || !context) {
          setState("error");
          return;
        }
        if (teamColour) mixTeamColourInto(data, hexToRgb(TEAM_COLOUR));
        else forceOpaqueInto(data);

        // Full resolution first, opaque throughout, then downscaled by an
        // ordinary drawImage: safe now that there is no alpha left for it to
        // premultiply away.
        const full = document.createElement("canvas");
        full.width = width;
        full.height = height;
        full
          .getContext("2d")
          ?.putImageData(new ImageData(data, width, height), 0, 0);

        const scale = Math.min(1, PREVIEW_MAX / Math.max(width, height));
        canvas.width = Math.max(1, Math.round(width * scale));
        canvas.height = Math.max(1, Math.round(height * scale));
        context.drawImage(full, 0, 0, canvas.width, canvas.height);
        setState("ready");
      })
      .catch(() => {
        if (live) setState("error");
      });
    return () => {
      live = false;
    };
  }, [textureKey, teamColour]);

  if (state === "error")
    return (
      <p className="text-xs text-muted-foreground">
        <Trans>Coilbox cannot draw a preview of this texture.</Trans>
      </p>
    );

  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label={
        teamColour
          ? t`Preview of the texture, with its team-colour areas shown in the builder's own colour`
          : t`Preview of the shading map`
      }
      aria-busy={state === "loading"}
      className="h-32 w-full rounded border border-border/50 bg-muted object-contain"
      style={{ imageRendering: "pixelated" }}
    />
  );
}
