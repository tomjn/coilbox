/**
 * One unit's stats and model as the game ships them, beside the build tree
 * rather than over it, so the tree stays visible while comparing units.
 *
 * Read only, and deliberately not the unit builder's viewport: that one is
 * eleven editing callbacks and a scene of gizmos, anchors and bake caches around
 * a project the builder owns, and a game's model is neither a project nor
 * editable. The shape copied here is the parts picker's detail viewport.
 */

import { plural, t } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { X } from "lucide-react";
import { useState } from "react";
import { RENDER_VERSION, renderUnit } from "@/hub/assets/renderTop";
import { RENDER_ANGLES, renderFrame } from "@/hub/assets/vocabulary";
import { describeError } from "@/i18n/uiError";
import { toBase64 } from "@/lib/base64";
import { formatFixed } from "@/lib/format";
import type {
  RenderSkip,
  UnitDatasetEntry,
  UnitModelResult,
  UnitRenderResult,
} from "../../bindings";
import { unitsyncUnitRender } from "../../bindings";
import { useUnitsyncUnitModel } from "../../config";
import { countPieces, countTriangles, modelFormatLabel } from "../../unitModel";
import { ModelReadFailed } from "./ModelReadFailed";
import { ModelNotes, ModelViewport, Note } from "./ModelViewport";
import { UnitStatsTable } from "./UnitStatsTable";

interface Props {
  enginePath: string;
  dataDir: string;
  gameArchive: string;
  /** The unit's internal (lowercased) name, as the build tree keys nodes by. */
  unitId: string;
  /** Its dataset entry, which is where the model's name comes from. */
  unit?: UnitDatasetEntry;
  onClose: () => void;
  /**
   * Omits the header's name/def-key text. For an embedding that already shows
   * the unit's name itself (the unit's own page), so the same string isn't a
   * heading twice. The close button still renders, relabelled to "Back to the
   * units grid" since on that embedding it navigates rather than closes.
   * Defaults to showing the title (and the "Close model view" label),
   * matching the build tree drawer's original use.
   */
  hideTitle?: boolean;
}

export function UnitModelPanel({
  enginePath,
  dataDir,
  gameArchive,
  unitId,
  unit,
  onClose,
  hideTitle,
}: Props) {
  const { t } = useLingui();
  const object = unit?.objectName?.trim();
  const { model, loading, failed, error, retry } = useUnitsyncUnitModel(
    enginePath,
    dataDir,
    gameArchive,
    object,
  );

  return (
    <aside className="flex w-72 shrink-0 flex-col overflow-y-auto rounded-lg border border-border/50 bg-card">
      <header
        className={`flex items-start gap-2 border-b border-border/50 px-3 py-2 ${
          hideTitle ? "justify-end" : "justify-between"
        }`}
      >
        {!hideTitle && (
          <div className="min-w-0">
            <h3 className="truncate text-sm font-medium leading-tight">
              {unit?.fullName ?? unitId}
            </h3>
            <p className="truncate font-mono text-xs text-muted-foreground">
              {unitId}
            </p>
          </div>
        )}
        <Button
          size="sm"
          variant="ghost"
          onClick={onClose}
          aria-label={
            hideTitle ? t`Back to the units grid` : t`Close model view`
          }
        >
          <X size={16} />
        </Button>
      </header>

      {unit?.stats && (
        // Above the model: the stats are what the build tree's focus panel is
        // opened for, and the model's own rows are long.
        <div className="border-b border-border/50 p-3 empty:hidden">
          <UnitStatsTable unit={unit} narrow />
        </div>
      )}

      <Body
        object={object}
        model={model}
        loading={loading}
        failed={failed}
        error={error}
        onRetry={retry}
        gameArchive={gameArchive}
      />

      {model?.root && object && (
        <HubRender
          // Units can share a model file, so the unit is what tells one
          // picture and its size from the next.
          key={`${gameArchive}:${unitId}:${unit?.footprintX}x${unit?.footprintZ}`}
          enginePath={enginePath}
          dataDir={dataDir}
          gameArchive={gameArchive}
          object={object}
          model={model}
          footprintX={unit?.footprintX ?? 1}
          footprintZ={unit?.footprintZ ?? 1}
        />
      )}
    </aside>
  );
}

