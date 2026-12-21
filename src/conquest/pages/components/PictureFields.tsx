import { t } from "@lingui/core/macro";
import { Globe, Map as MapIcon } from "lucide-react";
import { PictureChoice, type PictureOption } from "@/components/PictureChoice";
import { isMapWorld, type MapWorld } from "../../generateChoices";
import { locationCount, locationNounKey } from "../../mapStyle";
import type { MapSkin } from "../../model";
import { isPlanetId, PLANETS, type PlanetId, planetOf } from "../../planets";
import { RADIUS_CHOICES, systemCountWithin } from "../../realstars";
import { sizeName, sizeOptions } from "../../unlocks";
import {
  layoutOptionsFor,
  RADIUS_OPTIONS,
  WORLD_OPTIONS,
} from "./mapShapeOptions";
import { PlanetSwatch } from "./PlanetSwatch";
import { ShapeSilhouette } from "./ShapeSilhouette";
import citiesTile from "./styleTiles/cities.jpg";
import galaxyTile from "./styleTiles/galaxy.jpg";
import territoriesTile from "./styleTiles/territories.jpg";
import theatreTile from "./styleTiles/theatre.jpg";

/**
 * The five controls that decide what a generated map looks like, each as a row
 * of pictures. Each offers what its dropdown offered, with the same values, so
 * choosing by picture makes the map choosing from the list did. They hold no
 * state, and a caller passes the choice and what to do with a change.
 */

/**
 * The style tiles are the map view's own picture (`GalaxyCapture`) of each
 * style at seed 4242 and size Medium. Cities and Territories are a flat Temperate
 * world with One continent, and Galaxy and Theatre have Surprise me for their
 * shape. Galaxy and Theatre were drawn 640 by 480 and cropped square round the
 * start, because the view opens with the start off to one side. All are 160
 * pixels wide, which is twice the size they are shown at.
 */
const STYLE_TILES: Record<MapSkin, string> = {
  galaxy: galaxyTile,
  theatre: theatreTile,
  cities: citiesTile,
  territories: territoriesTile,
};

/** The short name a style's tile carries. The list's own is longer. */
const styleName = (style: MapSkin) => {
  switch (style) {
    case "galaxy":
      return t`Galaxy`;
    case "theatre":
      return t`Theatre`;
    case "cities":
      return t`Cities`;
    case "territories":
      return t`Territories`;
  }
};

const STYLES: readonly MapSkin[] = [
  "galaxy",
  "theatre",
  "cities",
  "territories",
];

export function StyleChoice({
  value,
  onChange,
  quietLegend,
}: {
  value: MapSkin;
  onChange: (style: MapSkin) => void;
  /** The smaller, grey legend the warpath's fields have. */
  quietLegend?: boolean;
}) {
  const options: PictureOption<MapSkin>[] = STYLES.map((style) => ({
    value: style,
    label: styleName(style),
    picture: (
      <img
        src={STYLE_TILES[style]}
        alt=""
        width={80}
        height={80}
        className="size-20 rounded-sm object-cover"
      />
    ),
  }));
  return (
    <PictureChoice
      quietLegend={quietLegend}
      legend={t`Map style`}
      value={value}
      onValueChange={onChange}
      options={options}
      columns={4}
    />
  );
}

export function PlanetChoice({
  value,
  onChange,
  quietLegend,
}: {
  /** Absent means Surprise me. */
  value: PlanetId | undefined;
  onChange: (planet: PlanetId | undefined) => void;
  /** The smaller, grey legend the warpath's fields have. */
  quietLegend?: boolean;
}) {
  const options: PictureOption<string>[] = [
    {
      value: "random",
      label: t`Surprise me`,
      picture: <PlanetSwatch planet="random" large />,
    },
    ...PLANETS.map((id) => ({
      value: id,
      label: planetOf(id).label,
      picture: <PlanetSwatch planet={id} large />,
    })),
  ];
  const chosen = options.find((o) => o.value === (value ?? "random"));
  return (
    <PictureChoice
      quietLegend={quietLegend}
      legend={t`Planet`}
      aside={chosen?.label}
      value={value ?? "random"}
      onValueChange={(planet) =>
        onChange(isPlanetId(planet) ? planet : undefined)
      }
      options={options}
      columns={4}
    />
  );
}

export function WorldChoice({
  value,
  onChange,
  quietLegend,
}: {
  value: MapWorld;
  onChange: (world: MapWorld) => void;
  /** The smaller, grey legend the warpath's fields have. */
  quietLegend?: boolean;
}) {
  const options: PictureOption<string>[] = WORLD_OPTIONS.map((o) => ({
    value: o.value,
    label: o.label,
    picture:
      o.value === "globe" ? (
        <Globe className="size-8" strokeWidth={1.5} />
      ) : (
        <MapIcon className="size-8" strokeWidth={1.5} />
      ),
  }));
  return (
    <PictureChoice
      quietLegend={quietLegend}
      legend={t`World`}
      value={value}
      onValueChange={(world) => {
        if (isMapWorld(world)) onChange(world);
      }}
      options={options}
      columns={2}
    />
  );
}

export function ShapeChoice({
  style,
  planet,
  value,
  onChange,
}: {
  style: MapSkin;
  planet: PlanetId | undefined;
  /** The shape as `offeredMapShape` gives it, so it is one on offer. */
  value: string;
  onChange: (layout: string) => void;
}) {
  const options: PictureOption<string>[] = layoutOptionsFor(style, planet).map(
    (o) => ({
      value: o.value,
      label: o.label,
      picture: <ShapeSilhouette shape={o.value} />,
    }),
  );
  return (
    <PictureChoice
      legend={t`Shape`}
      value={value}
      onValueChange={onChange}
      options={options}
    />
  );
}

/** A size as a row of steps, with how many locations the chosen one has. */
export function SizeChoice({
  style,
  ceiling,
  value,
  onChange,
}: {
  style: MapSkin;
  /** The unlocked level, which decides the sizes on offer. */
  ceiling: number;
  value: number;
  onChange: (nodeCount: number) => void;
}) {
  const options: PictureOption<string>[] = sizeOptions(
    ceiling,
    locationNounKey(style),
  ).map((o) => ({
    value: o.value,
    label: sizeName(Number(o.value)),
    hidden: locationCount(style, Number(o.value)),
    description: o.description,
    disabled: o.disabled,
  }));
  return (
    <PictureChoice
      legend={t`Map size`}
      aside={locationCount(style, value)}
      value={String(value)}
      onValueChange={(size) => onChange(Number(size))}
      options={options}
      compact
    />
  );
}

/** How far from Sol a real stars map reaches, with how many systems are in it. */
export function RadiusChoice({
  value,
  onChange,
}: {
  value: number;
  onChange: (radiusLy: number) => void;
}) {
  const options: PictureOption<string>[] = RADIUS_OPTIONS.map((o) => {
    const ly = Number(o.value);
    return {
      value: o.value,
      label: t`${ly} ly`,
      // The list's own wording, which says light years and the count.
      hidden: o.label,
    };
  });
  const known = (RADIUS_CHOICES as readonly number[]).includes(value);
  const count = known ? systemCountWithin(value) : undefined;
  return (
    <PictureChoice
      legend={t`Radius from Sol`}
      aside={count === undefined ? undefined : locationCount("galaxy", count)}
      value={String(value)}
      onValueChange={(radius) => onChange(Number(radius))}
      options={options}
      compact
    />
  );
}
