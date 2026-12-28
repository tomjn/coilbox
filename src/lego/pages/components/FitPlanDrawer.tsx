/**
 * Fit a body plan to the pieces a unit already has (issue #3261).
 *
 * The drawer lists the plan's bones, one highlighted. Selecting a piece, in
 * the view or the piece tree, fills that bone and highlights the next one
 * still unmatched. That is why the drawer is not modal and sits on the left:
 * the view and the tree have to stay reachable. A piece is never matched by a
 * guess. Suggestions are offered and only taken when the game maker says so.
 *
 * Opened with a proposal (#5185), it starts on the proposed plan with the
 * proposed picks filled, each with why it was picked, and every pick can be
 * changed before Fit as if the game maker had made it.
 *
 * Nothing changes until Fit, which is one edit. Before it, the drawer says
 * which roles the fit replaces, which presets it cannot add, and which
 * proportions it cannot measure.
 */

import { Trans, useLingui } from "@lingui/react/macro";
import { Button, Input } from "@picoframe/frame";
import { X } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { CheckField } from "@/components/Field";

import { presetById, roleLabel } from "../../animPresets";
import { BODY_PLANS, type BodyPlan, type BodyPlanBone } from "../../bodyPlans";
import { withGroups } from "../../describedPlan";
import {
  type BonePicks,
  fitPlan,
  planBones,
  suggestPicks,
} from "../../fitPlan";
import type { LegoProject } from "../../model";
import type { PlanProposal } from "../../proposePlan";

interface Props {
  project: LegoProject;
  /** The piece selected now. A change to it fills the highlighted bone. */
  selectedId: string | null;
  onSelect: (pieceId: string) => void;
  /** A plan and picks worked out from the unit's roles, to start from. */
  proposal?: PlanProposal | null;
  onOpenChange: (open: boolean) => void;
  /** Fits the plan to the picks, as one edit. */
  onFit: (
    plan: BodyPlan,
    counts: Record<string, number>,
    picks: BonePicks,
  ) => void;
}

/** A bone's role when no other bone of the plan has it, else its name, so
 *  every wheel of a wheeled plan reads differently. */
function boneLabel(bone: BodyPlanBone, bones: BodyPlanBone[]): string {
  const { role } = bone;
  return role && bones.filter((b) => b.role === role).length === 1
    ? roleLabel(role)
    : bone.name;
}

/** The picks with `pieceId` on `boneId`, and off any other bone. */
function withPick(picks: BonePicks, boneId: string, pieceId: string) {
  const next: BonePicks = {};
  for (const [bone, piece] of Object.entries(picks)) {
    if (piece !== pieceId) next[bone] = piece;
  }
  next[boneId] = pieceId;
  return next;
}