/**
 * Everything below the header. Split out so each way of having nothing to draw
 * says which one it is: an empty viewport that looks like a bug is worse than a
 * sentence explaining there is no model.
 */
function Body({
  object,
  model,
  loading,
  failed,
  error,
  onRetry,
  gameArchive,
}: {
  object?: string;
  model: UnitModelResult | null;
  loading: boolean;
  failed: boolean;
  error: string | null;
  onRetry: () => void;
  gameArchive: string;
}) {
  const { t } = useLingui();
  if (!object) {
    return (
      <Note>
        <Trans>
          This unit's definition names no model, so the engine draws nothing for
          it either.
        </Trans>
      </Note>
    );
  }
  if (loading) {
    return (
      <Note>
        <Trans>
          Reading <span className="font-mono">{object}</span> out of{" "}
          {gameArchive}.
        </Trans>
      </Note>
    );
  }
  if (failed) {
    return (
      <Note>
        <ModelReadFailed
          error={error}
          fallback={t`Could not reach unitsync to read this unit's model.`}
          onRetry={onRetry}
        />
      </Note>
    );
  }
  if (!model) return null;

  const triangles = model.root ? countTriangles(model.root) : 0;
  if (!model.root || triangles === 0) {
    return (
      <Note>
        {model.errors[0] ??
          t`Nothing drawable came out of ${object}: it has pieces but no faces.`}
      </Note>
    );
  }

  const triangleCount = plural(triangles, {
    one: "# triangle",
    other: "# triangles",
  });
  const pieceCount = plural(countPieces(model.root), {
    one: "# piece",
    other: "# pieces",
  });

  return (
    <>
      <ModelViewport
        model={model}
        className="aspect-square w-full border-b border-border/50"
      />
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 px-3 py-2 text-xs">
        <dt className="text-muted-foreground">
          <Trans>Model</Trans>
        </dt>
        <dd className="break-all font-mono">{model.path}</dd>

        <dt className="text-muted-foreground">
          <Trans>Format</Trans>
        </dt>
        <dd>{modelFormatLabel(model.format)}</dd>

        <dt className="text-muted-foreground">
          <Trans>Size</Trans>
        </dt>
        <dd>
          <Trans>
            {triangleCount} in {pieceCount}
          </Trans>
        </dd>

        <dt className="text-muted-foreground">
          <Trans>Textures</Trans>
        </dt>
        <dd className="break-all font-mono">
          {model.textures.length === 0
            ? t`none`
            : model.textures
                .filter((tex) => !tex.teamColour)
                .map((tex) => tex.name)
                .join(", ") || t`none`}
        </dd>
      </dl>

      <ModelNotes model={model} archive={gameArchive} />
    </>
  );
}

/**
 * The unit's top down render for the hub (issue #1631).
 *
 * A blueprint on the hub draws one rounded square per building, and this is the
 * picture that replaces it. It lives here because this is the one place in
 * coilbox that already has a unit's model on screen, so a person can compare what
 * came out of the encoder against what the model looks like.
 *
 * Nothing uploads it yet, which is #1633. What this does is produce the file and
 * show what is in it, including the two hashes: the encoded one names the object
 * and the source one is the identity the have check compares on.
 */
