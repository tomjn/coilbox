/**
 * Publish in the Compile page's Package menu (issue #6099): shows what would be
 * sent, then compiles, writes, packages, installs and scans the map as Test
 * play does, sends the hub its facts and pictures and uploads the archive. Nothing
 * leaves the machine until the button inside the popover is pressed.
 */

import type { MessageDescriptor } from "@lingui/core";
import { i18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button, Input } from "@picoframe/frame";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Square, Upload } from "lucide-react";
import { type RefObject, useEffect, useId, useState } from "react";
import { useNavigate } from "react-router";
import { Field } from "@/components/Field";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from "@/components/ui/popover";
import { unitsyncUploadFacts } from "@/content/bindings";
import { useHubAccount } from "@/hub/account";
import {
  type ArchiveFacts,
  cancelArchiveUpload,
  startArchiveUpload,
} from "@/hub/archiveUploads";
import { useHubUrl } from "@/hub/config";
import { beginManualSend, endManualSend } from "@/hub/manualSend/grant";
import { fetchMapVersions } from "@/hub/maps/versions";
import {
  liveBulkTools,
  sendMapFactsFirst,
  sendMapPictures,
} from "@/hub/upload/bulkMaps";
import { describeUploadEnd } from "@/hub/upload/messages";
import {
  followArchiveUploads,
  linksFor,
  readArchiveUploads,
  rememberUpload,
  type UploadSubject,
  useArchiveUploads,
} from "@/hub/upload/store";
import { describeError } from "@/i18n/uiError";
import { formatBytes, formatList } from "@/lib/format";
import { basename } from "@/lib/helpers";
import { usePreferredTarget } from "@/play/config";
import { mcFileStamps, mcInspectProject, mcPackageList } from "../../bindings";
import { type PackageFormat, publishedFileName } from "../../publishName";
import { runSteps, TestPlayStopped, type TestStep } from "../../testPlay";
import { BarTip } from "./BarTip";
import { HelpTip } from "./Help";
import { type TestPlayStages, useInstallSteps } from "./installSteps";

export type PublishStepId =
  | "compile"
  | "write"
  | "package"
  | "install"
  | "scan"
  | "facts"
  | "pictures"
  | "upload";

export interface PublishEnding {
  title: string;
  body?: string;
  link?: { url: string; label: string };
  failed: boolean;
  /** The hub holds this name and version, so the next step is a new version. */
  newVersion?: boolean;
}

export type PublishState =
  | { state: "idle" }
  | { state: "running"; step: PublishStepId; opId?: string }
  | { state: "ended"; step: PublishStepId; ending: PublishEnding };

const STEP_RUNNING: Record<PublishStepId, MessageDescriptor> = {
  compile: msg`Compiling…`,
  write: msg`Writing the map files…`,
  package: msg`Packaging…`,
  install: msg`Installing…`,
  scan: msg`Scanning for the map…`,
  facts: msg`Sending the map's details to the hub…`,
  pictures: msg`Sending the map's pictures to the hub…`,
  upload: msg`Uploading…`,
};

const STEP_NAME: Record<PublishStepId, MessageDescriptor> = {
  compile: msg`Compile`,
  write: msg`Write`,
  package: msg({ message: "Package", context: "package a map" }),
  install: msg`Install`,
  scan: msg`Scan`,
  facts: msg`Send the map's details`,
  pictures: msg`Send the map's pictures`,
  upload: msg`Upload`,
};

/** A title and what follows it, which may be missing. */
function sentences(first?: string, second?: string): string {
  if (!first || !second) return first || second || "";
  return /[.!?…]$/.test(first) ? `${first} ${second}` : `${first}. ${second}`;
}

/** The hub refused the map's facts. */
class FactsRefused extends Error {
  constructor(
    said: string,
    readonly mapName: string,
    readonly conflict: boolean,
  ) {
    super(said);
  }
}

