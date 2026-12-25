import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { AlertCircle, CheckCircle2, X } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { type ReactNode, useEffect, useState } from "react";
import { Field } from "@/components/Field";
import { OptionSelect } from "@/components/OptionSelect";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Progress } from "@/components/ui/progress";
import { formatList } from "@/lib/format";
import { playOaGameFolder } from "@/play/bindings";
import { useMapconvConfig } from "../../config";
import { PathField } from "./PathField";
import { useTileTool } from "./tileToolContext";

/** What the tiles are made from: the game, or a pack of sections for it. */
type From = "game" | "packFile" | "packFolder";

/**
 * The right hand drawer behind Make tiles from Total Annihilation (issue #6445). A run
 * goes on while the drawer is shut, and says how it went when it is opened again.
 */
export function TileMakerDrawer({ onClose }: { onClose: () => void }) {
  const { t } = useLingui();
  const [cfg, setCfg] = useMapconvConfig();
  const { maker, installed } = useTileTool();
  const [picked, setPicked] = useState<string | null>(null);
  const [oaFolder, setOaFolder] = useState("");
  const [from, setFrom] = useState<From>("game");
  const [pack, setPack] = useState("");
  const wantsOa = !cfg.lastTaFolder;
  useEffect(() => {
    if (!wantsOa) return;
    let live = true;
    playOaGameFolder({}).then(
      ({ folder }) => {
        if (live) setOaFolder(folder ?? "");
      },
      // Open Annihilation's folder is only a starting value.
      () => {},
    );
    return () => {
      live = false;
    };
  }, [wantsOa]);
  const game = picked ?? cfg.lastTaFolder ?? oaFolder;
  const source = from === "game" ? game : pack;
  const { made, running, done, error } = maker;
  const percent = Math.floor(done * 100);

  /** Where the tiles of an installed set came from: the game, or a pack's name. */
  const sourceOf = (id: string) => {
    const [first] =
      installed.sets?.find((set) => set.id === id)?.set?.tiles ?? [];
    return first?.source.split(",")[0].trim();
  };
  const make = (replace: boolean) => {
    if (cfg.rememberDirs && game) setCfg({ ...cfg, lastTaFolder: game });
    maker.run({ source, games: game ? [game] : [], replace });
  };
  const change =
    <T,>(set: (value: T) => void) =>
    (value: T) => {
      maker.reset();
      set(value);
    };
  // The next time starts afresh, but a run goes on.
  const close = () => {
    if (!running) maker.reset();
    onClose();
  };
  const asks = !running && !!made && made.exists.length > 0;
  const places = made?.exists.map(({ id }) => sourceOf(id)) ?? [];
  const differ = new Set(places).size > 1;
  const sets = made?.sets.map((set) => set.name) ?? [];
  const setNames = formatList(sets, "conjunction");
  const leftOut = made?.leftOut ?? [];

  return (
    <DialogPrimitive.Root open onOpenChange={(open) => !open && close()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-black/55 backdrop-blur-[1px] data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          className="fixed inset-y-0 right-0 z-50 flex w-[560px] max-w-[92vw] flex-col border-l border-border bg-background shadow-xl duration-200 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right"
        >
          <div className="flex items-center justify-between border-b border-border/60 px-5 py-4">
            <DialogPrimitive.Title className="text-base font-semibold">
              <Trans>Make tiles from Total Annihilation</Trans>
            </DialogPrimitive.Title>
            <DialogPrimitive.Close asChild>
              <Button variant="ghost" size="icon" aria-label={t`Close`}>
                <X className="size-4" />
              </Button>
            </DialogPrimitive.Close>
          </div>
          <form
            className="flex min-h-0 flex-1 flex-col gap-5 overflow-auto px-5 py-5"
            onSubmit={(e) => {
              e.preventDefault();
              make(false);
            }}
          >
            <PathField
              label={t`Game folder`}
              value={game}
              onChange={change(setPicked)}
              disabled={running}
              directory
            />
            <Field label={t`Terrain sections`}>
              <OptionSelect
                ariaLabel={t`Terrain sections`}
                value={from}
                onValueChange={change((value) => setFrom(value as From))}
                disabled={running}
                options={[
                  { value: "game", label: t`The game's own` },
                  { value: "packFile", label: t`A pack in one file` },
                  { value: "packFolder", label: t`A pack in a folder` },
                ]}
              />
            </Field>
            {from !== "game" && (
              <PathField
                key={from}
                label={t`Pack`}
                value={pack}
                onChange={change(setPack)}
                disabled={running}
                directory={from === "packFolder"}
                filters={[
                  {
                    name: t`Total Annihilation archives`,
                    extensions: ["ufo", "hpi", "ccx", "gp3"],
                  },
                ]}
              />
            )}

            {running && (
              <Progress value={done * 100} aria-label={t`Making tiles`} />
            )}
            {error && (
              <Alert variant="destructive" className="p-2.5">
                <AlertCircle size={14} />
                <AlertDescription className="text-xs">
                  <p className="break-words">{error}</p>
                </AlertDescription>
              </Alert>
            )}
            {asks && (
              <Alert variant="warning" className="p-2.5">
                <AlertCircle size={14} />
                <AlertDescription className="text-xs">
                  <p>
                    {plural(made.exists.length, {
                      one: "Replace this tile set? Maps that use it keep their own copies.",
                      other:
                        "Replace these tile sets? Maps that use them keep their own copies.",
                    })}
                  </p>
                  <ul className="mt-1 list-disc pl-4">
                    {made.exists.map(({ id, name }, at) => {
                      const place = places[at];
                      return (
                        <li key={id}>
                          {differ && place ? t`${name}, from ${place}` : name}
                        </li>
                      );
                    })}
                  </ul>
                  <div className="mt-3 flex gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={maker.reset}
                    >
                      <Trans>Cancel</Trans>
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="destructive"
                      onClick={() => make(true)}
                    >
                      <Trans>Replace</Trans>
                    </Button>
                  </div>
                </AlertDescription>
              </Alert>
            )}
            {sets.length > 0 && (
              <p role="status" className="flex items-start gap-2 text-sm">
                <CheckCircle2
                  size={15}
                  className="mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-400"
                />
                <Trans>Made {setNames}</Trans>
              </p>
            )}
            {!running && leftOut.length > 0 && (
              <LeftOut
                summary={plural(leftOut.length, {
                  one: "# section was left out",
                  other: "# sections were left out",
                })}
              >
                {leftOut.map(({ path, reason }) => (
                  <li key={path}>
                    <span className="block break-all font-mono">{path}</span>
                    <span className="break-words text-muted-foreground">
                      {reason}
                    </span>
                  </li>
                ))}
              </LeftOut>
            )}
            {!asks && (
              <div className="flex justify-end">
                {sets.length > 0 && !running ? (
                  <Button type="button" onClick={close}>
                    <Trans>Close</Trans>
                  </Button>
                ) : (
                  <Button type="submit" disabled={running || !source}>
                    {running ? t`Making tiles, ${percent}%` : t`Make tiles`}
                  </Button>
                )}
              </div>
            )}
          </form>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

function LeftOut({
  summary,
  children,
}: {
  summary: string;
  children: ReactNode;
}) {
  return (
    <details className="text-sm">
      <summary className="cursor-pointer">{summary}</summary>
      <ul className="mt-2 space-y-2 text-xs">{children}</ul>
    </details>
  );
}
