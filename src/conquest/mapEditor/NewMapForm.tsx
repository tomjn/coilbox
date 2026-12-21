import { Trans, useLingui } from "@lingui/react/macro";
import { Button, Input } from "@picoframe/frame";
import { open } from "@tauri-apps/plugin-dialog";
import { type FormEvent, useMemo, useState } from "react";
import { Field } from "@/components/Field";
import { OptionSelect } from "@/components/OptionSelect";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { describeError } from "@/i18n/uiError";
import { conquestMapUrl } from "@/lib/assetUrl";
import type { GameIdentity } from "../../container/gameIdentity";
import { useUnitsyncScan } from "../../content/config";
import { usePreferredTarget } from "../../play/config";
import {
  conquestMapCreate,
  conquestMapFileImport,
  conquestMapRemove,
  conquestMapSave,
} from "../bindings";
import { useGalaxies } from "../conquests";
import { conquestGameChoices, gameChoiceKey } from "../gameChoices";
import { imageSize } from "../handmade/decode";
import { type MapKind, manifestToJson } from "../handmade/manifest";
import {
  refreshHandmadeMaps,
  useHandmadeMaps,
} from "../handmade/useHandmadeMaps";
import { HEIGHTMAP_EXTENSIONS, PICTURE_EXTENSIONS } from "./MapSettings";
import { mapSize, newMapId, startingManifest } from "./newMap";

/** The last part of a picked path, to show which file was picked. */
const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path;

/**
 * Make a new map, then call `onCreated` with its id and title. `initialGame`
 * starts the game field on that game when it is installed, and leaves it empty
 * when it is not or has no shortname.
 *
 * A starmap is made in one step. A land map takes four, because the picture's
 * stored name and its size are not known until it is in the folder: make the
 * folder, copy the pictures in, read the picture's size, then save the
 * finished manifest. If a step after the first fails, the folder is removed so
 * no half-made map is left.
 */
export function NewMapForm({
  onCreated,
  initialGame,
}: {
  onCreated: (id: string, title: string) => void;
  initialGame?: GameIdentity;
}) {
  const { t } = useLingui();
  const { target } = usePreferredTarget();
  const scan = useUnitsyncScan(target?.enginePath, target?.dataDir);
  const games = useMemo(
    () => conquestGameChoices(scan.data?.games ?? []),
    [scan.data],
  );
  const handmade = useHandmadeMaps();
  const { galaxies } = useGalaxies();

  const [name, setName] = useState("");
  const [gameKey, setGameKey] = useState(() =>
    initialGame?.name && initialGame.shortname
      ? gameChoiceKey({
          name: initialGame.name,
          info: { shortname: initialGame.shortname },
        })
      : "",
  );
  const [kind, setKind] = useState<MapKind>("land");
  const [picture, setPicture] = useState<string>();
  const [heightmap, setHeightmap] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const game =
    games.find((g) => gameChoiceKey(g) === gameKey) ??
    (games.length === 1 ? games[0] : undefined);
  const ready =
    name.trim() !== "" &&
    game !== undefined &&
    (kind === "space" || picture !== undefined);

  const pick = async (
    title: string,
    extensions: string[],
    set: (path: string) => void,
  ) => {
    const path = await open({
      title,
      multiple: false,
      filters: [{ name: title, extensions }],
    });
    if (typeof path === "string") set(path);
  };

  const create = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready || !game) return;
    setBusy(true);
    setError(null);
    const taken = [
      ...handmade.maps.map((m) => m.id),
      ...handmade.unreadable.map((u) => u.folder),
      ...galaxies.map((g) => g.galaxy.id),
    ];
    const title = name.trim();
    const start = {
      id: newMapId(title, taken),
      name: title,
      game: (game.info.shortname ?? game.name).trim(),
      kind,
    };
    try {
      const { id } = await conquestMapCreate({
        json: manifestToJson(
          startingManifest({ ...start, size: mapSize(kind) }),
        ),
      });
      if (kind === "land" && picture !== undefined) {
        try {
          const stored = await conquestMapFileImport({
            id,
            srcPath: picture,
            role: "picture",
          });
          const height =
            heightmap === undefined
              ? undefined
              : await conquestMapFileImport({
                  id,
                  srcPath: heightmap,
                  role: "heightmap",
                });
          const pixels = await imageSize(conquestMapUrl(id, stored.file));
          await conquestMapSave({
            id,
            json: manifestToJson(
              startingManifest({
                ...start,
                id,
                picture: stored.file,
                heightmap: height?.file,
                size: mapSize("land", pixels),
              }),
            ),
          });
        } catch (e) {
          await conquestMapRemove({ id }).catch(() => {});
          throw e;
        }
      }
      await refreshHandmadeMaps().catch(() => {});
      onCreated(id, title);
    } catch (e) {
      const reason = describeError(e);
      setError(t`The map was not made. ${reason}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={create} className="flex flex-col gap-5">
      <fieldset disabled={busy} className="flex flex-col gap-5">
        <Field label={t`Name`}>
          <Input value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={t`Game`}>
          <OptionSelect
            value={game ? gameChoiceKey(game) : ""}
            onValueChange={setGameKey}
            placeholder={t`Choose a game`}
            options={games.map((g) => ({
              value: gameChoiceKey(g),
              label: g.name,
            }))}
            disabled={busy || games.length === 0}
          />
        </Field>
        <div className="flex flex-col gap-2">
          <span id="new-map-kind" className="text-sm font-medium leading-none">
            <Trans>Kind</Trans>
          </span>
          <RadioGroup
            value={kind}
            onValueChange={(v) => setKind(v as MapKind)}
            className="flex flex-wrap gap-4"
            aria-labelledby="new-map-kind"
          >
            {[
              { value: "land", label: t`Land map` },
              { value: "space", label: t`Starmap` },
            ].map((choice) => (
              <Label key={choice.value} className="py-1 font-normal">
                <RadioGroupItem value={choice.value} />
                {choice.label}
              </Label>
            ))}
          </RadioGroup>
        </div>
        {kind === "land" && (
          <>
            <PickedFile
              label={t`Picture`}
              path={picture}
              onPick={() =>
                pick(t`Picture`, PICTURE_EXTENSIONS, (path) => setPicture(path))
              }
            />
            <PickedFile
              label={t`Height image`}
              path={heightmap}
              onPick={() =>
                pick(t`Height image`, HEIGHTMAP_EXTENSIONS, (path) =>
                  setHeightmap(path),
                )
              }
              onClear={() => setHeightmap(undefined)}
            />
          </>
        )}
      </fieldset>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <Button type="submit" disabled={!ready || busy} className="self-start">
        {busy ? <Trans>Creating…</Trans> : <Trans>Create</Trans>}
      </Button>
    </form>
  );
}

/** A file picked in the native dialog, with the button that picks it. */
function PickedFile({
  label,
  path,
  onPick,
  onClear,
}: {
  label: string;
  path: string | undefined;
  onPick: () => void;
  onClear?: () => void;
}) {
  const { t } = useLingui();
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm font-medium leading-none">{label}</span>
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
          {path === undefined ? t`None` : fileName(path)}
        </span>
        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-label={t`Choose ${label}`}
          onClick={onPick}
        >
          <Trans>Choose</Trans>
        </Button>
        {onClear && path !== undefined && (
          <Button type="button" size="sm" variant="ghost" onClick={onClear}>
            <Trans>Clear</Trans>
          </Button>
        )}
      </div>
    </div>
  );
}
