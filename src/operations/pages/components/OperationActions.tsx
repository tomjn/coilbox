import { Trans, useLingui } from "@lingui/react/macro";
import { Button, buttonVariants, cn, useDrawer } from "@picoframe/frame";
import { Link, useNavigate } from "react-router";
import { ConfirmPopover } from "@/components/ConfirmPopover";
import { describeError } from "@/i18n/uiError";
import { BUTTON_CLASS } from "../../../campaign/pages/components/CampaignStage";
import { conquestDelete } from "../../../conquest/bindings";
import { encodeConquestChallenge } from "../../../conquest/challenge";
import {
  refreshGalaxies,
  useConquestState,
  useGalaxies,
} from "../../../conquest/conquests";
import { removeHandmadeMap } from "../../../conquest/handmade/library";
import { refreshHandmadeMaps } from "../../../conquest/handmade/useHandmadeMaps";
import {
  GalaxyChallengeShare,
  HandmadeChallengeShare,
} from "../../../conquest/pages/components/ConquestShare";
import {
  abandonDescription,
  heldPercent,
  territoryPercent,
} from "../../../conquest/pages/components/conquestFacts";
import type { useMapExport } from "../../../conquest/pages/components/MapExport";
import { useUnitsyncScan } from "../../../content/config";
import { usePreferredTarget } from "../../../play/config";
import { resolveGameByShortname } from "../../../play/installedGames";
import { RunSetupForm } from "../../../runlite/pages/components/RunSetupForm";
import { RunChallengeShare } from "../../../runlite/pages/components/RunShare";
import { useRuns } from "../../../runlite/runs";
import { type Operation, operationTitle } from "../../operations";

const SECONDARY = { variant: "secondary", className: BUTTON_CLASS } as const;

/** What the buttons need from the page that holds the stage. */
export interface ActionServices {
  /** Say what failed, or clear what was said. The page shows it as a banner. */
  report: (message: string | null) => void;
  mapExport: ReturnType<typeof useMapExport>;
  /** The map editor is not hidden by the profile. */
  canEditMaps: boolean;
  /** The modes the profile hides. Their routes are gated, so no button goes there. */
  hidden: { conquest: boolean; warpath: boolean };
}

function LinkButton({
  to,
  primary,
  children,
}: {
  to: string;
  primary?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Link
      to={to}
      className={cn(
        buttonVariants({ variant: primary ? "default" : "secondary" }),
        BUTTON_CLASS,
      )}
    >
      {children}
    </Link>
  );
}

/**
 * The stage's buttons for the selected operation. The first is what there is to
 * do next, because Enter presses it. Each does what its counterpart on the old
 * Conquest and Warpath lists did, with the same confirm wording.
 */
export function OperationActions({
  op,
  services,
}: {
  op: Operation;
  services: ActionServices;
}) {
  switch (op.kind) {
    case "conquest":
      return <ConquestActions op={op} services={services} />;
    case "warpath":
      return <WarpathActions op={op} services={services} />;
    case "map":
      return <MapActions op={op} services={services} />;
    case "lost":
      return <LostActions op={op} services={services} />;
  }
}

type Of<K extends Operation["kind"]> = Extract<Operation, { kind: K }>;

/** Clear a conquest's save, keeping its map. Says why when it fails. */
function useAbandonConquest(report: ActionServices["report"]) {
  const { t } = useLingui();
  const { saveFor } = useConquestState();
  return async (id: string) => {
    report(null);
    try {
      await saveFor(id, undefined);
    } catch (e) {
      const reason = describeError(e);
      report(t`The conquest was not abandoned. ${reason}`);
    }
  };
}

