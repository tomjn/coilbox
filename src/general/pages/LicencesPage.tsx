import { Trans, useLingui } from "@lingui/react/macro";
import { Button, Input } from "@picoframe/frame";
import { openUrl } from "@tauri-apps/plugin-opener";
import { ArrowLeft, ChevronRight, ExternalLink } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { MeasuredRowList } from "@/components/MeasuredRowList";
import { PageHeader } from "@/components/PageHeader";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { formatNumber } from "@/lib/format";
import { isWebAddress } from "../../multiplayer/linkEnd";
import {
  LISTS,
  type LicenceEntry,
  type Licences,
  type ListName,
  loadLicences,
  searchLicences,
} from "../licences";

const ROW =
  "overflow-hidden rounded-lg border border-border/50 bg-card text-sm";

/** One name, version and parent can only be listed once in a list. */
const entryKey = (entry: LicenceEntry) =>
  `${entry.name}@${entry.version ?? ""}@${entry.usedBy ?? ""}`;

function LicenceRow({
  entry,
  texts,
  open,
  onOpenChange,
}: {
  entry: LicenceEntry;
  texts: string[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { name, by, usedBy, noticesAt } = entry;
  return (
    <Collapsible open={open} onOpenChange={onOpenChange}>
      <CollapsibleTrigger className="flex w-full items-center gap-2 px-3 py-2 text-left transition-colors hover:bg-accent/40">
        <ChevronRight
          className={`size-4 shrink-0 text-muted-foreground ${open ? "rotate-90" : ""}`}
        />
        <span className="min-w-0 flex-1 break-words">
          {name}
          {entry.version && (
            <span className="text-muted-foreground"> {entry.version}</span>
          )}
          {by && (
            <span className="block text-xs text-muted-foreground">
              <Trans>By {by}</Trans>
            </span>
          )}
          {usedBy && (
            <span className="block text-xs text-muted-foreground">
              <Trans>Used by {usedBy}</Trans>
            </span>
          )}
        </span>
        <span className="max-w-[45%] shrink-0 break-words text-right text-xs text-muted-foreground">
          {entry.licence ??
            (noticesAt ? null : <Trans>No licence given</Trans>)}
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent className="flex flex-col items-start gap-3 px-3 pt-1 pb-3">
        {isWebAddress(entry.url) && (
          <Button
            size="sm"
            variant="outline"
            className="max-w-full gap-1.5"
            onClick={() => openUrl(entry.url).catch(() => {})}
          >
            <ExternalLink className="size-4 shrink-0" />
            <span className="truncate">{entry.url}</span>
          </Button>
        )}
        {entry.id === "engine-data" && (
          <p>
            <Trans>
              Key names, command and game numbers, default values, field
              descriptions and changelog lines, read from the engine's source.
            </Trans>
          </p>
        )}
        {noticesAt && (
          <p>
            <Trans>
              The notices of its system libraries are in the AppImage, in{" "}
              <code>{noticesAt}</code>.
            </Trans>
          </p>
        )}
        {entry.texts.length === 0 && entry.licence && (
          <p>
            <Trans>{name} comes with no licence text.</Trans>
          </p>
        )}
        {entry.texts.map((text) => (
          <pre
            key={text}
            // biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, so the keyboard has to reach it
            tabIndex={0}
            className="max-h-96 w-full overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted p-3 font-mono text-xs"
          >
            {texts[text]}
          </pre>
        ))}
      </CollapsibleContent>
    </Collapsible>
  );
}

/** The licences of everything in coilbox, at `/licences`. */
export default function LicencesPage() {
  const { t } = useLingui();
  const [licences, setLicences] = useState<Licences>();
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<ListName>("code");
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => {
    let left = false;
    loadLicences().then(
      (loaded) => !left && setLicences(loaded),
      () => !left && setFailed(true),
    );
    return () => {
      left = true;
    };
  }, []);

  const found = useMemo(
    () =>
      licences && {
        code: searchLicences(licences.code, query),
        programs: searchLicences(licences.programs, query),
        assets: searchLicences(licences.assets, query),
      },
    [licences, query],
  );

  const row = (entry: LicenceEntry, key: string) => (
    <LicenceRow
      entry={entry}
      texts={licences?.texts ?? []}
      open={open.has(key)}
      onOpenChange={(isOpen) =>
        setOpen((was) => {
          const next = new Set(was);
          if (isOpen) next.add(key);
          else next.delete(key);
          return next;
        })
      }
    />
  );

  const titles: Record<ListName, string> = {
    code: t`Code libraries`,
    programs: t`Programs`,
    assets: t`Pictures, models, sounds and data`,
  };

  return (
    <div className="flex flex-col gap-4 p-4">
      <PageHeader
        back={
          <Link
            to="/settings/general"
            className="flex w-fit items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="size-3.5" /> <Trans>General</Trans>
          </Link>
        }
        title={t`Open source licences`}
      />
      {failed && (
        <p role="alert" className="text-sm text-destructive">
          <Trans>
            The list of licences could not be read from the app. Installing
            coilbox again puts it back.
          </Trans>
        </p>
      )}
      {!licences && !failed && (
        <p className="text-sm text-muted-foreground">
          <Trans>Loading…</Trans>
        </p>
      )}
      {licences && found && (
        <>
          <div className={ROW}>
            {row(
              {
                name: "Coilbox",
                licence: "MIT",
                url: "https://github.com/tomjn/coilbox",
                texts: [licences.own],
              },
              "own",
            )}
          </div>
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t`Search licences…`}
            aria-label={t`Search licences`}
            className="h-9 max-w-sm"
          />
          <Tabs value={tab} onValueChange={(next) => setTab(next as ListName)}>
            <TabsList className="h-auto! max-w-full flex-wrap justify-start">
              {LISTS.map((name) => (
                <TabsTrigger key={name} value={name}>
                  {titles[name]}
                  <span className="text-xs text-muted-foreground">
                    {formatNumber(found[name].length)}
                  </span>
                </TabsTrigger>
              ))}
            </TabsList>
            {LISTS.map((name) => (
              <TabsContent key={name} value={name}>
                {found[name].length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    <Trans>Nothing here matches “{query.trim()}”.</Trans>
                  </p>
                ) : (
                  <MeasuredRowList
                    items={found[name]}
                    rowKey={entryKey}
                    renderRow={(entry) =>
                      row(entry, `${name}:${entryKey(entry)}`)
                    }
                    estimatedRowHeight={38}
                    gap={6}
                    className="flex flex-col gap-1.5"
                    rowClassName={ROW}
                  />
                )}
              </TabsContent>
            ))}
          </Tabs>
        </>
      )}
    </div>
  );
}
