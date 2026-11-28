import { Trans, useLingui } from "@lingui/react/macro";
import { Button, Input } from "@picoframe/frame";
import { ArrowUp, ExternalLink, Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { CheckField, Field } from "@/components/Field";
import { Textarea } from "@/components/ui/textarea";
import type { GameItem } from "@/content/bindings";
import { ErrorBanner } from "@/content/pages/components/states";
import { openExternal } from "@/home/navItem";
import { useHubAccount } from "@/hub/account";
import { fetchHubGames, type HubGame, type HubResult } from "@/hub/api";
import { useHubUrl } from "@/hub/config";
import { matchHubGame } from "@/hub/gameIcons";
import {
  COULD_NOT_CHECK,
  SignInButton,
  TryAgainButton,
} from "@/hub/pages/components/AccountControl";
import { addWidgetToHub, type WidgetListingResult } from "@/hub/widgetListing";
import type { WidgetRow } from "../widgetList";

/**
 * The drawer behind a widget's "Show on hub" button (issue #5553): what its
 * `GetInfo()` says, the games it is for, and the send. Somebody signed out is
 * offered the sign in first.
 */
export function ShowWidgetOnHub({
  row,
  sourceUrl,
  game,
  installed,
}: {
  row: WidgetRow;
  /** The address in the file's `@updateURL` header. */
  sourceUrl: string;
  /** The installed name of the game the Widgets page is showing, which starts
   *  picked. Null with all games shown. */
  game: string | null;
  installed: readonly GameItem[] | null;
}) {
  const { i18n } = useLingui();
  const hubUrl = useHubUrl();
  const account = useHubAccount(hubUrl);

  if (account.loading) {
    return (
      <div role="status" className="flex justify-center p-4">
        <Loader2 className="size-5 motion-safe:animate-spin" aria-hidden />
        <span className="sr-only">
          <Trans>Checking whether you are signed in.</Trans>
        </span>
      </div>
    );
  }
  if (!account.signedIn) {
    return (
      <div className="flex flex-col items-start gap-2 p-4">
        <p className="text-sm">
          {account.unknown ? (
            i18n._(COULD_NOT_CHECK)
          ) : (
            <Trans>Not signed in</Trans>
          )}
        </p>
        {account.problem && (
          <p className="text-xs text-destructive">{account.problem}</p>
        )}
        <div className="flex gap-2">
          {account.unknown && <TryAgainButton onRecheck={account.recheck} />}
          <SignInButton
            hubUrl={hubUrl}
            busy={account.busy}
            onSignIn={account.signIn}
          />
        </div>
      </div>
    );
  }
  return (
    <ListingForm
      row={row}
      sourceUrl={sourceUrl}
      hubUrl={hubUrl}
      game={game}
      installed={installed}
      problem={account.problem}
    />
  );
}

function ListingForm({
  row,
  sourceUrl,
  hubUrl,
  game,
  installed,
  problem,
}: {
  row: WidgetRow;
  sourceUrl: string;
  hubUrl: string;
  game: string | null;
  installed: readonly GameItem[] | null;
  /** A sign-in that worked and was not kept says so. */
  problem: string | null;
}) {
  const { t } = useLingui();
  const [title, setTitle] = useState(row.info?.name ?? "");
  const [description, setDescription] = useState(row.info?.desc ?? "");
  const [author, setAuthor] = useState(row.info?.author ?? "");
  const [licence, setLicence] = useState(row.info?.license ?? "");
  // Read afresh rather than through `useHubGames`, which gives a failed read as
  // an empty list.
  const [games, setGames] = useState<HubResult<HubGame[]> | null>(null);
  const [reads, setReads] = useState(0);
  // Null until the player ticks or unticks one.
  const [chosen, setChosen] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<WidgetListingResult | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `reads` is the signal to read again
  useEffect(() => {
    const abort = new AbortController();
    setGames(null);
    void fetchHubGames(hubUrl, abort.signal).then((answer) => {
      if (!abort.signal.aborted) setGames(answer);
    });
    return () => abort.abort();
  }, [hubUrl, reads]);

  const shownGame =
    game && games?.ok ? matchHubGame(games.value, game, installed) : undefined;
  const picked = chosen ?? (shownGame ? [shownGame.shortname] : []);

  const send = async () => {
    setBusy(true);
    setResult(null);
    const answer = await addWidgetToHub(hubUrl, {
      source_url: sourceUrl,
      games: picked,
      title,
      description,
      author,
      licence,
    });
    setResult(answer);
    setBusy(false);
  };

  const view = (page: string) => (
    <Button variant="outline" onClick={() => openExternal(page)}>
      <ExternalLink className="mr-1.5 size-4" aria-hidden />{" "}
      <Trans>View on the hub</Trans>
    </Button>
  );

  if (result?.ok) {
    return (
      <div className="flex flex-col gap-2 p-4">
        <p role="status" className="text-sm">
          <Trans>Added to the Coilbox hub.</Trans>
        </p>
        {result.page && (
          <>
            <p className="break-all text-xs text-muted-foreground">
              {result.page}
            </p>
            {view(result.page)}
          </>
        )}
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-col gap-3 overflow-y-auto p-4">
      {problem && <p className="text-xs text-destructive">{problem}</p>}
      <p className="break-all font-mono text-xs">{sourceUrl}</p>
      <Field label={t`Title`}>
        <Input value={title} onChange={(e) => setTitle(e.target.value)} />
      </Field>
      <Field label={t`Description`} hint={t`Optional.`}>
        <Textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          rows={3}
        />
      </Field>
      <Field label={t`Author`}>
        <Input value={author} onChange={(e) => setAuthor(e.target.value)} />
      </Field>
      <Field label={t`Licence`} hint={t`Optional.`}>
        <Input value={licence} onChange={(e) => setLicence(e.target.value)} />
      </Field>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-medium">
          <Trans>Games</Trans>
        </legend>
        {!games ? (
          <Loader2 className="size-4 motion-safe:animate-spin" aria-hidden />
        ) : !games.ok ? (
          <>
            <ErrorBanner message={games.reason} />
            <TryAgainButton onRecheck={async () => setReads((n) => n + 1)} />
          </>
        ) : (
          games.value.map((g) => (
            <CheckField
              key={g.shortname}
              label={g.title || g.shortname}
              checked={picked.includes(g.shortname)}
              onChange={(on) =>
                setChosen(
                  on
                    ? [...picked, g.shortname]
                    : picked.filter((s) => s !== g.shortname),
                )
              }
              disabled={busy}
            />
          ))
        )}
      </fieldset>
      {result && <ErrorBanner message={result.reason} />}
      {result?.page && view(result.page)}
      <Button
        onClick={send}
        disabled={
          busy || picked.length === 0 || !title.trim() || !author.trim()
        }
        aria-busy={busy}
      >
        <ArrowUp className="mr-1.5 size-4" aria-hidden />
        {busy ? t`Sending…` : t`Send to hub`}
      </Button>
    </div>
  );
}