/** Publish in the Package menu, saying why when it is off. */
export function PublishItem({
  ready,
  compiled,
  blocked,
  busy,
  onOpen,
}: {
  /** The form holds enough to compile, and nothing else is running. */
  ready: boolean;
  /** The map has been compiled. */
  compiled: boolean;
  /** The problems list has an error, which also turns Package off. */
  blocked: boolean;
  /** It is already publishing. */
  busy: boolean;
  onOpen: () => void;
}) {
  const { t } = useLingui();
  const navigate = useNavigate();
  const account = useHubAccount(useHubUrl());
  const signedOut = !account.loading && !account.signedIn;
  const why = signedOut
    ? account.unknown
      ? t`Coilbox could not check your hub sign-in. Open the hub settings.`
      : t`Sign in to the hub to publish this map.`
    : blocked
      ? t`Fix the errors in the problems list to publish the map.`
      : undefined;
  const button = (
    <Button
      size="sm"
      variant="ghost"
      className="w-full justify-start"
      disabled={
        !signedOut &&
        (account.loading || !ready || !compiled || blocked || busy)
      }
      onClick={() => (signedOut ? navigate("/settings/hub") : onOpen())}
    >
      <Upload /> <Trans>Publish</Trans>
    </Button>
  );
  return why ? <BarTip tip={why}>{button}</BarTip> : button;
}

/** How far publishing has got, or how it ended, with its Cancel. */
export function PublishStatus({
  state,
  stopping,
}: {
  state: PublishState;
  /** Set to stop before the next step. */
  stopping: RefObject<boolean>;
}) {
  const { t } = useLingui();
  const uploads = useArchiveUploads();
  if (state.state === "idle") return null;

  function cancel() {
    stopping.current = true;
    if (state.state === "running" && state.opId) {
      void cancelArchiveUpload(state.opId).catch(() => {});
    }
  }

  const sending =
    state.state === "running" && state.opId
      ? uploads.find((u) => u.opId === state.opId)
      : undefined;
  const ending = state.state === "ended" ? state.ending : undefined;
  let progress = "";
  if (state.state === "running") {
    if (sending?.phase === "reserving") {
      progress = t`Asking the hub to take the file…`;
    } else if (sending?.phase === "waiting") {
      progress = t`Waiting for the hub to list it…`;
    } else if (sending?.phase === "sending") {
      const sent = formatBytes(sending.sent);
      const size = formatBytes(sending.size);
      progress = t`Uploading ${sent} of ${size}…`;
    } else progress = i18n._(STEP_RUNNING[state.step]);
  }

  return (
    <div
      role="status"
      className={`flex shrink-0 flex-wrap items-center gap-2 border-t border-border bg-card px-3 py-1.5 text-xs ${
        ending?.failed ? "text-destructive" : "text-muted-foreground"
      }`}
    >
      <span className="break-words">
        {progress || sentences(ending?.title, ending?.body)}
      </span>
      {ending?.link && <HubLink link={ending.link} />}
      {/* The compile has a Cancel of its own. */}
      {state.state === "running" && state.step !== "compile" && (
        <Button size="sm" variant="outline" onClick={cancel}>
          <Square /> <Trans>Cancel</Trans>
        </Button>
      )}
    </div>
  );
}

/**
 * The panel PublishItem opens, and the publishing itself. It is apart from the
 * item because the menu that holds the item shuts.
 */
