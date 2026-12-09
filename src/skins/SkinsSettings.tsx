import { Trans, useLingui } from "@lingui/react/macro";
import { Button, Input } from "@picoframe/frame";
import { open } from "@tauri-apps/plugin-dialog";
import { FolderOpen, Plus, RotateCw, Trash2 } from "lucide-react";
import {
  type ComponentProps,
  type FormEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";
import { ConfirmPopover } from "@/components/ConfirmPopover";
import { SettingList } from "@/components/SettingRow";
import { Badge } from "@/components/ui/badge";
import { errorText } from "@/lib/helpers";
import { reloadProfile } from "../profile/authoring";
import { getDistributionProfile } from "../profile/profile";
import {
  DISTRIBUTION,
  getActiveSkin,
  STANDARD,
  subscribeActiveSkin,
} from "./activeSkin";
import {
  type SkinEntry,
  type SkinSource,
  skinList,
  skinRead,
  skinStage,
  skinStageFolder,
} from "./bindings";
import {
  choiceInUse,
  hasDistributionLook,
  removeSkin,
  tryChoice,
} from "./choice";
import { stageGithubSkin } from "./github";
import { readSkin } from "./readSkin";
import { SkinInstallDrawer } from "./SkinInstallDrawer";

/** One installed skin, as its files read now. */
interface Installed {
  id: string;
  name: string;
  author?: string;
  description?: string;
  /** The keys of `skin.json` that were ignored. */
  dropped: string[];
  /** Why it cannot be used, when it cannot. */
  refusals: string[];
  source: SkinSource;
}

/** A staged skin, as the install drawer takes it. */
type Pending = Pick<
  ComponentProps<typeof SkinInstallDrawer>,
  "staged" | "from" | "source" | "unchecked"
>;

/** Read an installed skin's files for what its row says. */
async function describe(entry: SkinEntry): Promise<Installed> {
  const { id, name, source } = entry;
  try {
    const { skin, dropped, refusals } = readSkin(await skinRead({ id }));
    return {
      id,
      name,
      source,
      author: skin?.author,
      description: skin?.description,
      dropped,
      refusals: refusals.map((r) => `${r.file}: ${r.message}`),
    };
  } catch (e) {
    return { id, name, source, dropped: [], refusals: [errorText(e)] };
  }
}

/**
 * Settings > Skins: the looks Coilbox can wear. Picking one puts it on trial
 * (see `SkinTrialBar`). A skin is added from a zip file, a GitHub repo or a
 * folder, through the install drawer. A folder skin is read where it is, so its
 * row has a Reload button for a person editing it.
 */
export default function SkinsSettings() {
  const { t } = useLingui();
  const {
    id: activeId,
    from,
    problem,
  } = useSyncExternalStore(subscribeActiveSkin, getActiveSkin);
  const [skins, setSkins] = useState<Installed[]>([]);
  const [pending, setPending] = useState<Pending>({ staged: null, from: "" });
  const [repo, setRepo] = useState("");
  const [fetching, setFetching] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const { items } = await skinList({});
      setSkins(await Promise.all(items.map(describe)));
    } catch (e) {
      setError(errorText(e));
    }
  }, []);
  useEffect(() => {
    void refresh();
  }, [refresh]);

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
        const { staged, source, checked } = await stageGithubSkin(repo);
        const { tag } = source;
        const address = `github.com/${source.repo}`;
        setPending({
          staged,
          from: t`${address}, release ${tag}`,
          source,
          unchecked: !checked,
        });
        setRepo("");
      } finally {
        setFetching(false);
      }
    });
  };

  const inUse = choiceInUse();
  const control = (id: string, name: string) =>
    id === inUse ? (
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
      <SettingList>
        {hasDistributionLook() && (
          <Row name={own}>{control(DISTRIBUTION, own)}</Row>
        )}
        <Row name={standard}>{control(STANDARD, standard)}</Row>
        {skins.map((skin) => {
          const { id, name, author } = skin;
          const ignored = skin.dropped.join(", ");
          const active = id === activeId;
          const { source } = skin;
          const folder = source.type === "folder" ? source.path : null;
          return (
            <Row
              key={id}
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