export function FitPlanDrawer({
  project,
  selectedId,
  onSelect,
  proposal = null,
  onOpenChange,
  onFit,
}: Props) {
  const { t } = useLingui();
  const from = proposal?.base ? proposal : null;
  // The plan picked from the list, and the gun and build arm groups the
  // "Describe it instead" form adds to it (#3263), so a fitted unit can be
  // any plan a new one can.
  const [base, setBase] = useState<BodyPlan | null>(from?.base ?? null);
  const [groups, setGroups] = useState(
    from?.groups ?? { weapon: false, builds: false },
  );
  const plan = useMemo(
    () => (base ? withGroups(base, groups) : null),
    [base, groups],
  );
  const takesGun =
    !!base && withGroups(base, { weapon: true, builds: false }) !== base;
  const [counts, setCounts] = useState<Record<string, number>>(
    from?.counts ?? {},
  );
  const [picks, setPicks] = useState<BonePicks>(from?.picks ?? {});
  const [chosen, setActive] = useState<string | null>(() =>
    plan
      ? (planBones(plan, counts).find((b) => picks[b.id] === undefined)?.id ??
        null)
      : null,
  );

  const bones = useMemo(
    () => (plan ? planBones(plan, counts) : []),
    [plan, counts],
  );
  // The gun, the build arm and the counts take bones away, and the row chosen
  // may be one of them. The first unmatched one is highlighted instead.
  const active = bones.some((b) => b.id === chosen)
    ? chosen
    : (bones.find((b) => picks[b.id] === undefined)?.id ?? null);
  const suggested = useMemo(
    () => suggestPicks(project, bones),
    [project, bones],
  );
  const fit = useMemo(
    () => (plan ? fitPlan(project, plan, counts, picks) : null),
    [project, plan, counts, picks],
  );
  const nameOf = (pieceId: string) =>
    project.pieces.find((p) => p.id === pieceId)?.name ?? pieceId;
  /** Why a bone's piece was picked, while it is still the proposed one. */
  const evidenceFor = (boneId: string): string | null => {
    const why = proposal?.evidence[boneId];
    if (!why || picks[boneId] !== proposal?.picks[boneId]) return null;
    if (why.kind === "root") return t`The unit's root piece`;
    if (why.kind === "hangsFrom") {
      return why.what === "legs"
        ? t`The legs hang from it`
        : t`The wheels hang from it`;
    }
    const { callin } = why;
    return why.evidence === "stated"
      ? t`Named by the script in ${callin}`
      : t`Moved in ${callin}`;
  };

  // The selection the drawer has already answered, so only a new one fills a
  // bone, and a row selecting its own piece to show it fills nothing.
  const answered = useRef(selectedId);
  useEffect(() => {
    if (selectedId === answered.current) return;
    answered.current = selectedId;
    if (!selectedId || !active) return;
    // A row nobody chose does not take a piece off the bone it is matched to.
    if (active !== chosen && bones.some((b) => picks[b.id] === selectedId)) {
      return;
    }
    const next = withPick(picks, active, selectedId);
    setPicks(next);
    const at = bones.findIndex((b) => b.id === active);
    const after = [...bones.slice(at + 1), ...bones.slice(0, at)];
    setActive(after.find((b) => next[b.id] === undefined)?.id ?? null);
  }, [selectedId, active, chosen, picks, bones]);

  function choose(next: BodyPlan) {
    setBase(next);
    setGroups({ weapon: false, builds: false });
    setCounts({});
    setPicks({});
    setActive(planBones(next, {})[0]?.id ?? null);
  }

  function highlight(boneId: string) {
    setActive(boneId);
    const pieceId = picks[boneId];
    if (pieceId) {
      answered.current = pieceId;
      onSelect(pieceId);
    }
  }

  function unpick(boneId: string) {
    const { [boneId]: _gone, ...rest } = picks;
    setPicks(rest);
  }

  function takeSuggestions() {
    const taken = new Set(Object.values(picks));
    const next = { ...picks };
    for (const [bone, piece] of Object.entries(suggested)) {
      if (next[bone] === undefined && !taken.has(piece)) next[bone] = piece;
    }
    setPicks(next);
  }

  const shownBones = new Set(bones.map((b) => b.id));
  const picked = Object.keys(picks).some((id) => shownBones.has(id));
  const unusedSuggestions = Object.entries(suggested).some(
    ([bone, piece]) =>
      picks[bone] === undefined && !Object.values(picks).includes(piece),
  );
  const planLabel = plan?.label;
  const proportionLabel = (id: string) =>
    plan?.proportions.find((p) => p.id === id)?.label ?? id;
  const unmeasured = fit?.unmeasured.map(proportionLabel).join(", ");

  return (
    <DialogPrimitive.Root open modal={false} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Content
          aria-describedby={undefined}
          // Clicks on the view and the tree pick pieces, so they must not
          // close it.
          onInteractOutside={(event) => event.preventDefault()}
          className="fixed inset-y-0 left-0 z-50 flex w-[340px] max-w-[92vw] flex-col border-r border-border bg-background shadow-xl"
        >
          <div className="flex items-center justify-between border-b border-border/60 px-5 py-4">
            <DialogPrimitive.Title className="text-base font-semibold">
              {plan ? t`Fit ${planLabel}` : t`Fit a body plan`}
            </DialogPrimitive.Title>
            <DialogPrimitive.Close asChild>
              <Button variant="ghost" size="icon" aria-label={t`Close`}>
                <X className="size-4" />
              </Button>
            </DialogPrimitive.Close>
          </div>

          {proposal && proposal.notes.length > 0 ? (
            <ul className="list-disc space-y-1 border-b border-border/60 py-3 pr-5 pl-9 text-xs text-muted-foreground">
              {proposal.notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          ) : null}

          {!plan ? (
            <ul className="min-h-0 flex-1 overflow-y-auto px-3 py-2">
              {BODY_PLANS.map((option) => (
                <li key={option.id}>
                  <button
                    type="button"
                    onClick={() => choose(option)}
                    className="w-full rounded px-2 py-2 text-left hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span className="block text-sm">{option.label}</span>
                    <span className="block text-xs text-muted-foreground">
                      {option.description}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <>
              <div className="space-y-2 border-b border-border/60 px-5 py-3">
                {takesGun ? (
                  <CheckField
                    label={t`Gun`}
                    checked={groups.weapon}
                    onChange={(weapon) => setGroups({ ...groups, weapon })}
                  />
                ) : null}
                <CheckField
                  label={t`Builds`}
                  checked={groups.builds}
                  onChange={(builds) => setGroups({ ...groups, builds })}
                />
                {plan.proportions
                  .filter((p) => p.unit === "count")
                  .map((proportion) => (
                    <div
                      key={proportion.id}
                      className="flex items-center justify-between gap-2"
                    >
                      <label
                        htmlFor={`fit-${proportion.id}`}
                        className="text-xs text-muted-foreground"
                      >
                        {proportion.label}
                      </label>
                      <Input
                        id={`fit-${proportion.id}`}
                        type="number"
                        min={proportion.min}
                        max={proportion.max}
                        value={counts[proportion.id] ?? proportion.fallback}
                        onChange={(event) => {
                          const typed = Number.parseInt(event.target.value, 10);
                          if (Number.isFinite(typed))
                            setCounts({ ...counts, [proportion.id]: typed });
                        }}
                        className="h-7 w-20 px-1 text-right text-xs"
                      />
                    </div>
                  ))}
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs text-muted-foreground">
                    <Trans>Select a piece for the highlighted bone</Trans>
                  </p>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setBase(null)}
                  >
                    <Trans>Change plan</Trans>
                  </Button>
                </div>
                {unusedSuggestions ? (
                  <Button size="sm" variant="outline" onClick={takeSuggestions}>
                    <Trans>Use suggestions</Trans>
                  </Button>
                ) : null}
              </div>

              <ul className="min-h-0 flex-1 overflow-y-auto px-3 py-2">
                {bones.map((bone) => {
                  const label = boneLabel(bone, bones);
                  const pieceId = picks[bone.id];
                  const suggestion = suggested[bone.id];
                  const suggestedName = suggestion ? nameOf(suggestion) : "";
                  const why = evidenceFor(bone.id);
                  return (
                    <li key={bone.id} className="flex items-center gap-1">
                      <button
                        type="button"
                        aria-pressed={active === bone.id}
                        onClick={() => highlight(bone.id)}
                        className="flex min-w-0 flex-1 flex-col rounded px-2 py-1.5 text-left text-sm hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-primary/15"
                      >
                        <span className="flex items-baseline justify-between gap-2">
                          <span className="truncate">{label}</span>
                          <span className="shrink-0 truncate text-xs text-muted-foreground">
                            {pieceId ? nameOf(pieceId) : t`Unmatched`}
                          </span>
                        </span>
                        {why ? (
                          <span className="truncate text-[0.6875rem] text-muted-foreground">
                            {why}
                          </span>
                        ) : null}
                      </button>
                      {pieceId ? (
                        <Button
                          size="icon"
                          variant="ghost"
                          aria-label={t`Unmatch ${label}`}
                          onClick={() => unpick(bone.id)}
                        >
                          <X className="size-3" />
                        </Button>
                      ) : suggestion &&
                        !Object.values(picks).includes(suggestion) ? (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            setPicks(withPick(picks, bone.id, suggestion))
                          }
                        >
                          <Trans>Use {suggestedName}</Trans>
                        </Button>
                      ) : null}
                    </li>
                  );
                })}
              </ul>

              <div className="space-y-2 border-t border-border/60 px-5 py-3 text-xs">
                {fit && picked ? (
                  <>
                    {fit.replaced.length > 0 ? (
                      <div>
                        <p className="text-muted-foreground">
                          <Trans>Roles replaced</Trans>
                        </p>
                        <ul>
                          {fit.replaced.map((r) => {
                            const piece = nameOf(r.pieceId);
                            const from = roleLabel(r.from);
                            const to = roleLabel(r.to);
                            return (
                              <li key={r.pieceId}>
                                <Trans>
                                  {piece}: {from} to {to}
                                </Trans>
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    ) : null}
                    {fit.presets.held.map((held) => {
                      const preset =
                        presetById(held.presetId)?.label ?? held.presetId;
                      const missing = held.missing.map(roleLabel).join(", ");
                      return (
                        <p key={held.presetId} className="text-destructive">
                          <Trans>
                            {preset} needs {missing}
                          </Trans>
                        </p>
                      );
                    })}
                    {fit.unmeasured.length > 0 ? (
                      <p className="text-muted-foreground">
                        <Trans>Not measured: {unmeasured}</Trans>
                      </p>
                    ) : null}
                  </>
                ) : null}
                <div className="flex justify-end">
                  <Button
                    size="sm"
                    disabled={!picked}
                    onClick={() => {
                      onFit(plan, counts, picks);
                      onOpenChange(false);
                    }}
                  >
                    <Trans>Fit</Trans>
                  </Button>
                </div>
              </div>
            </>
          )}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
