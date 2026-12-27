/**
 * Making the imported pieces of a selection one (#7281): which of them the
 * result is, what is lost with the others, and the button.
 */

import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { Combine, TriangleAlert } from "lucide-react";
import { useMemo, useState } from "react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

import { defaultKept, mergeable, mergeRefusal } from "../../mergePieces";
import type { LegoProject } from "../../model";
import type { LoadedPack } from "../../pack";
import { newlyMoving, pieceUses } from "../../pieceUses";
import type { RawGeometry } from "../../rawGeometry";

export interface Merging {
  pack: LoadedPack;
  raw: RawGeometry;
  /** While a script plays or a pose is held, which own the pieces. */
  disabled?: boolean;
  /** While the new mesh is being written. */
  busy: boolean;
  onMerge: (pieceIds: string[], keptId: string) => void;
}

export function MergePieces({
  project,
  selectedIds,
  pack,
  raw,
  disabled,
  busy,
  onMerge,
}: Merging & { project: LegoProject; selectedIds: string[] }) {
  const { t } = useLingui();
  const [chosen, setChosen] = useState<string | null>(null);
  const pieces = useMemo(
    () => mergeable(project, raw, selectedIds),
    [project, raw, selectedIds],
  );
  const refusal = useMemo(
    () => (pieces.length > 1 ? mergeRefusal(project, pack, pieces) : null),
    [project, pack, pieces],
  );
  const uses = useMemo(
    () =>
      new Map(pieces.map((piece) => [piece.id, pieceUses(project, piece.id)])),
    [project, pieces],
  );
  const usual = defaultKept(project, pieces);
  const withRoot = usual === project.rootPieceId;
  const kept =
    !withRoot && pieces.some((piece) => piece.id === chosen) && chosen
      ? chosen
      : usual;
  const moving = useMemo(
    () =>
      kept
        ? newlyMoving(
            project,
            pieces.map((piece) => piece.id),
            kept,
          ).join(", ")
        : "",
    [project, pieces, kept],
  );
  if (pieces.length < 2 || !kept) return null;

  const keptName = pieces.find((piece) => piece.id === kept)?.name;
  const lost = pieces.filter(
    (piece) => piece.id !== kept && uses.get(piece.id)?.length,
  );
  const count = pieces.length;

  return (
    <div className="mt-2">
      <span className="text-xs text-muted-foreground">
        <Trans>Merge into</Trans>
      </span>
      <Select
        value={kept}
        onValueChange={setChosen}
        // The root can never go, so there is nothing to choose.
        disabled={withRoot || busy}
      >
        <SelectTrigger
          size="sm"
          className="mt-1 w-full"
          aria-label={t`Merge into`}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {pieces.map((piece) => (
            <SelectItem key={piece.id} value={piece.id}>
              {piece.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {refusal ? (
        <p role="status" className="mt-1 text-xs text-muted-foreground">
          {refusal}
        </p>
      ) : lost.length > 0 || moving ? (
        <div
          role="status"
          className="mt-1 flex gap-1.5 text-xs text-amber-600 dark:text-amber-500"
        >
          <TriangleAlert size={14} aria-hidden className="mt-0.5 shrink-0" />
          <div className="min-w-0">
            {lost.length > 0 ? (
              <>
                <Trans>These pieces go, and are in use:</Trans>
                <ul>
                  {lost.map((piece) => (
                    <li key={piece.id} className="break-words">
                      {piece.name}: {uses.get(piece.id)?.join(", ")}
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
            {moving ? (
              <p className="break-words">
                <Trans>
                  These now move with {keptName}: {moving}
                </Trans>
              </p>
            ) : null}
          </div>
        </div>
      ) : null}
      <Button
        size="sm"
        variant="outline"
        className="mt-1 w-full"
        disabled={disabled || busy || refusal !== null}
        onClick={() =>
          onMerge(
            pieces.map((piece) => piece.id),
            kept,
          )
        }
      >
        <Combine size={14} />{" "}
        <Plural value={count} one="Merge # piece" other="Merge # pieces" />
      </Button>
    </div>
  );
}
