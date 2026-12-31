import type { PartMesh } from "./mesh.mjs";

interface Named {
  id: string;
  label: string;
}

export function writePack(options: {
  outDir: string;
  packId: string;
  name: string;
  version: string;
  source: object;
  licence: string;
  parts: {
    mesh: Pick<
      PartMesh,
      "shapeId" | "vertices" | "indices" | "bbox" | "uvBox" | "stats"
    >;
    meta: object;
  }[];
  atlas: { width: number; height: number };
  categories: Named[];
  colourways?: Named[];
  textures?: { tex1: string; tex2?: string; normal?: string };
  unit?: number;
  swatches?: object[];
  shapeSize?: number;
  roundPanels?: object[];
}): {
  parts: number;
  blobBytes: number;
  gzippedBytes: number;
  manifestBytes: number;
};