function HubRender({
  enginePath,
  dataDir,
  gameArchive,
  object,
  model,
  footprintX,
  footprintZ,
}: {
  enginePath: string;
  dataDir: string;
  gameArchive: string;
  object: string;
  model: UnitModelResult;
  footprintX: number;
  footprintZ: number;
}) {
  const { t } = useLingui();
  const [result, setResult] = useState<UnitRenderResult | null>(null);
  const [busy, setBusy] = useState(false);
  // The narrowest frame this footprint can have, which is what it gets unless
  // the model reaches further. Replaced by the frame actually drawn, since only
  // a render knows how far this model reaches.
  const [frame, setFrame] = useState(renderFrame(footprintX, footprintZ));

  const widthPx = frame.widthPx;
  const heightPx = frame.heightPx;
  const framing = plural(frame.bleedSquares, {
    one: `${footprintX} by ${footprintZ} squares, framed with a square of bleed on each side, so ${widthPx} by ${heightPx} pixels.`,
    other: `${footprintX} by ${footprintZ} squares, framed with # squares of bleed on each side, so ${widthPx} by ${heightPx} pixels.`,
  });

  const run = async () => {
    setBusy(true);
    setResult(null);
    try {
      const drawn = await renderUnit(
        RENDER_ANGLES[0],
        model,
        footprintX,
        footprintZ,
      );
      setFrame(drawn.frame);
      setResult(
        await unitsyncUnitRender({
          enginePath,
          dataDir,
          gameArchive,
          object,
          angle: RENDER_ANGLES[0],
          footprintX,
          footprintZ,
          rendererVersion: RENDER_VERSION,
          pixels: toBase64(drawn.rgba),
          width: drawn.width,
          height: drawn.height,
        }),
      );
    } catch (e) {
      setResult({ errors: [describeError(e)] });
    } finally {
      setBusy(false);
    }
  };

  const assetWidth = result?.asset?.width;
  const assetHeight = result?.asset?.height;
  const assetKb = result?.asset
    ? formatFixed(result.asset.bytes / 1024, 1)
    : undefined;
  const encodeProfile = result?.asset?.encodeProfile;
  const skipReason = result?.assetSkipped
    ? renderSkipReason(result.assetSkipped)
    : undefined;

  return (
    <section className="border-t border-border/50 px-3 py-2">
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-xs font-medium">
          <Trans>Top down render</Trans>
        </h4>
        <Button size="sm" variant="secondary" onClick={run} disabled={busy}>
          {busy ? t`Rendering…` : t`Render`}
        </Button>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">{framing}</p>

      {result?.dataUrl && (
        // Checkerboard behind it, because the whole point is that the background
        // is not there: on a plain card a transparent render and an opaque one
        // with a matching background look the same.
        <div
          className="mt-2 flex justify-center rounded border border-border/50 p-2"
          style={{
            backgroundImage:
              "linear-gradient(45deg,#0002 25%,transparent 25%,transparent 75%,#0002 75%),linear-gradient(45deg,#0002 25%,transparent 25%,transparent 75%,#0002 75%)",
            backgroundSize: "16px 16px",
            backgroundPosition: "0 0, 8px 8px",
          }}
        >
          <img
            src={result.dataUrl}
            alt={t`Top down render of ${object}`}
            className="max-w-full"
          />
        </div>
      )}

      {result?.asset && (
        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
          <dt className="text-muted-foreground">
            <Trans>Size</Trans>
          </dt>
          <dd>
            <Trans>
              {assetWidth} by {assetHeight}, {assetKb} KB, {encodeProfile}
            </Trans>
          </dd>

          <dt className="text-muted-foreground">
            <Trans>Identity</Trans>
          </dt>
          <dd className="break-all font-mono">{result.asset.sourceHash}</dd>

          <dt className="text-muted-foreground">
            <Trans>File</Trans>
          </dt>
          <dd className="break-all font-mono">{result.asset.path}</dd>
        </dl>
      )}

      {result?.assetSkipped && (
        <Note>
          <Trans>No render was stored: {skipReason}</Trans>
        </Note>
      )}
      {result && result.errors.length > 0 && (
        <Note>{result.errors.join(". ")}</Note>
      )}
    </section>
  );
}

/** What each refusal means, in a sentence, because the reasons are different
 *  problems with different owners. Exported for {@link ../useUnitRenders},
 *  which hits the same refusals drawing a unit page's render row and would
 *  otherwise need its own copy of what each one means. */
export function renderSkipReason(skip: RenderSkip): string {
  switch (skip) {
    case "mis-framed":
      return t`the picture is not the shape this unit's footprint frames to, which is a bug in coilbox rather than in the game.`;
    case "no-pixels":
      return t`the pixels did not reach the worker intact.`;
    case "unknown-angle":
      return t`coilbox asked for an angle the hub does not store.`;
    case "no-model":
      return t`the game's archive has no model for this unit.`;
    case "encode-failed":
      return t`libwebp refused the picture.`;
    case "too-large":
      return t`it encoded past the size the hub accepts.`;
    case "not-written":
      return t`it encoded, and the file could not be written.`;
  }
}