export function PublishPopover<Compiled>({
  open,
  onOpenChange: setOpen,
  anchor,
  onCloseAutoFocus,
  stopping,
  stages,
  state,
  onState,
  ready,
  blocked,
  map,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  anchor: RefObject<HTMLElement | null>;
  onCloseAutoFocus: (e: Event) => void;
  stopping: RefObject<boolean>;
  stages: TestPlayStages<Compiled>;
  state: PublishState;
  onState: (state: PublishState) => void;
  /** The form holds enough to compile, and nothing else is running. */
  ready: boolean;
  /** The problems list has an error, which also turns Package off. */
  blocked: boolean;
  map: PublishMap;
}) {
  const { t } = useLingui();
  const hubUrl = useHubUrl();
  const { target } = usePreferredTarget();
  const installSteps = useInstallSteps<Compiled>();
  const versionId = useId();
  const busy = state.state === "running";

  async function publish() {
    if (!target) return;
    const { enginePath, dataDir } = target;
    stopping.current = false;
    setOpen(false);
    const installed = installSteps(stages, target);
    let facts: ArchiveFacts | undefined;
    let path = "";
    let grant: string | null = null;
    let ending: PublishEnding | undefined;
    /** Why the hub is missing some of the map's pictures. */
    let noPictures: string | null = null;
    const release = async () => {
      const held = grant;
      grant = null;
      if (!held) return;
      await endManualSend(held).catch((e: unknown) => {
        console.warn("could not end hub upload grant", e);
      });
    };

    const sendFacts = async () => {
      const { mapName, path: archive } = installed.scanned;
      const read = await unitsyncUploadFacts({
        enginePath,
        dataDir,
        map: mapName,
      });
      if (!read.facts) {
        throw new Error(
          read.problem ??
            read.errors[0] ??
            t`Coilbox could not find the file for this map.`,
        );
      }
      // Installed as `<output name>.<format>`, whatever the version.
      const stem = basename(archive).replace(/\.sd[z7]$/i, "");
      facts = {
        ...read.facts,
        filename: publishedFileName(stem, read.facts.version, map.format),
      };
      path = read.path ?? archive;
      grant = await beginManualSend({
        kind: "map",
        map_name: facts.internal_name,
      });
      let conflict = false;
      const problem = await sendMapFactsFirst(
        { hubUrl, enginePath, dataDir },
        mapName,
        grant,
        {
          sendFacts: async (...args) => {
            const report = await liveBulkTools.sendFacts(...args);
            conflict = report.problems[0]?.outcome === "conflict";
            return report;
          },
        },
      );
      if (problem) throw new FactsRefused(problem, mapName, conflict);
    };

    const sendPictures = async () => {
      if (!grant) return;
      noPictures = await sendMapPictures(
        { hubUrl, enginePath, dataDir },
        installed.scanned.mapName,
        grant,
      );
    };

    const upload = async () => {
      if (!facts || !grant) return;
      const label = facts.internal_name;
      const subject: UploadSubject = { kind: "map", label, mapName: label };
      await followArchiveUploads();
      const started = await startArchiveUpload(hubUrl, path, facts, grant);
      rememberUpload(started, subject);
      await release();
      onState({ state: "running", step: "upload", opId: started.opId });
      // Cancel pressed while the upload was starting, before its id was known.
      if (stopping.current) await cancelArchiveUpload(started.opId);
      const outcome = await liveBulkTools.ended(started.opId);
      const ended = readArchiveUploads().find((u) => u.opId === started.opId);
      const links = ended
        ? await linksFor(ended, subject)
        : { listed: null, game: null };
      const said = describeUploadEnd(
        outcome,
        { kind: "map", name: label },
        links,
        ended?.heldAlready,
      );
      ending = {
        title: said.title,
        body: said.body,
        link: said.link,
        failed: outcome.kind === "stopped",
      };
      if (outcome.kind === "listed" && noPictures) {
        ending.body = sentences(
          said.body,
          sentences(
            t`The hub did not get all of the map's pictures.`,
            noPictures,
          ),
        );
      }
      if (outcome.kind !== "stopped") return;
      if (outcome.code === "not_owner") {
        ending.body = t`This map belongs to another account on the hub, so its name must change.`;
        ending.link = undefined;
      }
      const check = outcome.duplicate?.check;
      if (check === "name_version" || check === "filename") {
        ending.body = sentences(
          said.body,
          t`Give it a new version and publish again.`,
        );
        ending.newVersion = true;
      }
    };

    const steps: TestStep<PublishStepId>[] = [
      ...installed.steps.map((step) => ({
        ...step,
        id: step.id as PublishStepId,
      })),
      { id: "facts" as const, run: sendFacts },
      { id: "pictures" as const, run: sendPictures },
      { id: "upload" as const, run: upload },
    ].map((step) => ({
      ...step,
      run: async () => {
        if (stopping.current) throw new TestPlayStopped();
        await step.run();
      },
    }));

    let step: PublishStepId = "compile";
    // The first step begins by looking for changed source files, and publishing
    // could be started again then.
    onState({ state: "running", step });
    const end = await runSteps(steps, (id) => {
      step = id;
      onState({ state: "running", step: id });
    });
    await release();

    if (end.state === "stopped") {
      ending = { title: t`Publishing stopped.`, failed: false };
    } else if (end.state === "failed") {
      const { error } = end;
      const stepName = i18n._(STEP_NAME[end.step]);
      if (error instanceof FactsRefused && error.conflict) {
        const { mapName } = error;
        ending = {
          title: t`The hub already has ${mapName}`,
          body: sentences(
            error.message,
            t`Give it a new version and publish again.`,
          ),
          failed: true,
          newVersion: true,
        };
      } else {
        ending = {
          title: t`Publishing stopped at ${stepName}.`,
          body: describeError(error),
          failed: true,
        };
      }
    }
    if (!ending) return;
    onState({ state: "ended", step, ending });
    if (ending.newVersion) setOpen(true);
  }

  const refusal =
    state.state === "ended" && state.ending.newVersion
      ? state.ending
      : undefined;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor virtualRef={anchor} />
      <PopoverContent
        side="top"
        align="end"
        className="flex w-80 flex-col gap-3 text-sm"
        onCloseAutoFocus={onCloseAutoFocus}
        // The first thing to take focus is otherwise the help button, whose
        // tooltip would then open over the popover.
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          document.getElementById(versionId)?.focus();
        }}
      >
        <PublishPanel
          map={map}
          hubUrl={hubUrl}
          versionId={versionId}
          refusal={refusal}
          disabled={!target || !ready || blocked || busy}
          noEngine={!target}
          onPublish={() => void publish()}
        />
      </PopoverContent>
    </Popover>
  );
}

