import { Trans, useLingui } from "@lingui/react/macro";
import { Button, Input } from "@picoframe/frame";
import { open } from "@tauri-apps/plugin-dialog";
import {
  ArrowUp,
  Download,
  FolderOpen,
  Plus,
  RotateCw,
  Trash2,
} from "lucide-react";
import {
  type FormEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useState,
  useSyncExternalStore,
} from "react";
import { useLocation, useSearchParams } from "react-router";
import { ConfirmPopover } from "@/components/ConfirmPopover";
import { SettingList, SettingRow } from "@/components/SettingRow";
import { SlideDrawer } from "@/components/SlideDrawer";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { HUB_SKIN_PARAM } from "@/hub/config";
import { errorText } from "@/lib/helpers";
import { notify } from "../notify/notify";
import { reloadProfile } from "../profile/authoring";
import { getDistributionProfile, isHubEnabled } from "../profile/profile";
import {
  DISTRIBUTION,
  getActiveSkin,
  STANDARD,
  subscribeActiveSkin,
} from "./activeSkin";
import {
  type SkinEntry,
  skinAutoUpdate,
  skinList,
  skinStage,
  skinStageFolder,
} from "./bindings";
import {
  choiceInUse,
  hasDistributionLook,
  removeSkin,
  setShowAll,
  showAllOn,
  tryChoice,
} from "./choice";
import { isNarrowed } from "./combineProfile";
import { type DescribedSkin, describeBundled, describeSkin } from "./describe";
import { stageGithubSkin } from "./github";
import { HubSkinDrawer } from "./HubSkinDrawer";
import { githubPending } from "./linked";
import { installsAllowed, noteSkins } from "./offer";
import { ShowSkinOnHub } from "./ShowSkinOnHub";
import { type PendingSkin, SkinInstallDrawer } from "./SkinInstallDrawer";
import {
  applySkinUpdate,
  autoUpdateSkins,
  checkSkinUpdates,
  stageSkinUpdate,
  useSkinUpdates,
} from "./update";

/**
 * Settings > Skins: the looks Coilbox can wear. Picking one puts it on trial
 * (see `SkinTrialBar`). A skin is added from a zip file, a GitHub repo or a
 * folder, through the install drawer. A folder skin is read where it is, so its
 * row has a Reload button for a person editing it. A distribution's bundled
 * skins are listed too, with no Remove. A skin from GitHub has an Update button
 * when its repo has a newer release, and an auto-update switch (see `update.ts`).
 * A distribution that hides some of Coilbox also gets the "Show all of Coilbox"
 * switch. A skin from GitHub can be put on the hub, and a hub link opens that
 * listing here (issue #5805).
 *
 * Draws nothing when the profile locks the picker, since a direct link to the
 * section still reaches it.
 */
export default function SkinsSettings() {
  return installsAllowed() ? <SkinList /> : null;
}

