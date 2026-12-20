import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { useMemo, useState } from "react";
import { SlideDrawer } from "@/components/SlideDrawer";
import { Badge } from "@/components/ui/badge";
import { useReportHubInstall } from "@/hub/installCount";
import { errorText } from "@/lib/helpers";
import {
  type SkinEntry,
  type SkinSource,
  type StagedSkin,
  skinCommit,
  skinDiscard,
} from "./bindings";
import { readSkin, type SkinContents } from "./readSkin";
import { applySkinUpdate, skinAsks } from "./update";

interface Props {
  /** The skin waiting in staging, or null while the drawer is closed. */
  staged: StagedSkin | null;
  /** Where it came from, as the player knows it: a file's path or a release. */
  from: string;
  /** What to record as where it came from. None means a zip file. */
  source?: SkinSource;
  /** The download could not be checked, because GitHub gave no checksum. */
  unchecked?: boolean;
  /** For an update, what the player agreed to before. New parts are marked. */
  agreed?: SkinContents;
  /** The installed skin this is an update of. Install then replaces it. */
  update?: SkinEntry;
  /** The hub listing the skin was found on, which is told once it installs. */
  hubSkinId?: string;
  /** The drawer is done with: the player cancelled, or the skin is installed. */
  onClose: () => void;
  onInstalled: (entry: SkinEntry) => void;
}

/** A staged skin, as the drawer takes it. */
export type PendingSkin = Pick<
  Props,
  "staged" | "from" | "source" | "unchecked" | "agreed" | "update" | "hubSkinId"
>;

/**
 * Says what a staged skin contains and asks before installing it. Closing it any
 * way but Install discards the staged skin. A skin a distribution bundles is
 * never shown here.
 */
export function SkinInstallDrawer(props: Props) {
  const { t } = useLingui();
  const [busy, setBusy] = useState(false);
  const { staged, onClose } = props;

  const cancel = async () => {
    // An install under way owns the staged folder.
    if (!staged || busy) return;
    try {
      await skinDiscard({ token: staged.token });
    } catch (e) {
      // Left in staging, where the next install replaces it.
      console.warn("Could not discard the staged skin", e);
    }
    onClose();
  };

  return (
    <SlideDrawer
      open={staged !== null}
      title={props.update ? t`Update skin` : t`Install skin`}
      onClose={cancel}
    >
      {staged && (
        <Question
          key={staged.token}
          {...props}
          staged={staged}
          busy={busy}
          setBusy={setBusy}
          onCancel={cancel}
        />
      )}
    </SlideDrawer>
  );
}

function Question({
  staged,
  from,
  source,
  unchecked,
  agreed,
  update,
  hubSkinId,
  onClose,
  onInstalled,
  busy,
  setBusy,
  onCancel,
}: Props & {
  staged: StagedSkin;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  onCancel: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const reportInstall = useReportHubInstall("skins");
  const { skin, dropped, refusals, contains } = useMemo(
    () => readSkin(staged),
    [staged],
  );
  const refused = refusals.length > 0;
  const asks = skinAsks(contains);
  const isNew = (part: keyof SkinContents) =>
    agreed !== undefined && asks[part] && !agreed[part];
  // Skin-wide keys such as `lobby`, as `skin.json` spells them.
  const ignored = dropped.join(", ");

  const install = async () => {
    setBusy(true);
    setError(null);
    try {
      const entry =
        update && source?.type === "github"
          ? await applySkinUpdate(update, staged.token, asks, source)
          : await skinCommit({ token: staged.token, agreed: asks, source });
      // An update of an installed skin is not a new install.
      if (!update) reportInstall(hubSkinId);
      onInstalled(entry);
      onClose();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto break-words p-4 text-sm">
        {skin && <h3 className="text-base font-semibold">{skin.name}</h3>}
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
          {skin?.author && (
            <>
              <dt className="text-muted-foreground">
                <Trans>Author</Trans>
              </dt>
              <dd>{skin.author}</dd>
            </>
          )}
          {skin?.licence && (
            <>
              <dt className="text-muted-foreground">
                <Trans>Licence</Trans>
              </dt>
              <dd>{skin.licence}</dd>
            </>
          )}
          <dt className="text-muted-foreground">
            <Trans>From</Trans>
          </dt>
          <dd className="min-w-0 break-all">{from}</dd>
        </dl>
        {unchecked && (
          <p>
            <Trans>
              GitHub gave no checksum for this file, so the download was not
              checked.
            </Trans>
          </p>
        )}

        {refused ? (
          <section className="space-y-2">
            <h3 className="font-semibold text-destructive">
              <Trans>Coilbox will not install this skin</Trans>
            </h3>
            <ul className="list-disc space-y-1 pl-5">
              {refusals.map((refusal) => (
                <li key={`${refusal.file}\n${refusal.message}`}>
                  {refusal.message}
                </li>
              ))}
            </ul>
          </section>
        ) : (
          <>
            <section className="space-y-2">
              <h3 className="font-semibold">
                <Trans>What it contains</Trans>
              </h3>
              <ul className="list-disc space-y-1 pl-5">
                <Part>
                  <Trans>Changes colours and layout</Trans>
                </Part>
                {asks.css && (
                  <Part isNew={isNew("css")}>
                    <Trans>Restyles Coilbox with its own CSS</Trans>
                  </Part>
                )}
                {asks.panel && (
                  <Part isNew={isNew("panel")}>
                    <Trans>Runs scripts in panels</Trans>
                  </Part>
                )}
                {asks.sound && (
                  <Part isNew={isNew("sound")}>
                    <Trans>Plays sound</Trans>
                  </Part>
                )}
              </ul>
            </section>
            <section className="space-y-2">
              <h3 className="font-semibold">
                <Trans>What it cannot do</Trans>
              </h3>
              <ul className="list-disc space-y-1 pl-5">
                <li>
                  <Trans>Read your files</Trans>
                </li>
                <li>
                  <Trans>Read your logins</Trans>
                </li>
                <li>
                  <Trans>Change which servers Coilbox uses</Trans>
                </li>
                {!asks.panel && (
                  <li>
                    <Trans>Reach the internet</Trans>
                  </li>
                )}
              </ul>
              {asks.panel && (
                <p>
                  <Trans>
                    A panel can tell a server that Coilbox is open, and from
                    which address.
                  </Trans>
                </p>
              )}
            </section>
          </>
        )}

        {dropped.length > 0 && (
          <p className="text-muted-foreground">
            <Trans>Coilbox ignores these settings in skin.json:</Trans>{" "}
            <span className="break-all font-mono text-xs">{ignored}</span>
          </p>
        )}
        {error && (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        )}
      </div>
      <div className="flex gap-2 border-t border-border p-4">
        {!refused && (
          <Button size="sm" onClick={install} disabled={busy}>
            {update ? <Trans>Update</Trans> : <Trans>Install</Trans>}
          </Button>
        )}
        <Button variant="outline" size="sm" onClick={onCancel} disabled={busy}>
          <Trans>Cancel</Trans>
        </Button>
      </div>
    </>
  );
}

/** One line of what a skin contains. */
function Part({
  isNew,
  children,
}: {
  isNew?: boolean;
  children: React.ReactNode;
}) {
  return (
    <li>
      {children}
      {isNew && (
        <Badge variant="secondary" className="ml-2">
          <Trans>New</Trans>
        </Badge>
      )}
    </li>
  );
}