function ConquestActions({
  op,
  services,
}: {
  op: Of<"conquest">;
  services: ActionServices;
}) {
  const { t } = useLingui();
  const drawer = useDrawer();
  const { refresh } = useGalaxies();
  const { saveFor } = useConquestState();
  const abandon = useAbandonConquest(services.report);
  const { galaxy, state } = op;
  const galaxyTitle = operationTitle(op);
  const title = galaxyTitle;
  const route = `/conquest/${encodeURIComponent(galaxy.id)}`;
  const active = state?.status === "active";
  // Only a generated map carries the seed a challenge code needs.
  const shareable = encodeConquestChallenge(galaxy) !== null;
  const local = op.source === "local";
  const deletable = local && !active;
  const percent = state ? territoryPercent(galaxy, state) : 0;

  const del = async () => {
    services.report(null);
    try {
      // The conquest first, so a map that cannot be deleted leaves a map to
      // start again on and not a save with no map.
      if (state) await saveFor(galaxy.id, undefined);
      await conquestDelete({ id: galaxy.id });
      await refreshGalaxies();
      refresh();
    } catch (e) {
      const reason = describeError(e);
      services.report(t`"${title}" was not deleted. ${reason}`);
    }
  };

  return (
    <>
      <LinkButton to={route} primary>
        {!state ? (
          <Trans>Start</Trans>
        ) : active ? (
          <Trans>Continue</Trans>
        ) : (
          <Trans>View</Trans>
        )}
      </LinkButton>
      {shareable && (
        <Button
          {...SECONDARY}
          onClick={() =>
            drawer.open({
              title: t`Share challenge`,
              width: "26rem",
              content: <GalaxyChallengeShare galaxy={galaxy} title={title} />,
            })
          }
        >
          <Trans>Share</Trans>
        </Button>
      )}
      {state && active && (
        <ConfirmPopover
          triggerProps={SECONDARY}
          heading={t`Abandon the conquest on ${galaxyTitle}?`}
          description={abandonDescription(state, percent)}
          confirmLabel={t`Abandon conquest`}
          busyLabel={t`Abandoning…`}
          onConfirm={() => abandon(galaxy.id)}
        >
          <Trans>Abandon</Trans>
        </ConfirmPopover>
      )}
      {deletable && (
        <ConfirmPopover
          triggerProps={SECONDARY}
          heading={t`Delete ${galaxyTitle}?`}
          description={t`This deletes the map from your computer. It cannot be undone.`}
          confirmLabel={t`Delete map`}
          busyLabel={t`Deleting…`}
          onConfirm={del}
        >
          <Trans>Delete</Trans>
        </ConfirmPopover>
      )}
      {/* A bundled map cannot be deleted, so a finished conquest on it is
          cleared here, as the old list let a player do. */}
      {state && !active && !local && (
        <ConfirmPopover
          triggerProps={SECONDARY}
          heading={t`Abandon the conquest on ${galaxyTitle}?`}
          description={abandonDescription(state, percent)}
          confirmLabel={t`Abandon conquest`}
          busyLabel={t`Abandoning…`}
          onConfirm={() => abandon(galaxy.id)}
        >
          <Trans>Abandon</Trans>
        </ConfirmPopover>
      )}
    </>
  );
}

function WarpathActions({
  op,
  services,
}: {
  op: Of<"warpath">;
  services: ActionServices;
}) {
  const { t } = useLingui();
  const drawer = useDrawer();
  const { deleteRun } = useRuns();
  const { run, id } = op;
  const { status, hull, maxHull } = run.progress;
  const runName = run.name;
  const label =
    status === "won"
      ? t`Warpath complete`
      : status === "lost"
        ? t`Warpath ended`
        : t`Warpath in progress`;
  const progressText =
    status === "active" ? t`health ${hull}/${maxHull}` : label.toLowerCase();
  const abandon = async () => {
    services.report(null);
    try {
      await deleteRun(id);
    } catch (e) {
      const reason = describeError(e);
      services.report(t`The warpath was not abandoned. ${reason}`);
    }
  };

  return (
    <>
      <LinkButton to={`/warpath/${encodeURIComponent(id)}`} primary>
        {status === "active" ? <Trans>Continue</Trans> : <Trans>View</Trans>}
      </LinkButton>
      <Button
        {...SECONDARY}
        onClick={() =>
          drawer.open({
            title: t`Share challenge`,
            width: "26rem",
            content: <RunChallengeShare run={run} />,
          })
        }
      >
        <Trans>Share</Trans>
      </Button>
      <ConfirmPopover
        triggerProps={SECONDARY}
        heading={t`Abandon ${runName}?`}
        description={t`This deletes the warpath for good, including its progress (${progressText}). It cannot be undone.`}
        confirmLabel={t`Abandon warpath`}
        busyLabel={t`Abandoning…`}
        onConfirm={abandon}
      >
        <Trans>Abandon</Trans>
      </ConfirmPopover>
    </>
  );
}