function SkinList() {
  const { t } = useLingui();
  const {
    id: activeId,
    from,
    problem,
  } = useSyncExternalStore(subscribeActiveSkin, getActiveSkin);
  const [skins, setSkins] = useState<DescribedSkin[]>([]);
  const [entries, setEntries] = useState<SkinEntry[]>([]);
  const updates = useSkinUpdates();
  const [pending, setPending] = useState<PendingSkin>({
    staged: null,
    from: "",
  });
  const [repo, setRepo] = useState("");
  const [fetching, setFetching] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The repo being put on the hub, and the hub listing a link asked for.
  const [sharing, setSharing] = useState<string | null>(null);
  const [hubSkin, setHubSkin] = useState<string | null>(null);

  const [params, setParams] = useSearchParams();
  const linked = params.get(HUB_SKIN_PARAM);
  // A skin the deep-link handler downloaded, to ask about here.
  const arrived = (useLocation().state as { linkedSkin?: PendingSkin } | null)
    ?.linkedSkin;
  useEffect(() => {
    if (!linked && !arrived) return;
    // Instructions, so they leave the address and the history at once.
    const next = new URLSearchParams(params);
    next.delete(HUB_SKIN_PARAM);
    setParams(next, { replace: true, state: null });
    if (arrived) {
      // Staging it replaced whatever the drawer was asking about.
      setHubSkin(null);
      setSharing(null);
      setPending(arrived);
      return;
    }
    if (!linked || !isHubEnabled()) return;
    // A link does not replace what the player is looking at.
    if (!pending.staged && sharing === null && hubSkin === null) {
      setHubSkin(linked);
    } else if (hubSkin !== linked) {
      notify({
        title: t`Ignored a coilbox link`,
        body: t`Close the open panel, then open this link again.`,
        level: "error",
      });
    }
  }, [linked, arrived, params, setParams, pending, sharing, hubSkin, t]);

  const refresh = useCallback(async (): Promise<SkinEntry[]> => {
    try {
      const list = await skinList({});
      noteSkins(list);
      setEntries(list.items);
      setSkins(
        await Promise.all([
          ...list.bundled.map(describeBundled),
          // A new version on trial is shown as the skin it updates.
          ...list.items.filter((item) => !item.replaces).map(describeSkin),
        ]),
      );
      return list.items;
    } catch (e) {
      setError(errorText(e));
      return [];
    }
  }, []);
  useEffect(() => {
    void refresh().then(checkSkinUpdates);
  }, [refresh]);
  // Keeping an update deletes the old version, so the list changes.
  useEffect(() => {
    if (from === "setting") void refresh();
  }, [refresh, from]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const add = () =>
    run(async () => {
      const picked = await open({
        multiple: false,
        filters: [{ name: t`Skin`, extensions: ["zip"] }],
      });
      if (typeof picked !== "string") return;
      setPending({ staged: await skinStage({ path: picked }), from: picked });
    });

  const addFolder = () =>
    run(async () => {
      const picked = await open({ directory: true, multiple: false });
      if (typeof picked !== "string") return;
      setPending({
        staged: await skinStageFolder({ path: picked }),
        from: picked,
      });
    });

  const addFromGithub = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      setFetching(true);
      try {
        setPending(githubPending(await stageGithubSkin(repo)));
        setRepo("");
      } finally {
        setFetching(false);
      }
    });
  };

  const updateSkin = (entry: SkinEntry) =>
    run(async () => {
      const update = await stageSkinUpdate(entry);
      const { staged, source } = update;
      if (update.ask) {
        setPending(githubPending(update, entry));
        return;
      }
      await applySkinUpdate(entry, staged.token, null, source);
      await refresh();
    });

  const switchAutoUpdate = (entry: SkinEntry, on: boolean) =>
    run(async () => {
      const changed = await skinAutoUpdate({ id: entry.id, on });
      // Turned on, an update already found is applied now.
      if (on) await autoUpdateSkins([changed]);
      await refresh();
    });

  const inUse = choiceInUse();
  /** The id of the new version of `id` that is on trial, if one is. */
  const updateOf = (id: string) =>
    entries.find((entry) => entry.replaces === id)?.id;
  const control = (id: string, name: string) =>
    id === inUse || (inUse !== null && updateOf(id) === inUse) ? (
      <Badge variant="secondary">
        {from === "trial" ? <Trans>On trial</Trans> : <Trans>In use</Trans>}
      </Badge>
    ) : (
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={busy}
        aria-label={t`Try ${name}`}
        onClick={() => void run(() => tryChoice(id))}
      >
        <Trans>Try</Trans>
      </Button>
    );

  const own = getDistributionProfile().title ?? t`The distribution's own look`;
  const standard = t`Standard Coilbox`;

  return (
    <div className="space-y-4 pb-8">
      {problem && (
        <div role="alert" className="space-y-1 text-sm text-destructive">
          <p>
            <Trans>
              The skin you picked could not be used, so Coilbox started with its
              standard look.
            </Trans>
          </p>
          <p className="select-text break-words font-mono text-xs">{problem}</p>
        </div>
      )}
      {isNarrowed(getDistributionProfile()) && (
        <SettingList>
          <ShowAll
            disabled={busy}
            onChange={(on) => void run(() => setShowAll(on))}
          />
        </SettingList>
      )}
      <SettingList>
        {hasDistributionLook() && (
          <Row name={own}>{control(DISTRIBUTION, own)}</Row>
        )}
        <Row name={standard}>{control(STANDARD, standard)}</Row>
        {skins.map((skin) => {
          const { id, name, author } = skin;
          const ignored = skin.dropped.join(", ");
          const active = id === activeId;
          const bundled = skin.source.type === "bundled";
          const { source } = skin;
          const folder = source.type === "folder" ? source.path : null;
          const entry = entries.find((e) => e.id === id && !bundled);
          const github = entry?.source.type === "github" ? entry : null;
          const tag = github ? updates.get(id) : undefined;
          return (
            <Row
              key={`${source.type}:${id}`}
              name={name}
              details={
                <>
                  {folder && <p className="break-all font-mono">{folder}</p>}
                  {author && (
                    <p>
                      <Trans>By {author}</Trans>
                    </p>
                  )}
                  {skin.description && <p>{skin.description}</p>}
                  {tag && (
                    <p>
                      <Trans>Version {tag} is out.</Trans>
                    </p>
                  )}
                  {ignored && (
                    <p>
                      <Trans>
                        Coilbox ignores these settings in skin.json:
                      </Trans>{" "}
                      <span className="break-all font-mono">{ignored}</span>
                    </p>
                  )}
                  {skin.refusals.map((refusal) => (
                    <p key={refusal} className="text-destructive">
                      {refusal}
                    </p>
                  ))}
                </>
              }
            >
              {skin.refusals.length === 0 && control(id, name)}
              {github && tag && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  aria-label={t`Update ${name}`}
                  onClick={() => void updateSkin(github)}
                >
                  <Download aria-hidden />
                  <Trans>Update</Trans>
                </Button>
              )}
              {github && (
                <AutoUpdate
                  name={name}
                  on={github.autoUpdate}
                  disabled={busy}
                  onChange={(on) => void switchAutoUpdate(github, on)}
                />
              )}
              {github?.source.type === "github" && isHubEnabled() && (
                <ShareButton
                  name={name}
                  repo={github.source.repo}
                  disabled={busy}
                  onShare={setSharing}
                />
              )}
              {folder && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  aria-label={t`Reload ${name}`}
                  onClick={reloadProfile}
                >
                  <RotateCw aria-hidden />
                  <Trans>Reload</Trans>
                </Button>
              )}
              {!bundled && (
                <ConfirmPopover
                  triggerProps={{
                    variant: "ghost",
                    size: "sm",
                    disabled: busy,
                    "aria-label": t`Remove ${name}`,
                  }}
                  heading={t`Remove ${name}?`}
                  description={
                    <>
                      {active && (
                        <>
                          <Trans>Coilbox will reload without it.</Trans>{" "}
                        </>
                      )}
                      {folder ? (
                        <Trans>
                          Coilbox stops reading its folder and leaves the files
                          there. Add the folder again to get it back.
                        </Trans>
                      ) : source.type === "github" ? (
                        <Trans>
                          Add it from its GitHub repo again to get it back.
                        </Trans>
                      ) : (
                        <Trans>Add its zip file again to get it back.</Trans>
                      )}
                    </>
                  }
                  confirmLabel={t`Remove skin`}
                  busyLabel={t`Removing`}
                  onConfirm={() =>
                    run(async () => {
                      await removeSkin(id);
                      await refresh();
                    })
                  }
                >
                  <Trash2 aria-hidden />
                </ConfirmPopover>
              )}
            </Row>
          );
        })}
      </SettingList>
      {error && (
        <p
          role="alert"
          className="select-text break-words text-sm text-destructive"
        >
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-4">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => void add()}
        >
          <Plus aria-hidden />
          <Trans>Add a skin</Trans>
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => void addFolder()}
        >
          <FolderOpen aria-hidden />
          <Trans>Add from a folder</Trans>
        </Button>
        <form className="flex items-center gap-2" onSubmit={addFromGithub}>
          <Input
            className="h-8 w-64"
            aria-label={t`GitHub repo`}
            placeholder={t`GitHub repo, as owner/name`}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            value={repo}
            onChange={(e) => setRepo(e.target.value)}
          />
          <Button
            type="submit"
            variant="outline"
            size="sm"
            disabled={busy || !repo.trim()}
          >
            {fetching ? <Trans>Adding</Trans> : <Trans>Add from GitHub</Trans>}
          </Button>
        </form>
      </div>
      <SkinInstallDrawer
        {...pending}
        onClose={() => setPending((p) => ({ ...p, staged: null }))}
        onInstalled={() => void refresh()}
      />
      <HubSkinDrawer
        id={hubSkin}
        onClose={() => setHubSkin(null)}
        onPending={(next) => {
          setHubSkin(null);
          setPending(next);
        }}
      />
      <SlideDrawer
        open={sharing !== null}
        title={t`Show on the hub`}
        onClose={() => setSharing(null)}
      >
        {sharing !== null && <ShowSkinOnHub key={sharing} repo={sharing} />}
      </SlideDrawer>
    </div>
  );
}

