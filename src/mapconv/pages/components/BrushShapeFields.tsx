import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { open } from "@tauri-apps/plugin-dialog";
import { ImagePlus, Loader2, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { OptionSelect } from "@/components/OptionSelect";
import { Slider } from "@/components/ui/slider";
import { mapconvThumbUrl } from "@/lib/assetUrl";
import { errorText } from "@/lib/helpers";
import { mcAddBrushShape, mcRemoveBrushShape } from "../../bindings";
import {
  amountsOf,
  asShapeOf,
  type BuiltInPaintShape,
  isLoaded,
  isStamped,
  type PaintShape,
  SHAPE_SIDE,
} from "../../brushShapes";
import { ANGLE_WAYS, type ShapeChoice } from "../../brushStamps";
import { normalRot } from "../../symmetry";
import { useBrushShapes } from "../../useBrushShapes";
import { ToolField } from "./ToolField";

/** As high as a `ToolField`. */
const LOW = "data-[size=sm]:h-7 px-2 text-xs";
const PICTURE = 48;
const MIDDLE = (PICTURE - 1) / 2;

/** A shape from above. The more it does at a place, the lighter that is. */
function ShapePicture({ shape }: { shape: PaintShape }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const context = canvas.current?.getContext("2d");
    if (!context) return;
    const amounts = amountsOf(shape);
    const image = context.createImageData(PICTURE, PICTURE);
    const place = (n: number) =>
      Math.round((n / (PICTURE - 1)) * (SHAPE_SIDE - 1));
    for (let z = 0; z < PICTURE; z++)
      for (let x = 0; x < PICTURE; x++) {
        // Deck fills its square, so it gets an edge to be seen by.
        const isEdge =
          shape === "deck" &&
          Math.max(Math.abs(x - MIDDLE), Math.abs(z - MIDDLE)) > MIDDLE * 0.7;
        const grey = isEdge
          ? 0
          : 255 * amounts[place(z) * SHAPE_SIDE + place(x)];
        image.data.set([grey, grey, grey, 255], (z * PICTURE + x) * 4);
      }
    context.putImageData(image, 0, 0);
  }, [shape]);
  return (
    <canvas
      ref={canvas}
      width={PICTURE}
      height={PICTURE}
      className="size-6 rounded-sm"
    />
  );
}

