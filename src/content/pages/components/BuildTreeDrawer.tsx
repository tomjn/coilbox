import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { cn, Input } from "@picoframe/frame";
import {
  Background,
  Controls,
  type Edge,
  Handle,
  MarkerType,
  MiniMap,
  type Node,
  type NodeProps,
  Position,
  ReactFlow,
  useReactFlow,
  useViewportStore,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import {
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { FactionLogo } from "@/factions/FactionLogo";
import type { FactionLogoSrc } from "@/factions/fallback";
import { useReduceMotion } from "@/general/display";
import type { Side, UnitDatasetEntry, UnitDisplay } from "../../bindings";
import type { BrandingEntry } from "../../branding";
import { buildPicMissing } from "../../buildPicMissing";
import {
  buildBuildGraph,
  buildEdgeMap,
  focusNeighbours,
} from "../../buildTree";
import { searchUnits } from "../../buildTreeSearch";
import { useUnitsyncUnitBuildpics } from "../../config";
import { foldMorphs, groupOf, morphGroups } from "../../morphGraph";
import { unitIconSrc } from "../../unitIcon";
import { BuildTreeExportButton } from "./BuildTreeExportButton";
import { layoutBuildTree, layoutFocusTree } from "./buildTreeLayout";
import { UnitModelPanel } from "./UnitModelPanel";

/** Data carried on each build-tree node: the unit's label + icon, and flags that
 * drive its ring — `isStart` (commander, blue) takes precedence over `isBuilder`
 * (construction unit / factory, yellow). */
interface UnitNodeData extends Record<string, unknown> {
  label: string;
  icon?: string;
  /** Why there is no `icon`, so the node can say which of the two it is (#1625). */
  iconSkipped?: UnitDisplay["iconSkipped"];
  isBuilder?: boolean;
  isStart?: boolean;
  /** Mobile (can move) vs a static building — only distinguishes non-builders. */
  isMobile?: boolean;
  /** How many morph stages beyond this one its group folds together, so the
   * label can say so. Unset or 0 for a unit with no morph group, or the base
   * of one with nothing beyond it. Matches the unit picker's upgrade count,
   * which also excludes the base (#2063). */
  stageCount?: number;
  /** True for the currently-hovered node; reveals its connection handles. */
  hovered?: boolean;
}

/** A node's label, with how many stages beyond it its morph group folds
 * together appended, e.g. "Commander (2 upgrades)" (#2063). The count excludes
 * the base, matching the unit picker's "Commander, 2 upgrades" wording, so the
 * two halves of the picture agree on what the number means. */
function nodeLabel(name: string, stageCount?: number): string {
  if (!stageCount || stageCount <= 0) return name;
  const upgrades = plural(stageCount, {
    one: "# upgrade",
    other: "# upgrades",
  });
  return `${name} (${upgrades})`;
}

/** A build-tree node: build-pic (square, fills the node) above the unit name.
 * Commanders get a blue ring, other builders a yellow ring; hovering lifts it. */
function UnitNode({ data }: NodeProps<Node<UnitNodeData>>) {
  const missing = buildPicMissing({ iconSkipped: data.iconSkipped });
  return (
    <div
      className={cn(
        "flex w-[92px] flex-col items-center gap-1 rounded-lg border bg-card p-1.5 text-center shadow-sm transition-transform duration-100 hover:scale-[1.08]",
        data.isStart
          ? "border-blue-400/80 ring-2 ring-blue-400/70 shadow-[0_0_12px_rgba(96,165,250,0.45)]"
          : data.isBuilder
            ? "border-yellow-400/70 ring-2 ring-yellow-400/60 shadow-[0_0_12px_rgba(250,204,21,0.35)]"
            : data.isMobile
              ? "border-rose-400/90 ring-1 ring-rose-400/50" // mobile unit
              : "border-slate-400/40", // static building (non-builder)
      )}
    >
      <Handle
        type="target"
        position={Position.Top}
        isConnectable={false}
        className={cn(
          "!pointer-events-none transition-opacity",
          // Built-by port: shown on hover only when something builds this unit
          // (i.e. it isn't the commander root).
          data.hovered && !data.isStart
            ? "!size-2.5 !border-0 !bg-yellow-400 !opacity-100"
            : "!opacity-0",
        )}
      />
      {data.icon ? (
        <img
          src={data.icon}
          alt=""
          className="aspect-square w-full rounded object-contain"
        />
      ) : (
        <div
          title={missing.title}
          className="flex aspect-square w-full items-center justify-center rounded bg-muted text-[0.65rem] text-muted-foreground"
        >
          {missing.label}
        </div>
      )}
      <span className="line-clamp-2 text-[0.7rem] leading-tight">
        {data.label}
      </span>
      <Handle
        type="source"
        position={Position.Bottom}
        isConnectable={false}
        className={cn(
          "!pointer-events-none transition-opacity",
          // Builds port: shown on hover only when this unit builds something.
          data.hovered && data.isBuilder
            ? "!size-2.5 !border-0 !bg-green-400 !opacity-100"
            : "!opacity-0",
        )}
      />
    </div>
  );
}

const nodeTypes = { unitNode: UnitNode };

/** Dark-theme React Flow's Controls buttons via its CSS vars (defaults are white). */
const CONTROLS_THEME = {
  "--xy-controls-button-background-color": "#18181b",
  "--xy-controls-button-background-color-hover": "#27272a",
  "--xy-controls-button-color": "#e4e4e7",
  "--xy-controls-button-color-hover": "#ffffff",
  "--xy-controls-button-border-color": "#3f3f46",
} as CSSProperties;

const EDGE_COLOR = "#71717a";
/** Hover highlight colours by direction, relative to the hovered node. */
const EDGE_BUILDS = "#4ade80"; // green: what the hovered unit builds (outgoing)
const EDGE_BUILT_BY = "#facc15"; // yellow: what builds the hovered unit (incoming)
/** How long hover highlight/dim changes take, so they ease rather than snap.
 * Edge paths are animated via a CSS rule (inline `transition` on a React Flow
 * edge doesn't take — see EDGE_TRANSITION_CSS); nodes animate via inline style. */
const HOVER_MS = 1500;
const EDGE_TRANSITION_CSS = `.react-flow__edge-path{transition:stroke ${HOVER_MS}ms ease,stroke-width ${HOVER_MS}ms ease,opacity ${HOVER_MS}ms ease}`;
/** How long the focus rearrange takes: focus-set nodes slide to their clean
 * layout and irrelevant nodes fade out over this window. React Flow positions a
 * node with `transform`, so the inline transition of a node names that too. */
const FOCUS_MS = 360;

/**
 * Drawer body for a game's per-faction unit build graph. A clean spanning tree
 * (solid edges) is the readable backbone; every other real builder→unit
 * relationship is drawn as a faint dashed edge so the full DAG stays truthful.
 * Hovering a unit highlights all its connections (and dims the rest); a tab strip
 * switches factions. All switching is internal state — the drawer captures this
 * component once, so reopening per tab would reset pan/zoom.
 */
export function BuildTreeDrawer({
  enginePath,
  dataDir,
  gameArchive,
  sides,
  units,
  initialSide,
  factionLogos,
  gameName,
  branding,
}: {
  enginePath: string;
  dataDir: string;
  gameArchive: string;
  sides: Side[];
  units: UnitDatasetEntry[];
  initialSide: string;
  /** Resolved faction emblems, keyed by lowercased side name (may be omitted). */
  factionLogos?: Record<string, FactionLogoSrc>;
  /** Game name — enables the "Export HTML" header button when provided. */
  gameName?: string;
  /** Resolved catalog entry, for the export's branded wrapper (null = neutral). */
  branding?: BrandingEntry | null;
}) {
  const { t } = useLingui();
  const [activeName, setActiveName] = useState(initialSide);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  // Click-to-focus: a single unit whose neighbours (builds + built-by) replace
  // the full tree. One value, not a stack — so each click replaces the focus and
  // a background click always exits to the full tree, never a previous focus.
  const [focusedUnit, setFocusedUnit] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  // Set when the focus panel opens or closes, so the units are framed again in
  // the tree view's new size. A player who moves the view first keeps it.
  const refitOnResize = useRef(false);
  const keepView = () => {
    refitOnResize.current = false;
  };
  const reduceMotion = useReduceMotion();
  const active = sides.find((s) => s.name === activeName) ?? sides[0];

  // Switching faction resets the view: a focus/hover from another tree is
  // meaningless in a new one.
  const selectFaction = (name: string) => {
    setActiveName(name);
    setFocusedUnit(null);
    setHoveredId(null);
    setQuery("");
  };

  // Escape clears the focus (keyboard path back to the full tree).
  useEffect(() => {
    if (focusedUnit == null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setFocusedUnit(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [focusedUnit]);

  // Each morph group collapsed onto its base, so a commander's upgrade stages
  // are one node in the tree rather than one each (#2063).
  const edges = useMemo(() => foldMorphs(units, buildEdgeMap(units)), [units]);
  // Internal name (lowercased) -> its dataset entry, so a focused unit can be
  // looked up for the model its definition names.
  const unitByName = useMemo(() => {
    const m = new Map<string, UnitDatasetEntry>();
    for (const u of units) m.set(u.name.toLowerCase(), u);
    return m;
  }, [units]);
  // Internal name (lowercased) -> friendly name, for node labels.
  const fullByName = useMemo(() => {
    const m = new Map<string, string>();
    for (const u of units)
      if (u.fullName) m.set(u.name.toLowerCase(), u.fullName);
    return m;
  }, [units]);
  // Computed once and shared below, rather than walking the morph graph twice.
  const morphGroupList = useMemo(() => morphGroups(units), [units]);
  // Base id -> how many stages beyond it its morph group folds together, for
  // the label. Excludes the base itself, matching the unit picker's count.
  const stageCountByBase = useMemo(() => {
    const m = new Map<string, number>();
    for (const g of morphGroupList) m.set(g.base, g.stages.length - 1);
    return m;
  }, [morphGroupList]);
  // Every stage id -> its group's base. A side's engine-reported start unit
  // can be any stage of its group, not necessarily the base the folded graph
  // keys its node on (#2063), so anything handed to the folded `edges` below
  // has to be resolved through this first or it looks up a key that isn't
  // there and comes back empty.
  const morphBase = useMemo(() => groupOf(morphGroupList), [morphGroupList]);
  // Units that can move, so non-builders can be split into mobile vs building.
  const mobileSet = useMemo(
    () =>
      new Set(units.filter((u) => u.mobile).map((u) => u.name.toLowerCase())),
    [units],
  );
  // Every faction's start unit, resolved to its morph group's base, so
  // commanders can be blue-ringed. Ringing the raw (unresolved) id would miss
  // a commander whose folded node is keyed on a different stage.
  const startSet = useMemo(
    () =>
      new Set(
        sides
          .map((s) => s.startUnit?.toLowerCase())
          .filter((u): u is string => !!u)
          .map((u) => morphBase.get(u) ?? u),
      ),
    [sides, morphBase],
  );
  // The active faction's start unit, resolved the same way, so it always
  // lands on a key the folded `edges` map actually has.
  const activeStart = useMemo(() => {
    const raw = active?.startUnit?.toLowerCase();
    return raw ? (morphBase.get(raw) ?? raw) : undefined;
  }, [active, morphBase]);

  const graph = useMemo(
    () => buildBuildGraph(activeStart, edges),
    [activeStart, edges],
  );
  const reachableCount = graph.order.length;
  const reachableKey = useMemo(
    () => [...graph.order].sort().join(","),
    [graph],
  );
  const reachableList = useMemo(
    () => (reachableKey ? reachableKey.split(",") : []),
    [reachableKey],
  );

  const buildpics = useUnitsyncUnitBuildpics(
    enginePath,
    dataDir,
    gameArchive,
    reachableList,
  );

  // Topology + layout — driven by the spanning tree only (clean backbone) and
  // independent of the later-arriving icons, so icons filling in don't re-layout.
  const laidOut = useMemo(() => {
    const nodes: Node<UnitNodeData>[] = graph.order.map((name) => ({
      id: name,
      type: "unitNode",
      position: { x: 0, y: 0 },
      // Give the minimap dimensions to draw before the node is measured.
      initialWidth: 92,
      initialHeight: 120,
      data: {
        // Bare name here. The stage-count suffix is added once the final label
        // (buildpics name, or this fallback) is picked, below.
        label: fullByName.get(name) ?? name,
        // A builder is any unit that can build others, even if the spanning tree
        // handed its shared children to another builder.
        isBuilder: (edges.get(name)?.length ?? 0) > 0,
        isStart: startSet.has(name),
        isMobile: mobileSet.has(name),
        stageCount: stageCountByBase.get(name),
      },
    }));
    const treeEdges: Edge[] = graph.treeEdges.map((e) => ({
      id: `t:${e.parent}->${e.child}`,
      source: e.parent,
      target: e.child,
      type: "smoothstep",
      data: { extra: false },
    }));
    const extraEdges: Edge[] = graph.extraEdges.map((e) => ({
      id: `x:${e.parent}->${e.child}`,
      source: e.parent,
      target: e.child,
      type: "smoothstep",
      data: { extra: true },
    }));
    return {
      nodes: layoutBuildTree(nodes, treeEdges),
      edgeDefs: [...treeEdges, ...extraEdges],
    };
  }, [graph, edges, fullByName, startSet, mobileSet, stageCountByBase]);

  // Undirected adjacency (tree + extra) for hover highlighting.
  const adjacency = useMemo(() => {
    const m = new Map<string, Set<string>>();
    const link = (a: string, b: string) => {
      const set = m.get(a) ?? new Set<string>();
      set.add(b);
      m.set(a, set);
    };
    for (const e of laidOut.edgeDefs) {
      link(e.source, e.target);
      link(e.target, e.source);
    }
    return m;
  }, [laidOut]);

  // The focus subset (unit + what it builds + what builds it) when a unit is
  // clicked, else null for the full tree. Membership drives which nodes/edges
  // render; the focus set is already intersected with the reachable node set.
  const focusSet = useMemo(
    () => (focusedUnit ? focusNeighbours(focusedUnit, edges) : null),
    [focusedUnit, edges],
  );
  // A focused unit acts as a persistent hover for edge colour + handle reveal, so
  // its builds read green and its builders yellow even without hovering.
  const emphasisId = hoveredId ?? focusedUnit;

  // Clean positions for the focus subset: focused unit centred, its builders in a
  // band above and what it builds in a band below. Nodes not in the subset keep
  // their full-tree position but fade out; on unfocus every node animates home.
  const focusLayout = useMemo(() => {
    if (!focusedUnit || !focusSet) return null;
    const f = focusedUnit.toLowerCase();
    const builds = (edges.get(f) ?? [])
      .filter((id) => id !== f && focusSet.has(id))
      .sort();
    const buildsSet = new Set(builds);
    const builtBy = [...focusSet]
      .filter(
        (id) =>
          id !== f &&
          !buildsSet.has(id) &&
          (edges.get(id)?.includes(f) ?? false),
      )
      .sort();
    return layoutFocusTree(f, builds, builtBy);
  }, [focusedUnit, focusSet, edges]);

  // Inject resolved icons/labels. When focused, keep every node mounted so it can
  // animate: focus-set nodes move to the clean focus layout, the rest fade out
  // (opacity 0, click-through disabled). Also dim nodes not connected to the
  // hovered one. On unfocus every node animates back to its full-tree position.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `t` changes with the language, so the node labels are rebuilt when it does
  const nodes = useMemo(
    () =>
      laidOut.nodes.map((n) => {
        const display = buildpics?.units[n.id];
        const prev = n.data as UnitNodeData;
        const inFocus = !focusSet || focusSet.has(n.id);
        const focusPos = focusLayout?.get(n.id);
        const dimmed =
          inFocus &&
          hoveredId != null &&
          n.id !== hoveredId &&
          !adjacency.get(hoveredId)?.has(n.id);
        // Focus fade is quick; the slow 1.5s ease is only for hover dimming in the
        // full tree. Reduced motion drops both so state changes are instant.
        const slideMs = reduceMotion ? 0 : FOCUS_MS;
        const fadeMs = reduceMotion ? 0 : focusSet ? FOCUS_MS : HOVER_MS;
        return {
          ...n,
          position: focusPos ?? n.position,
          data: {
            label: nodeLabel(display?.name ?? prev.label, prev.stageCount),
            icon: unitIconSrc(display),
            iconSkipped: display?.iconSkipped,
            isBuilder: prev.isBuilder,
            isStart: prev.isStart,
            isMobile: prev.isMobile,
            stageCount: prev.stageCount,
            hovered: n.id === emphasisId,
          },
          style: {
            opacity: inFocus ? (dimmed ? 0.18 : 1) : 0,
            pointerEvents: inFocus ? undefined : ("none" as const),
            transition: `transform ${slideMs}ms ease, opacity ${fadeMs}ms`,
          },
        };
      }),
    [
      laidOut,
      buildpics,
      hoveredId,
      emphasisId,
      focusSet,
      focusLayout,
      adjacency,
      reduceMotion,
      t,
    ],
  );

  // What the search box looks through: every unit of the active faction's tree,
  // under the name its node shows (without the "(2 upgrades)" suffix).
  const searchCandidates = useMemo(
    () =>
      laidOut.nodes.map((n) => ({
        id: n.id,
        label: buildpics?.units[n.id]?.name ?? (n.data as UnitNodeData).label,
      })),
    [laidOut, buildpics],
  );

  // Style edges: solid backbone vs faint dashed extras. On hover, the hovered
  // unit's outgoing edges (what it builds) go green and its incoming edges (what
  // builds it) go orange; everything else fades. All changes ease via a CSS
  // transition on the edge path.
  const styledEdges = useMemo(
    () =>
      laidOut.edgeDefs
        .filter(
          (e) =>
            !focusSet || (focusSet.has(e.source) && focusSet.has(e.target)),
        )
        .map((e) => {
          const extra = (e.data as { extra?: boolean } | undefined)?.extra;
          const builds = emphasisId != null && e.source === emphasisId; // outgoing
          const builtBy = emphasisId != null && e.target === emphasisId; // incoming
          const incident = builds || builtBy;
          let style: CSSProperties;
          if (hoveredId != null && !incident) {
            style = {
              stroke: EDGE_COLOR,
              strokeWidth: 1,
              opacity: 0.05,
              ...(extra ? { strokeDasharray: "4 4" } : {}),
            };
          } else if (incident) {
            style = {
              stroke: builds ? EDGE_BUILDS : EDGE_BUILT_BY,
              strokeWidth: 2.5,
              opacity: 1,
              // Keep secondary (extra) edges dashed even when highlighted, so the
              // tree-vs-extra distinction survives hover.
              ...(extra ? { strokeDasharray: "6 4" } : {}),
            };
          } else {
            // Resting edges stay quiet so the grid blocks read cleanly despite the
            // unavoidable overlap of a hub's many connections; hover makes the
            // relevant ones pop.
            style = extra
              ? {
                  stroke: EDGE_COLOR,
                  strokeWidth: 1,
                  opacity: 0.12,
                  strokeDasharray: "4 4",
                }
              : { stroke: EDGE_COLOR, strokeWidth: 1.5, opacity: 0.4 };
          }
          // NB: the fade comes from a CSS rule on `.react-flow__edge-path`
          // (EDGE_TRANSITION_CSS), not inline — and no per-hover zIndex change,
          // which would re-parent the edge into another SVG layer and kill it.
          // On hover, a directional arrow at the target end shows build direction.
          return {
            ...e,
            style,
            markerEnd: incident
              ? {
                  type: MarkerType.ArrowClosed,
                  width: 16,
                  height: 16,
                  color: builds ? EDGE_BUILDS : EDGE_BUILT_BY,
                }
              : undefined,
          };
        }),
    [laidOut, emphasisId, hoveredId, focusSet],
  );

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      {!reduceMotion && (
        // biome-ignore lint/security/noDangerouslySetInnerHtml: static, non-user CSS animating React Flow edge paths (inline transition doesn't take on them)
        <style dangerouslySetInnerHTML={{ __html: EDGE_TRANSITION_CSS }} />
      )}
      {(sides.length > 1 || gameName) && (
        <div className="flex flex-wrap items-start justify-between gap-2">
          {sides.length > 1 ? (
            <Tabs
              value={active?.name ?? activeName}
              onValueChange={selectFaction}
            >
              <TabsList className="h-auto flex-wrap gap-1.5">
                {sides.map((s) => {
                  const logo = factionLogos?.[s.name.toLowerCase()];
                  return (
                    <TabsTrigger
                      key={s.name}
                      value={s.name}
                      className="flex-none gap-1.5"
                    >
                      {logo && (
                        <FactionLogo logo={logo} sideName={s.name} size={14} />
                      )}
                      {s.name}
                    </TabsTrigger>
                  );
                })}
              </TabsList>
            </Tabs>
          ) : (
            <span />
          )}
          {gameName && reachableCount > 0 && (
            <BuildTreeExportButton
              enginePath={enginePath}
              dataDir={dataDir}
              gameArchive={gameArchive}
              gameName={gameName}
              sides={sides}
              units={units}
              activeSide={active?.name ?? activeName}
              branding={branding}
            />
          )}
        </div>
      )}

      {reachableCount === 0 ? (
        <p className="rounded-lg border border-border/50 bg-card p-4 text-sm text-muted-foreground">
          <Trans>
            No build options found for this faction. This game may not expose
            unit <span className="font-mono">buildoptions</span> (e.g. legacy
            TDF games), or its commander builds nothing.
          </Trans>
        </p>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <BuildTreeLegend />
            <UnitSearch
              candidates={searchCandidates}
              query={query}
              onQueryChange={setQuery}
              onPick={(id) => {
                setHoveredId(null);
                setFocusedUnit(id);
              }}
            />
          </div>
          <div className="flex min-h-[60vh] w-full min-w-0 flex-1 gap-3">
            <div
              className="min-w-0 flex-1 overflow-hidden rounded-lg border border-border/50 bg-background"
              style={CONTROLS_THEME}
            >
              <ReactFlow
                nodes={nodes}
                edges={styledEdges}
                nodeTypes={nodeTypes}
                onNodeMouseEnter={(_, node) => setHoveredId(node.id)}
                onNodeMouseLeave={() => setHoveredId(null)}
                // Click a unit to focus its neighbours (replace, never nest); click
                // the empty pane to exit back to the full tree. React Flow fires
                // these on separate targets, so a node click never also clears.
                onNodeClick={(_, node) => setFocusedUnit(node.id)}
                onPaneClick={() => setFocusedUnit(null)}
                // Dragging, scrolling, and the zoom buttons and overview map,
                // which React Flow does not report as the player's own moves.
                onPointerDownCapture={keepView}
                onWheelCapture={keepView}
                onClickCapture={keepView}
                // Read-only view: no editing, connecting, or selecting.
                nodesDraggable={false}
                nodesConnectable={false}
                elementsSelectable={false}
                edgesFocusable={false}
                nodesFocusable={false}
                fitView
                // Keep nodes legible: fitView won't zoom out past 0.35 (big graphs
                // stay readable and pan), but the canvas can zoom out further for an
                // overview and in to 1.5 to inspect a unit.
                fitViewOptions={{ padding: 0.15, minZoom: 0.35, maxZoom: 1 }}
                minZoom={0.08}
                maxZoom={1.5}
                proOptions={{ hideAttribution: true }}
              >
                <FocusRefit
                  dep={`${activeName}:${focusedUnit ?? ""}`}
                  focusIds={focusedUnit && focusSet ? [...focusSet] : null}
                  instant={reduceMotion}
                  refitOnResize={refitOnResize}
                />
                <Background />
                <Controls showInteractive={false} />
                <MiniMap
                  pannable
                  zoomable
                  bgColor="#0a0a0a"
                  // The un-masked hole over the current viewport is the "where am
                  // I" indicator, so the mask needs contrast to show it; the dots
                  // stay legible because they're bright, fully-opaque colours
                  // (commanders blue, builders yellow, other units near-white).
                  // (React Flow's minimap draws node dots only — it can't render edges.)
                  maskColor="rgba(0,0,0,0.55)"
                  maskStrokeColor="#93c5fd"
                  maskStrokeWidth={3}
                  nodeColor={(n) => {
                    const d = n.data as UnitNodeData | undefined;
                    return d?.isStart
                      ? "#60a5fa" // commander (blue)
                      : d?.isBuilder
                        ? "#fde047" // builder (yellow)
                        : d?.isMobile
                          ? "#fb7185" // mobile unit (red)
                          : "#e5e7eb"; // static building (near-white)
                  }}
                  nodeStrokeColor="#ffffff"
                  nodeStrokeWidth={10}
                  nodeBorderRadius={2}
                  className="!rounded !border !border-border/50"
                />
              </ReactFlow>
            </div>
            {focusedUnit && (
              <UnitModelPanel
                enginePath={enginePath}
                dataDir={dataDir}
                gameArchive={gameArchive}
                unitId={focusedUnit}
                unit={unitByName.get(focusedUnit)}
                onClose={() => setFocusedUnit(null)}
              />
            )}
          </div>
        </>
      )}
    </div>
  );
}

/**
 * Refits the viewport whenever `dep` (the active faction + focused unit) changes,
 * so a focus subset — or the restored full tree — lands centred and framed. When
 * focused, `focusIds` restricts the frame to the focus subset, since the other
 * nodes stay mounted (faded out) to animate. The 400ms pan runs alongside the
 * node slide; reduced motion (`instant`) snaps instead. The panel beside the
 * tree opens and closes with the focus, which resizes the view after that first
 * fit, so the frame is made again when the new size arrives. Rendered inside
 * ReactFlow so it can reach the flow store; renders nothing.
 */
function FocusRefit({
  dep,
  focusIds,
  instant,
  refitOnResize,
}: {
  dep: string;
  focusIds: string[] | null;
  instant: boolean;
  refitOnResize: RefObject<boolean>;
}) {
  const { fitView } = useReactFlow();
  const width = useViewportStore((view) => view.width);
  const height = useViewportStore((view) => view.height);
  const panelOpen = focusIds != null;
  const panelWasOpen = useRef(panelOpen);
  const frameUnits = () =>
    fitView({
      padding: 0.15,
      minZoom: 0.08,
      maxZoom: 1,
      duration: instant ? 0 : 400,
      ...(focusIds ? { nodes: focusIds.map((id) => ({ id })) } : {}),
    });
  // biome-ignore lint/correctness/useExhaustiveDependencies: refit is keyed on the focus/faction `dep` only, not on the recreated `fitView`/latest args
  useEffect(() => {
    refitOnResize.current = panelOpen !== panelWasOpen.current;
    panelWasOpen.current = panelOpen;
    // Defer a frame so the new node positions are committed before we frame them.
    const raf = requestAnimationFrame(frameUnits);
    return () => cancelAnimationFrame(raf);
  }, [dep]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the view's size changes and at no other time
  useEffect(() => {
    if (!refitOnResize.current) return;
    refitOnResize.current = false;
    frameUnits();
  }, [width, height]);
  return null;
}

/**
 * Search box with a results list under it. Picking a result (click, or Enter on
 * the highlighted one) focuses that unit, so the tree frames it and the panel
 * shows its stats. Arrow keys move the highlight. Escape clears the box, and
 * only once it is empty does Escape reach the drawer's own handler that leaves
 * focus mode.
 */
function UnitSearch({
  candidates,
  query,
  onQueryChange,
  onPick,
}: {
  candidates: { id: string; label: string }[];
  query: string;
  onQueryChange: (q: string) => void;
  onPick: (id: string) => void;
}) {
  const { t } = useLingui();
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [highlighted, setHighlighted] = useState(0);
  const results = useMemo(
    () => searchUnits(query, candidates),
    [query, candidates],
  );
  const showList = open && query.trim() !== "";
  const optionId = (i: number) => `${listId}-${i}`;

  const pick = (id: string) => {
    onPick(id);
    onQueryChange("");
    setOpen(false);
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape" && query !== "") {
      e.stopPropagation();
      onQueryChange("");
    } else if (e.key === "ArrowDown" && results.length > 0) {
      e.preventDefault();
      setOpen(true);
      setHighlighted((highlighted + 1) % results.length);
    } else if (e.key === "ArrowUp" && results.length > 0) {
      e.preventDefault();
      setOpen(true);
      setHighlighted((highlighted - 1 + results.length) % results.length);
    } else if (e.key === "Enter" && showList && results[highlighted]) {
      e.preventDefault();
      pick(results[highlighted].id);
    }
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: only closes the list when focus leaves the box and its results, no role of its own
    <div
      className="relative ml-auto w-64 max-w-full"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
    >
      <Input
        type="search"
        role="combobox"
        aria-expanded={showList}
        aria-controls={listId}
        aria-activedescendant={
          showList && results.length > 0 ? optionId(highlighted) : undefined
        }
        aria-autocomplete="list"
        aria-label={t`Search units`}
        placeholder={t`Search units`}
        value={query}
        onChange={(e) => {
          onQueryChange(e.target.value);
          setHighlighted(0);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
      />
      {showList && (
        <div
          id={listId}
          role="listbox"
          aria-label={t`Matching units`}
          className="absolute right-0 left-0 z-20 mt-1 max-h-72 overflow-y-auto rounded-lg border border-border/50 bg-card p-1 text-sm shadow-lg"
        >
          {results.length === 0 ? (
            <p className="px-2 py-1.5 text-muted-foreground">
              <Trans>No units match.</Trans>
            </p>
          ) : (
            results.map((r, i) => (
              <div
                key={r.id}
                id={optionId(i)}
                role="option"
                tabIndex={-1}
                aria-selected={i === highlighted}
                className={cn(
                  "flex cursor-pointer flex-col rounded px-2 py-1.5 hover:bg-accent",
                  i === highlighted && "bg-accent",
                )}
                // mousedown, so the pick lands before the input's blur closes the list
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(r.id);
                }}
              >
                <span className="truncate">{r.label}</span>
                <span className="truncate font-mono text-xs text-muted-foreground">
                  {r.id}
                </span>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}

/** Colour/line key for the build graph, shown above the canvas. */
function BuildTreeLegend() {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
      <span className="flex items-center gap-1.5">
        <span className="inline-block size-3 rounded-sm border-2 border-blue-400/80" />
        <Trans>Commander</Trans>
      </span>
      <span className="flex items-center gap-1.5">
        <span className="inline-block size-3 rounded-sm border-2 border-yellow-400/70" />
        <Trans>Builder</Trans>
      </span>
      <span className="flex items-center gap-1.5">
        <span className="inline-block size-3 rounded-sm border-2 border-rose-400/60" />
        <Trans>Unit</Trans>
      </span>
      <span className="flex items-center gap-1.5">
        <span className="inline-block size-3 rounded-sm border-2 border-slate-400/50" />
        <Trans>Building</Trans>
      </span>
      <span className="flex items-center gap-1.5">
        <span className="inline-block h-0.5 w-4 rounded bg-green-400" />
        <Trans>Builds (hover)</Trans>
      </span>
      <span className="flex items-center gap-1.5">
        <span className="inline-block h-0.5 w-4 rounded bg-yellow-400" />
        <Trans>Built by (hover)</Trans>
      </span>
      <span className="flex items-center gap-1.5">
        <span className="inline-block h-0 w-4 border-t-2 border-dashed border-muted-foreground/70" />
        <Trans>Also buildable by</Trans>
      </span>
    </div>
  );
}