/** What the popover says about the map that would be sent. */
export interface PublishMap {
  /** The form's Name field, which may be empty. */
  name: string;
  /** The form's Version field, which may be empty. */
  version: string;
  /** Writes the Version field, which mapinfo.lua takes before packaging. */
  onVersion: (version: string) => void;
  outDir: string;
  outSuffix: string;
  /** The folder a written mapinfo.lua starts from. */
  folder: string;
  seedFrom: string | null;
  /** The last package, when nothing has been written since. */
  packagePath?: string;
  /** The kind of archive it is packaged as. */
  format: PackageFormat;
}

function PublishPanel({
  map,
  hubUrl,
  versionId,
  refusal,
  disabled,
  noEngine,
  onPublish,
}: {
  map: PublishMap;
  hubUrl: string;
  versionId: string;
  refusal?: PublishEnding;
  disabled: boolean;
  noEngine: boolean;
  onPublish: () => void;
}) {
  const { t } = useLingui();
  const { outDir, outSuffix, folder, seedFrom, packagePath, format } = map;

  // What mapinfo.lua already says, which an empty field leaves as it is.
  const [written, setWritten] = useState<{ name: string; version: string }>();
  useEffect(() => {
    let live = true;
    const opts = {
      outDir,
      seedFrom: seedFrom ?? undefined,
      images: [],
      metalmap: "",
      featuresFile: "",
      folder,
    };
    mcInspectProject({ opts })
      .then((facts) => {
        const at = (path: string) =>
          facts.mapinfo?.entries.find((e) => e.path === path)?.value?.trim() ??
          "";
        if (live) setWritten({ name: at("name"), version: at("version") });
      })
      .catch(() => {
        if (live) setWritten({ name: "", version: "" });
      });
    return () => {
      live = false;
    };
  }, [outDir, seedFrom, folder]);

  const name = map.name.trim() || written?.name || outSuffix;
  const version = map.version.trim() || written?.version || "";
  const label = [name, version].filter(Boolean).join(" ");

  const [held, setHeld] = useState<{ versions?: string[]; problem?: string }>(
    {},
  );
  const read = written !== undefined;
  useEffect(() => {
    if (!read) return;
    const abort = new AbortController();
    setHeld({});
    fetchMapVersions(hubUrl, name, abort.signal)
      .then((versions) => {
        if (!abort.signal.aborted) setHeld({ versions });
      })
      .catch((e: unknown) => {
        if (!abort.signal.aborted) setHeld({ problem: describeError(e) });
      });
    return () => abort.abort();
  }, [hubUrl, name, read]);

  const [size, setSize] = useState<{ bytes: number; packed: boolean }>();
  useEffect(() => {
    let live = true;
    const found = packagePath
      ? mcFileStamps({ paths: [packagePath] }).then(({ stamps }) => ({
          // A stamp is `<modified>:<length>`.
          bytes: Number(stamps[0]?.split(":")[1]),
          packed: true,
        }))
      : mcPackageList({ outDir, outSuffix }).then(({ files }) => ({
          bytes: files.reduce((sum, file) => sum + file.size, 0),
          packed: false,
        }));
    found
      .then((next) => {
        if (live && Number.isFinite(next.bytes)) setSize(next);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [packagePath, outDir, outSuffix]);

  const bytes = size ? formatBytes(size.bytes) : "";
  const versions = held.versions ? formatList(held.versions, "unit") : "";
  const rows: [string, string][] = [
    [
      t`On the hub`,
      held.problem ??
        (held.versions === undefined
          ? t`Asking the hub…`
          : versions
            ? t`Version ${versions}`
            : t`No version of this map yet`),
    ],
    [t`File`, publishedFileName(outSuffix, version, format)],
    [
      t`Size`,
      size === undefined
        ? t`Reading…`
        : size.packed
          ? bytes
          : t`${bytes} before compression`,
    ],
    [t`Hub`, hubUrl],
  ];

  return (
    <>
      {refusal && (
        <p role="alert" className="text-destructive">
          {sentences(refusal.title, refusal.body)}
        </p>
      )}
      <h3 className="break-words font-medium">{label}</h3>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
        {rows.map(([term, value]) => (
          <div key={term} className="contents">
            <dt className="text-muted-foreground">{term}</dt>
            <dd className="break-all">{value}</dd>
          </div>
        ))}
      </dl>
      <Field
        label={t`Version`}
        help={
          <HelpTip>
            <Trans>
              Raising the version changes the name the engine knows the map by.
              A lobby still open on the old version will not find the new one
              until it is chosen again.
            </Trans>
          </HelpTip>
        }
      >
        <Input
          id={versionId}
          value={map.version}
          placeholder={written?.version}
          onChange={(e) => map.onVersion(e.target.value)}
        />
      </Field>
      {noEngine && (
        <p className="text-xs text-destructive">
          <Trans>
            No engine is installed. Add one from Content to publish.
          </Trans>
        </p>
      )}
      <Button
        size="sm"
        className="h-auto whitespace-normal break-words py-1.5"
        disabled={disabled || !read}
        onClick={onPublish}
      >
        {t`Publish ${label}`}
      </Button>
    </>
  );
}

function HubLink({ link }: { link: { url: string; label: string } }) {
  return (
    <Button
      size="sm"
      variant="outline"
      onClick={() => openUrl(link.url).catch(() => {})}
    >
      {link.label}
    </Button>
  );
}