/** The shape of a brush and how it is turned (issue #7355). */
export function BrushShapeFields<Shape extends PaintShape>({
  shapes,
  value,
  onChange,
}: {
  /** Coilbox's own, which the loaded ones come after. */
  shapes: readonly [Shape, ...Shape[]];
  value: ShapeChoice<Shape>;
  onChange: (value: ShapeChoice<Shape>) => void;
}) {
  const { t } = useLingui();
  const names: Record<BuiltInPaintShape | "deck", string> = {
    disc: t({ message: "Disc", context: "shape of a brush" }),
    round: t({ message: "Round", context: "shape of a brush" }),
    mesa: t({ message: "Mesa", context: "shape of a brush" }),
    crater: t({ message: "Crater", context: "shape of a brush" }),
    ridge: t({ message: "Ridge", context: "shape of a brush" }),
    terraces: t({ message: "Terraces", context: "shape of a brush" }),
    dunes: t({ message: "Dunes", context: "shape of a brush" }),
    channels: t({ message: "Channels", context: "shape of a brush" }),
    rock: t({ message: "Rock", context: "shape of a brush" }),
    deck: t({ message: "Deck", context: "shape of a brush" }),
  };
  const ways = {
    fixed: t({ message: "Fixed", context: "angle of a brush" }),
    random: t({ message: "Random", context: "angle of a brush" }),
    follow: t({ message: "Follow the drag", context: "angle of a brush" }),
  };
  const { list, error, refresh } = useBrushShapes(true);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  // The author can change the angle while a file is chosen.
  const latest = useRef({ value, onChange });
  latest.current = { value, onChange };
  const isGone = useRef(false);
  useEffect(() => {
    isGone.current = false;
    return () => {
      isGone.current = true;
    };
  }, []);

  const select = (shape: string) => {
    if (isGone.current) return;
    const { value, onChange } = latest.current;
    onChange({ ...value, shape: shape as Shape });
  };
  const run = async (work: () => Promise<void>) => {
    setFailed(null);
    setBusy(true);
    try {
      await work();
    } catch (e) {
      setFailed(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const add = () =>
    run(async () => {
      const source = await open({
        title: t`Select a picture`,
        multiple: false,
        filters: [{ name: t`Images`, extensions: ["png"] }],
      });
      if (typeof source !== "string") return;
      const { id } = await mcAddBrushShape({ source });
      // It is in the list before it is selected, or it would count as gone.
      await refresh();
      select(id);
    });
  const remove = () =>
    run(async () => {
      await mcRemoveBrushShape({ id: value.shape });
      select(shapes[0]);
      await refresh();
    });

  return (
    <>
      <OptionSelect
        size="sm"
        className="data-[size=sm]:h-9 px-2 text-xs"
        ariaLabel={t`Shape`}
        position="popper"
        value={value.shape}
        onValueChange={(shape) => select(asShapeOf(shapes, shape, list))}
        options={[
          ...shapes.map((shape) => ({
            value: shape as string,
            label: names[shape as BuiltInPaintShape],
            icon: <ShapePicture shape={shape} />,
          })),
          ...(list ?? []).map(({ id, name, file }) => ({
            value: id,
            label: name,
            icon: (
              <img
                alt=""
                src={mapconvThumbUrl(file)}
                className="size-6 rounded-sm"
              />
            ),
          })),
        ]}
      />
      <div className="flex gap-1.5">
        <Button
          size="sm"
          variant="outline"
          className="h-7 px-2"
          disabled={busy}
          onClick={() => void add()}
        >
          {busy ? <Loader2 className="animate-spin" /> : <ImagePlus />}
          <Trans>Add shape</Trans>
        </Button>
        {isLoaded(value.shape) && (
          <Button
            size="sm"
            variant="outline"
            className="h-7 px-2"
            disabled={busy}
            onClick={() => void remove()}
          >
            <Trash2 /> <Trans>Remove</Trans>
          </Button>
        )}
      </div>
      {(failed ?? error) && (
        <p role="alert" className="break-words text-xs text-destructive">
          {failed ?? error}
        </p>
      )}
      {isStamped(value.shape) && (
        <div className="flex items-center gap-2">
          <div className="flex w-36">
            <ToolField
              label={t`Angle`}
              unit="°"
              value={String(Math.round(value.angle * 100) / 100)}
              onCommit={(angle) =>
                onChange({ ...value, angle: normalRot(angle) })
              }
              disabled={value.angleWay !== "fixed"}
            />
          </div>
          <OptionSelect
            size="sm"
            className={`min-w-0 flex-1 ${LOW}`}
            ariaLabel={t`How the angle is chosen`}
            value={value.angleWay}
            onValueChange={(way) => {
              const angleWay = ANGLE_WAYS.find((one) => one === way);
              if (angleWay) onChange({ ...value, angleWay });
            }}
            options={ANGLE_WAYS.map((way) => ({
              value: way,
              label: ways[way],
            }))}
          />
        </div>
      )}
    </>
  );
}

/** A strength from 1 to 100. */
export function StrengthField({
  strength,
  setStrength,
}: {
  strength: number;
  setStrength: (strength: number) => void;
}) {
  const { t } = useLingui();
  return (
    <div className="flex items-center gap-2">
      <Slider
        thumbLabel={t`Strength`}
        className="min-w-0 flex-1 py-1"
        min={1}
        max={100}
        step={1}
        value={[strength]}
        onValueChange={([strength]) => setStrength(strength)}
      />
      <div className="flex w-36">
        <ToolField
          label={t`Strength`}
          value={String(strength)}
          onCommit={setStrength}
        />
      </div>
    </div>
  );
}

/** How large and how strong a brush is. */
export function BrushSizeFields({
  radius,
  setRadius,
  strength,
  setStrength,
  isAtOnce = false,
}: {
  radius: number;
  setRadius: (radius: number) => void;
  strength: number;
  setStrength: (strength: number) => void;
  /** Whether it works at once, so that it has no strength. */
  isAtOnce?: boolean;
}) {
  const { t } = useLingui();
  return (
    <>
      <div className="flex items-center gap-2">
        <Slider
          thumbLabel={t`Radius`}
          className="min-w-0 flex-1 py-1"
          min={8}
          max={1000}
          step={8}
          value={[radius]}
          onValueChange={([radius]) => setRadius(radius)}
        />
        <div className="flex w-36">
          <ToolField
            label={t`Radius`}
            unit={t`elmos`}
            value={String(Math.round(radius * 100) / 100)}
            onCommit={setRadius}
          />
        </div>
      </div>
      {!isAtOnce && (
        <StrengthField strength={strength} setStrength={setStrength} />
      )}
    </>
  );
}