function MapActions({
  op,
  services,
}: {
  op: Of<"map">;
  services: ActionServices;
}) {
  const { t } = useLingui();
  const drawer = useDrawer();
  const navigate = useNavigate();
  const { target } = usePreferredTarget();
  const scan = useUnitsyncScan(target?.enginePath, target?.dataDir);
  const abandon = useAbandonConquest(services.report);
  const { map, state } = op;
  const mapTitle = map.title;
  const imported = map.source === "imported";
  const route = `/conquest/${encodeURIComponent(map.id)}`;
  const active = state?.status === "active";
  const percent = state ? heldPercent(state) : 0;

  const remove = async () => {
    services.report(null);
    try {
      await removeHandmadeMap(map.id);
      await refreshHandmadeMaps();
    } catch (e) {
      const title = mapTitle;
      const reason = describeError(e);
      services.report(t`"${title}" was not removed. ${reason}`);
    }
  };

  const startWarpath = () => {
    // The game as unitsync names it, which is what the form preselects by.
    const game = resolveGameByShortname(map.game, scan.data?.games ?? []);
    drawer.open({
      title: t`New warpath`,
      width: "30rem",
      content: (
        <RunSetupForm
          initialGameName={game?.name}
          initialMapId={map.id}
          onStarted={(id) => {
            drawer.close();
            navigate(`/warpath/${encodeURIComponent(id)}`);
          }}
        />
      ),
    });
  };

  return (
    <>
      {!services.hidden.conquest &&
        (state || map.conquest ? (
          <LinkButton to={route} primary>
            {!state ? (
              <Trans>Start conquest</Trans>
            ) : active ? (
              <Trans>Continue</Trans>
            ) : (
              <Trans>View</Trans>
            )}
          </LinkButton>
        ) : (
          <Button disabled className={BUTTON_CLASS}>
            <Trans>Start conquest</Trans>
          </Button>
        ))}
      {map.warpath && !services.hidden.warpath && (
        <Button {...SECONDARY} onClick={startWarpath}>
          <Trans>Start warpath</Trans>
        </Button>
      )}
      {state && (
        <Button
          {...SECONDARY}
          onClick={() =>
            drawer.open({
              title: t`Share challenge`,
              width: "26rem",
              content: <HandmadeChallengeShare map={map} state={state} />,
            })
          }
        >
          <Trans>Share</Trans>
        </Button>
      )}
      {imported && services.canEditMaps && (
        <LinkButton to={`/map-editor/${encodeURIComponent(map.id)}`}>
          <Trans>Edit map</Trans>
        </LinkButton>
      )}
      {imported && (
        <Button
          {...SECONDARY}
          disabled={services.mapExport.busy}
          onClick={() => services.mapExport.run(map)}
        >
          <Trans>Export</Trans>
        </Button>
      )}
      {state ? (
        <ConfirmPopover
          triggerProps={SECONDARY}
          heading={t`Abandon the conquest on ${mapTitle}?`}
          description={abandonDescription(state, percent)}
          confirmLabel={t`Abandon conquest`}
          busyLabel={t`Abandoning…`}
          onConfirm={() => abandon(map.id)}
        >
          <Trans>Abandon</Trans>
        </ConfirmPopover>
      ) : (
        imported && (
          <ConfirmPopover
            triggerProps={SECONDARY}
            heading={t`Remove ${mapTitle}?`}
            description={t`This deletes the imported map from your computer. To play it again you would have to import it again. It cannot be undone.`}
            confirmLabel={t`Remove map`}
            busyLabel={t`Removing…`}
            onConfirm={remove}
          >
            <Trans>Remove</Trans>
          </ConfirmPopover>
        )
      )}
    </>
  );
}

function LostActions({
  op,
  services,
}: {
  op: Of<"lost">;
  services: ActionServices;
}) {
  const { t } = useLingui();
  const abandon = useAbandonConquest(services.report);
  const title = operationTitle(op);
  const turn = op.state.turn;
  return (
    <ConfirmPopover
      triggerProps={SECONDARY}
      heading={t`Abandon the conquest on ${title}?`}
      description={t`This deletes the conquest for good, including its progress (turn ${turn}). It cannot be undone, and it cannot carry on if the map comes back.`}
      confirmLabel={t`Abandon conquest`}
      busyLabel={t`Abandoning…`}
      onConfirm={() => abandon(op.id)}
    >
      <Trans>Abandon</Trans>
    </ConfirmPopover>
  );
}
