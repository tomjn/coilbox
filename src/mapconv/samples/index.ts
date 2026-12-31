/**
 * The sample maps of New project (issue #7511). Each is the document of a project on level ground
 * of one colour. So no picture ships: the ground is made as that of a Blank map, and the cliff of
 * Canyon Base is a path in its document.
 */

import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import type { MapDoc } from "../mapDoc";

export interface SampleMap {
  /** In map size units. */
  width: number;
  height: number;
  /** Of the ground, as `#rrggbb`. */
  colour: string;
  /** How high the level ground is, in elmos above the sea. */
  ground: number;
  doc: MapDoc;
}

export const SAMPLE_NAMES = {
  canyon: "Canyon Base",
  flagship: "Flagship",
} as const;
export type SampleId = keyof typeof SAMPLE_NAMES;
export const SAMPLE_IDS = Object.keys(SAMPLE_NAMES) as SampleId[];

export const SAMPLE_LABELS: Record<SampleId, MessageDescriptor> = {
  canyon: msg`Military base over a canyon`,
  flagship: msg`Flagship in space`,
};

const FILES: Record<SampleId, () => Promise<{ default: unknown }>> = {
  canyon: () => import("./canyon-base.json"),
  flagship: () => import("./flagship.json"),
};

export const loadSample = async (id: SampleId): Promise<SampleMap> =>
  (await FILES[id]()).default as SampleMap;

/** The start positions, as the map info has them. */
export const sampleStarts = ({ doc }: SampleMap) =>
  doc.startBoxes.flatMap(({ startPoints }) =>
    startPoints.map(({ x, z }) => ({ x: String(x), z: String(z) })),
  );
