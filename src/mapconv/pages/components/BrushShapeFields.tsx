import { useLingui } from "@lingui/react/macro";
import { useEffect, useRef } from "react";
import { OptionSelect } from "@/components/OptionSelect";
import { Slider } from "@/components/ui/slider";
import {
  amountsOf,
  asShapeOf,
  isRound,
  type PaintShape,
  SHAPE_SIDE,
} from "../../brushShapes";
import { ANGLE_WAYS, type ShapeChoice } from "../../brushStamps";
import { normalRot } from "../../symmetry";
import { ToolField } from "./ToolField";

/** As high as a `ToolField`. */
const LOW = "data-[size=sm]:h-7 px-2 text-xs";
const PICTURE = 48;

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
        const grey = 255 * amounts[place(z) * SHAPE_SIDE + place(x)];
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
  shapes: readonly [Shape, ...Shape[]];
  value: ShapeChoice<Shape>;
  onChange: (value: ShapeChoice<Shape>) => void;
}) {
  const { t } = useLingui();
  const names: Record<PaintShape, string> = {
    disc: t({ message: "Disc", context: "shape of a brush" }),
    round: t({ message: "Round", context: "shape of a brush" }),
    mesa: t({ message: "Mesa", context: "shape of a brush" }),
    crater: t({ message: "Crater", context: "shape of a brush" }),
    ridge: t({ message: "Ridge", context: "shape of a brush" }),
    terraces: t({ message: "Terraces", context: "shape of a brush" }),
    dunes: t({ message: "Dunes", context: "shape of a brush" }),
    channels: t({ message: "Channels", context: "shape of a brush" }),
    rock: t({ message: "Rock", context: "shape of a brush" }),
  };
  const ways = {
    fixed: t({ message: "Fixed", context: "angle of a brush" }),
    random: t({ message: "Random", context: "angle of a brush" }),
    follow: t({ message: "Follow the drag", context: "angle of a brush" }),
  };
  return (
    <>
      <OptionSelect
        size="sm"
        className="data-[size=sm]:h-9 px-2 text-xs"
        ariaLabel={t`Shape`}
        position="popper"
        value={value.shape}
        onValueChange={(shape) =>
          onChange({ ...value, shape: asShapeOf(shapes, shape) })
        }
        options={shapes.map((shape) => ({
          value: shape,
          label: names[shape],
          icon: <ShapePicture shape={shape} />,
        }))}
      />
      {!isRound(value.shape) && (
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

/** How large and how strong a brush is. */
export function BrushSizeFields({
  radius,
  setRadius,
  strength,
  setStrength,
}: {
  radius: number;
  setRadius: (radius: number) => void;
  strength: number;
  setStrength: (strength: number) => void;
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
    </>
  );
}