/** The switch that lifts what the distribution hides. */
function ShowAll({
  disabled,
  onChange,
}: {
  disabled: boolean;
  onChange: (on: boolean) => void;
}) {
  const { t } = useLingui();
  const id = useId();
  const [on, setOn] = useState(showAllOn);
  return (
    <SettingRow id={id} label={t`Show all of Coilbox`}>
      <Switch
        id={id}
        checked={on}
        disabled={disabled}
        onCheckedChange={(next) => {
          setOn(next);
          onChange(next);
        }}
      />
    </SettingRow>
  );
}

function ShareButton({
  name,
  repo,
  disabled,
  onShare,
}: {
  name: string;
  repo: string;
  disabled: boolean;
  onShare: (repo: string) => void;
}) {
  const { t } = useLingui();
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      disabled={disabled}
      aria-label={t`Show on the hub: ${name}`}
      onClick={() => onShare(repo)}
    >
      <ArrowUp aria-hidden />
      <Trans>Show on the hub</Trans>
    </Button>
  );
}

/** A skin's auto-update switch, off unless the player turns it on. */
function AutoUpdate({
  name,
  on,
  disabled,
  onChange,
}: {
  name: string;
  on: boolean;
  disabled: boolean;
  onChange: (on: boolean) => void;
}) {
  const { t } = useLingui();
  const id = useId();
  return (
    <div className="flex items-center gap-1.5">
      <Switch
        id={id}
        checked={on}
        disabled={disabled}
        onCheckedChange={onChange}
        aria-label={t`Auto-update ${name}`}
      />
      <Label htmlFor={id} className="text-xs text-muted-foreground">
        <Trans>Auto-update</Trans>
      </Label>
    </div>
  );
}

/** One look in the list: its name, what is known about it, and its buttons. */
function Row({
  name,
  details,
  children,
}: {
  name: string;
  details?: ReactNode;
  children: ReactNode;
}) {
  return (
    <li className="flex items-center gap-4 px-4 py-3">
      <div className="min-w-0 flex-1 break-words">
        <p className="text-sm font-medium">{name}</p>
        {details && (
          <div className="mt-0.5 space-y-0.5 text-xs text-muted-foreground">
            {details}
          </div>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-2">{children}</div>
    </li>
  );
}
