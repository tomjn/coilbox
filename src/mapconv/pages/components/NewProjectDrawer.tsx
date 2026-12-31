import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button, cn, Input } from "@picoframe/frame";
import { Channel } from "@tauri-apps/api/core";
import { AlertCircle, Loader2, X } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { type FormEvent, useEffect, useState } from "react";
import { Field } from "@/components/Field";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { errorText } from "@/lib/helpers";
import { channels } from "@/lib/teamColor";
import { useOpenAnnihilation } from "@/multiplayer/openAnnihilation";
import { notify } from "@/notify/notify";
import { playOaGameFolder } from "@/play/bindings";
import { RULES_ON } from "../../autoGround";
import {
  mcAddMaterial,
  mcCreateBlankProject,
  mcCreateGeneratedProject,
  mcCreateProject,
  mcImportTaMap,
  mcWriteGrassCells,
  mcWriteMapDoc,
  type StartFrom,
  type TaFit,
  type TaImportProgress,
  type TaMap,
} from "../../bindings";
import { useMapconvConfig } from "../../config";
import { mapSamples } from "../../generatedLand";
import { buildLandOffThread } from "../../generatedLandJobs";
import { tooLargeText, tooLargeToCompile } from "../../groundSize";
import { isRawHeightmap } from "../../heightSource";
import { PLAIN_SKY } from "../../lookSkies";
import { kindsOf, type Look, PLAIN, skyOf, withGroundLook } from "../../looks";
import { emptyMapDoc, type Material, serializeMapDoc } from "../../mapDoc";
import type { MapinfoDraft } from "../../mapinfoForm";
import { builtInMaterial, isMaterialKind, withLays } from "../../materialEdits";
import { toDoFirst, wholeSides, wrongSidesText } from "../../newProjectChecks";
import { suggestedLocation } from "../../newProjectLocation";
import { useWrittenFolders } from "../../projectMapinfo";
import type { MapProject } from "../../projects";
import {
  loadSample,
  SAMPLE_IDS,
  SAMPLE_LABELS,
  SAMPLE_NAMES,
  type SampleId,
  sampleStarts,
} from "../../samples";
import { START_HIGH, START_LOW } from "../../startHeights";
import { taMapDoc, taMapinfo } from "../../taProject";
import { type LookSettings, lookPatch, lookSettings } from "../../tileLook";
import {
  base64,
  GeneratedLandFields,
  GeneratedLandPreview,
  type LandFields,
  landFieldDefaults,
  landScale,
} from "./GeneratedLand";
import { LookPicker } from "./LookPicker";
import { ColourField } from "./MapinfoOptions";
import { SideField, SizeWarning, tooManyUnits, validSide } from "./MapSize";
import { PathField } from "./PathField";
import {
  folderName,
  TaFitField,
  TaImportProgressBar,
  TaMapList,
  useTaMaps,
} from "./TaImport";
import { type PlacedScenery, TaSceneryFields } from "./TaSceneryFields";

/** A project the drawer made. The heights are those that the ends of `heightmap`
 * stand for. */
export interface NewProject {
  name: string;
  folder: string;
  texture: string;
  heightmap?: string;
  /** `heightmap` is a picture of the author's, for the compiler to stretch. */
  ownHeightmap?: boolean;
  metalmap?: string;
  typemap?: string;
  vegmap?: string;
  shinemap?: string;
  minHeight?: number;
  maxHeight?: number;
  /** Write ground detail once the map is first compiled. */
  groundDetail?: boolean;
  /** Reuse a tile of the ground only for one exactly like it. By default the
   *  compiler takes one that is near enough, which shows in flat water. */
  exactTiles?: boolean;
  /** What the map info starts with. */
  mapinfo?: Partial<MapinfoDraft>;
}

const GROUND_COLOUR = "#6f6a4f";

/** What the map info of a map with this sky starts with. */
const skyInfo = (sky: LookSettings): Partial<MapinfoDraft> => {
  const { fields, other } = lookPatch(sky, false);
  return { ...fields, other };
};

const PICTURES = ["png", "bmp", "tga", "jpg", "jpeg", "tif", "tiff"];

/**
 * A right-hand drawer that starts a new map: it asks for a name, a folder to
 * put the project in and what to start from, then makes the project folder and
 * hands it back. Styled as `MapPickerDrawer`.
 */
export function NewProjectDrawer({
  open,
  projects,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  /** A suggested location is never inside one of these. */
  projects: MapProject[];
  onOpenChange: (open: boolean) => void;
  onCreated: (project: NewProject) => void;
}) {
  const { t, i18n } = useLingui();
  const [cfg, setCfg] = useMapconvConfig();
  const [name, setName] = useState("");
  const [parent, setParent] = useState("");
  const [texture, setTexture] = useState("");
  /** The texture's size in pixels, or null until it is read. */
  const [picture, setPicture] = useState<{
    width: number;
    height: number;
  } | null>(null);
  const [heightmap, setHeightmap] = useState("");
  // Generated land needs nothing of the author's. After that it is the last choice.
  const from = cfg.startFrom ?? "generated";
  const [width, setWidth] = useState("8");
  const [height, setHeight] = useState("8");
  const [colour, setColour] = useState(GROUND_COLOUR);
  const [ground, setGround] = useState("100");
  const [look, setLook] = useState<Look>(PLAIN);
  const [sample, setSample] = useState<SampleId>("canyon");
  const [land, setLand] = useState<LandFields>(landFieldDefaults);
  /** The TA folder the author picked, or null while they have not. */
  const [pickedTa, setPickedTa] = useState<string | null>(null);
  /** The game folder the author picked for a folder that holds only maps. */
  const [pickedGame, setPickedGame] = useState<string | null>(null);
  const [oaFolder, setOaFolder] = useState("");
  const [taMap, setTaMap] = useState<TaMap | null>(null);
  const [fit, setFit] = useState<TaFit>("pad");
  /** Whether the name is the author's own, which choosing a map keeps. */
  const [nameTyped, setNameTyped] = useState(false);
  const [progress, setProgress] = useState<TaImportProgress | null>(null);
  /** The TA map's trees and rocks as chosen, or null until they are read. */
  const [scenery, setScenery] = useState<PlacedScenery | null>(null);
  const [openAnnihilation] = useOpenAnnihilation();
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName("");
    setParent("");
    setTexture("");
    setPicture(null);
    setHeightmap("");
    setWidth("8");
    setHeight("8");
    setColour(GROUND_COLOUR);
    setGround("100");
    setLook(PLAIN);
    setSample("canyon");
    setLand(landFieldDefaults());
    setPickedTa(null);
    setPickedGame(null);
    setTaMap(null);
    setFit("pad");
    setNameTyped(false);
    setProgress(null);
    setError(null);
  }, [open]);

  // A sample brings its name, and takes it away again. One that the author typed stays.
  useEffect(() => {
    if (!open) return;
    const names: string[] = Object.values(SAMPLE_NAMES);
    const own = from === "sample" ? SAMPLE_NAMES[sample] : "";
    setName((now) => (now === "" || names.includes(now) ? own : now));
  }, [open, from, sample]);

  const written = useWrittenFolders();
  // biome-ignore lint/correctness/useExhaustiveDependencies: suggested once per opening, from the projects as they are then
  useEffect(() => {
    if (!open) return;
    let live = true;
    // A folder picked while this was looked up stays.
    void suggestedLocation(cfg, projects, written).then((dir) => {
      if (live) setParent((picked) => picked || dir);
    });
    return () => {
      live = false;
    };
  }, [open, cfg.lastProjectParent, cfg.lastOutDir]);

  const usesOa = !!openAnnihilation;
  const wantsOa = open && from === "ta" && usesOa;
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

  const taFolder = pickedTa ?? cfg.lastTaFolder ?? oaFolder;
  // Where the game may be, for a folder that holds only maps (#6562).
  const taGames =
    pickedGame !== null ? [pickedGame] : [cfg.lastTaFolder ?? "", oaFolder];
  const taMaps = useTaMaps(
    open && from === "ta" ? taFolder : "",
    [...new Set(taGames)].filter((game) => game && game !== taFolder),
  );
  const taGame = taMaps.listing?.game ?? null;
  const needsGame = !!taMaps.listing?.needsGame;
  const taFit: TaFit = taMap?.crop ? fit : "pad";
  const taSize = taMap && ((taFit === "crop" && taMap.crop) || taMap.pad);

  function pickTexture(path: string) {
    setTexture(path);
    setPicture(null);
  }

  function pickTaFolder(folder: string) {
    setPickedTa(folder);
    setPickedGame(null);
    setTaMap(null);
    if (!nameTyped) setName("");
  }

  function pickTaMap(map: TaMap) {
    setTaMap(map);
    if (!nameTyped) setName(folderName(map.name));
  }

  // Above the sea, since the map's highest point is twice the ground height.
  const groundHeight = Number(ground);
  const units = { width: Number(width), height: Number(height) };
  const sized = validSide(units.width) && validSide(units.height);
  const fits = sized && !tooManyUnits(units.width, units.height);
  const pictureError = !picture
    ? null
    : tooLargeToCompile(picture.width, picture.height)
      ? tooLargeText(picture.width, picture.height)
      : wholeSides(picture)
        ? null
        : wrongSidesText(picture);
  const scale = landScale(land, units);
  const ready = {
    images: texture !== "" && !pictureError,
    blank: fits && Number.isFinite(groundHeight) && groundHeight > 0,
    generated: fits && scale !== null,
    sample: true,
    ta: taSize !== null && !tooManyUnits(...taSize) && scenery !== null,
  }[from];
  const nameError = name.includes("..")
    ? t`The engine cannot load a map with two dots in a row in its name.`
    : null;
  const canCreate =
    !creating && name.trim() !== "" && !nameError && parent !== "" && ready;

  const toDo = toDoFirst({
    ...{ from, name, parent, texture, width, height, ground, needsGame },
    ...land,
    taMap: taMap !== null,
    sceneryRead: scenery !== null,
  });

  async function make(): Promise<NewProject> {
    const at = { parent, name: name.trim() };
    if (from === "images") {
      const made = await mcCreateProject({
        ...at,
        texture,
        ...(heightmap ? { heightmap } : {}),
      });
      return {
        name: at.name,
        folder: made.folder,
        texture: made.texture,
        ...(made.heightmap
          ? {
              heightmap: made.heightmap,
              ownHeightmap: true,
              minHeight: START_LOW,
              maxHeight: START_HIGH,
            }
          : {}),
      };
    }
    if (from === "ta" && taMap) {
      const onProgress = new Channel<TaImportProgress>();
      onProgress.onmessage = setProgress;
      const made = await mcImportTaMap({
        ...at,
        folder: taFolder,
        game: taGame,
        map: taMap.path,
        archive: taMap.archive,
        fit: taFit,
        models: scenery?.models ?? [],
        onProgress,
      });
      const features = (scenery?.features ?? []).filter(
        (feature) => !made.unreadModels.includes(feature.name),
      );
      // The Compile page reads this once, as it opens, so it is written first.
      const doc = taMapDoc(made, features);
      if (doc) {
        try {
          await mcWriteMapDoc({
            folder: made.folder,
            text: serializeMapDoc(doc),
          });
        } catch (err) {
          // The project is made, so it still opens.
          void notify({
            title:
              features.length > 0
                ? t`Couldn't save the map's metal spots, vents and features.`
                : t`Couldn't save the map's metal spots and vents.`,
            body: errorText(err),
            level: "error",
          });
        }
      }
      let vegmap: string | undefined;
      if (scenery && scenery.grass.length > 0) {
        try {
          ({ path: vegmap } = await mcWriteGrassCells({
            folder: made.folder,
            // A map size unit is 16 cells of 32 elmos.
            width: made.width * 16,
            height: made.height * 16,
            cells: scenery.grass,
          }));
        } catch (err) {
          void notify({
            title: t`Couldn't save the map's grass.`,
            body: errorText(err),
            level: "error",
          });
        }
      }
      if (made.dropped > 0) {
        void notify({
          title: plural(made.dropped, {
            one: "# start, metal spot or vent was outside the map and was left out.",
            other:
              "# starts, metal spots and vents were outside the map and were left out.",
          }),
          level: "info",
        });
      }
      if (made.unreadMarks > 0) {
        void notify({
          title: plural(made.unreadMarks, {
            one: "# picture of a metal spot or vent couldn't be read and was left out.",
            other:
              "# pictures of metal spots and vents couldn't be read and were left out.",
          }),
          level: "info",
        });
      }
      if (made.unreadModels.length > 0) {
        void notify({
          title: plural(made.unreadModels.length, {
            one: "# of Total Annihilation's models couldn't be read and was left out.",
            other:
              "# of Total Annihilation's models couldn't be read and were left out.",
          }),
          level: "info",
        });
      }
      if (made.noFlames) {
        void notify({
          title: t`The game's pictures of burning trees were too large, so trees will burn without flames.`,
          level: "info",
        });
      }
      // This goes into the map's own files, so it stays in English.
      const based = made.kingdoms
        ? "Based on a TA: Kingdoms map."
        : "Based on a Total Annihilation map.";
      return {
        name: at.name,
        folder: made.folder,
        texture: made.texture,
        heightmap: made.heightmap,
        ...(made.metalmap ? { metalmap: made.metalmap } : {}),
        ...(made.typemap ? { typemap: made.typemap } : {}),
        ...(vegmap ? { vegmap } : {}),
        ...(made.shinemap ? { shinemap: made.shinemap } : {}),
        minHeight: made.minHeight,
        maxHeight: made.maxHeight,
        exactTiles: true,
        mapinfo: {
          ...taMapinfo(made),
          description: made.description
            ? `${made.description} ${based}`
            : based,
        },
      };
    }
    if (from === "generated" && scale) {
      let land: { heights: string; picture: string; side: number };
      try {
        const built = await buildLandOffThread({
          choices: scale.choices,
          scale: scale.scale,
          columns: mapSamples(units.width),
          rows: mapSamples(units.height),
        });
        land = {
          heights: base64(built.heights),
          picture: base64(built.picture),
          side: built.side,
        };
      } catch (err) {
        const reason = errorText(err);
        throw new Error(
          t`Couldn't make land of this size. There may not be enough memory. ${reason}`,
        );
      }
      const made = await mcCreateGeneratedProject({
        ...at,
        ...units,
        ...land,
      });
      return {
        name: at.name,
        ...made,
        minHeight: -scale.scale.deepest,
        maxHeight: scale.scale.highest,
        groundDetail: true,
      };
    }
    if (from === "sample") return makeSample(at);
    const made = await mcCreateBlankProject({
      ...at,
      ...units,
      colour: channels(colour),
    });
    const tileLook = skyOf(look);
    let sky = lookSettings(tileLook?.settings);
    try {
      const list: Material[] = [];
      for (const kind of kindsOf(look)) {
        const { picture } = await mcAddMaterial({
          ...{ folder: made.folder, builtIn: kind },
          ...{ width: units.width * 512, height: units.height * 512 },
        });
        list.push(builtInMaterial(kind, picture));
      }
      await mcWriteMapDoc({
        folder: made.folder,
        text: serializeMapDoc({
          ...(look === PLAIN
            ? withLays(
                {
                  ...emptyMapDoc(),
                  ...{ materials: { list }, autoGround: RULES_ON },
                },
                look.id,
              )
            : withGroundLook(
                emptyMapDoc(),
                look,
                new Map(list.map((one) => [one.id, one])),
              )),
          ...(tileLook && { tileLook }),
        }),
      });
    } catch (err) {
      // The project is made, so it still opens, as a plain one.
      sky = null;
      void notify({
        title:
          look === PLAIN
            ? t`Couldn't turn on Automatic ground for the map.`
            : t`Couldn't give the map its look.`,
        body: errorText(err),
        level: "error",
      });
    }
    // The level heightmap sits halfway up, so the ground is at the height asked for, with
    // room to sculpt it both ways.
    return {
      name: at.name,
      ...made,
      minHeight: groundHeight - START_HIGH,
      maxHeight: groundHeight + START_HIGH,
      mapinfo: sky ? skyInfo(sky) : PLAIN_SKY,
    };
  }

  async function makeSample(at: {
    parent: string;
    name: string;
  }): Promise<NewProject> {
    const map = await loadSample(sample);
    const { width, height, ground: high } = map;
    const made = await mcCreateBlankProject({
      ...{ ...at, width, height },
      colour: channels(map.colour),
    });
    const list: Material[] = [];
    for (const one of map.doc.materials?.list ?? []) {
      if (!isMaterialKind(one.id)) continue;
      const { picture } = await mcAddMaterial({
        ...{ folder: made.folder, builtIn: one.id },
        ...{ width: width * 512, height: height * 512 },
      });
      list.push({ ...one, picture });
    }
    const doc = {
      ...map.doc,
      ...(map.doc.materials && {
        materials: { ...map.doc.materials, list },
      }),
    };
    // Without it the project is level ground and nothing else, so a failure is one of all of it.
    await mcWriteMapDoc({ folder: made.folder, text: serializeMapDoc(doc) });
    const sky = lookSettings(doc.tileLook?.settings);
    return {
      name: at.name,
      ...made,
      minHeight: high - START_HIGH,
      maxHeight: high + START_HIGH,
      mapinfo: { ...(sky && skyInfo(sky)), startRows: sampleStarts(map) },
    };
  }

  async function create(e: FormEvent) {
    e.preventDefault();
    if (!canCreate) return;
    setCreating(true);
    setError(null);
    try {
      const made = await make();
      if (cfg.rememberDirs)
        setCfg({
          ...cfg,
          lastProjectParent: parent,
          // The game's folder, which the next folder of maps may need.
          ...(from === "ta" ? { lastTaFolder: taGame ?? taFolder } : {}),
        });
      onCreated({
        ...made,
        mapinfo: { name: made.name, version: "1.0", ...made.mapinfo },
      });
      onOpenChange(false);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setCreating(false);
      setProgress(null);
    }
  }

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-black/55 backdrop-blur-[1px] data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0" />
        <DialogPrimitive.Content
          className={cn(
            "fixed inset-y-0 right-0 z-50 flex max-w-[96vw] flex-col border-l border-border bg-background shadow-xl duration-200 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right",
            from === "generated" || from === "ta" ? "w-[1100px]" : "w-[560px]",
          )}
        >
          <div className="flex items-center justify-between border-b border-border/60 px-5 py-4">
            <DialogPrimitive.Title className="text-base font-semibold">
              <Trans>Start a new project</Trans>
            </DialogPrimitive.Title>
            <DialogPrimitive.Close asChild>
              <Button variant="ghost" size="icon" aria-label={t`Close`}>
                <X className="size-4" />
              </Button>
            </DialogPrimitive.Close>
          </div>
          <DialogPrimitive.Description className="sr-only">
            {from === "images" ? (
              <Trans>
                Name the map, pick where its folder goes and its texture.
              </Trans>
            ) : from === "sample" ? (
              <Trans>Pick a sample map, name it and pick where it goes.</Trans>
            ) : from === "ta" ? (
              <Trans>
                Pick a Total Annihilation or TA: Kingdoms map, name it and pick
                where its folder goes.
              </Trans>
            ) : (
              <Trans>
                Name the map, pick where its folder goes, its size and its
                ground.
              </Trans>
            )}
          </DialogPrimitive.Description>

          <div className="flex min-h-0 flex-1">
            <form
              onSubmit={create}
              className={cn(
                "flex min-h-0 flex-col gap-5 overflow-auto px-5 py-5",
                from === "generated" || from === "ta"
                  ? "w-[460px] max-w-[50%] shrink-0"
                  : "flex-1",
              )}
            >
              <fieldset disabled={creating}>
                <legend className="mb-2 text-sm font-medium leading-none">
                  <Trans>Start from</Trans>
                </legend>
                <RadioGroup
                  value={from}
                  onValueChange={(v) =>
                    setCfg({ ...cfg, startFrom: v as StartFrom })
                  }
                  className="flex flex-wrap gap-4"
                  aria-label={t`Start from`}
                >
                  {[
                    { value: "generated", label: t`Generated land` },
                    { value: "blank", label: t`Blank map` },
                    { value: "images", label: t`Image files` },
                    { value: "sample", label: t`Sample map` },
                    {
                      value: "ta",
                      label: t`Total Annihilation or TA: Kingdoms map`,
                    },
                  ].map((choice) => (
                    <Label key={choice.value} className="py-1 font-normal">
                      <RadioGroupItem value={choice.value} />
                      {choice.label}
                    </Label>
                  ))}
                </RadioGroup>
              </fieldset>
              {from === "sample" && (
                <fieldset disabled={creating}>
                  <legend className="mb-2 text-sm font-medium leading-none">
                    <Trans>Map</Trans>
                  </legend>
                  <RadioGroup
                    value={sample}
                    onValueChange={(v) => setSample(v as SampleId)}
                    className="flex flex-col"
                    aria-label={t`Map`}
                  >
                    {SAMPLE_IDS.map((id) => (
                      <Label key={id} className="py-1 font-normal">
                        <RadioGroupItem value={id} />
                        {i18n._(SAMPLE_LABELS[id])}
                      </Label>
                    ))}
                  </RadioGroup>
                </fieldset>
              )}
              {from === "ta" && (
                <PathField
                  label={t`Folder of the installed game`}
                  value={taFolder}
                  onChange={pickTaFolder}
                  disabled={creating}
                  directory
                  defaultPath={taFolder || undefined}
                />
              )}
              {from === "ta" && (needsGame || pickedGame !== null) && (
                <PathField
                  label={t`Total Annihilation or TA: Kingdoms folder`}
                  value={pickedGame ?? ""}
                  onChange={setPickedGame}
                  disabled={creating}
                  directory
                />
              )}
              {from === "ta" && needsGame && pickedGame && (
                <p role="alert" className="text-sm text-destructive">
                  <Trans>
                    The game this map is for is not in {pickedGame}.
                  </Trans>
                </p>
              )}
              <Field label={t`Map name`}>
                <Input
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    setNameTyped(e.target.value !== "");
                  }}
                  disabled={creating}
                  placeholder="mymap"
                  autoFocus
                  aria-invalid={!!nameError}
                />
              </Field>
              {nameError && (
                <p role="alert" className="text-sm text-destructive">
                  {nameError}
                </p>
              )}
              <PathField
                label={t`Location`}
                value={parent}
                onChange={setParent}
                disabled={creating}
                directory
                defaultPath={parent || undefined}
              />
              {from === "ta" && taMap?.needsFit && (
                <TaFitField
                  map={taMap}
                  value={taFit}
                  onChange={setFit}
                  disabled={creating}
                />
              )}
              {from === "ta" && taSize && (
                <SizeWarning width={taSize[0]} height={taSize[1]} />
              )}
              {from === "ta" && taMap && taMaps.listing && !needsGame && (
                <TaSceneryFields
                  folder={taFolder}
                  taGame={taGame}
                  map={taMap.path}
                  archive={taMap.archive}
                  fit={taFit}
                  disabled={creating}
                  onChange={setScenery}
                />
              )}
              {(from === "blank" || from === "generated") && (
                <div className="grid grid-cols-2 gap-3">
                  <SideField
                    label={t`Width`}
                    value={width}
                    onChange={setWidth}
                    disabled={creating}
                  />
                  <SideField
                    label={t`Height`}
                    value={height}
                    onChange={setHeight}
                    disabled={creating}
                  />
                </div>
              )}
              {(from === "blank" || from === "generated") && sized && (
                <SizeWarning {...units} />
              )}
              {from === "generated" && (
                <GeneratedLandFields
                  value={land}
                  onChange={setLand}
                  disabled={creating}
                />
              )}
              {from === "images" && (
                <PathField
                  label={t`Texture`}
                  value={texture}
                  onChange={pickTexture}
                  onInfo={setPicture}
                  disabled={creating}
                  filters={[
                    {
                      name: t`Images`,
                      extensions: PICTURES,
                    },
                  ]}
                  defaultPath={cfg.lastTextureDir}
                  preview
                />
              )}
              {from === "images" && pictureError && (
                <Alert variant="destructive" className="p-2.5">
                  <AlertCircle size={14} />
                  <AlertDescription className="text-xs">
                    <p>{pictureError}</p>
                  </AlertDescription>
                </Alert>
              )}
              {from === "images" && (
                <PathField
                  label={t`Heightmap`}
                  value={heightmap}
                  onChange={setHeightmap}
                  disabled={creating}
                  filters={[
                    {
                      name: t`Images`,
                      extensions: [...PICTURES, "raw", "r16"],
                    },
                  ]}
                  defaultPath={texture || cfg.lastTextureDir}
                  preview
                  // A raw file has no picture to show.
                  previewPath={isRawHeightmap(heightmap) ? null : undefined}
                />
              )}
              {from === "blank" && (
                <>
                  <LookPicker
                    look={look}
                    onPick={setLook}
                    disabled={creating}
                  />
                  <ColourField
                    label={t`Ground colour`}
                    value={colour}
                    fallback={GROUND_COLOUR}
                    onChange={setColour}
                    disabled={creating}
                    resettable={false}
                  />
                  <Field label={t`Ground height`} unit={t`elmos`}>
                    <Input
                      type="number"
                      min={1}
                      step="any"
                      value={ground}
                      onChange={(e) => setGround(e.target.value)}
                      disabled={creating}
                    />
                  </Field>
                </>
              )}
              {creating && progress && (
                <TaImportProgressBar progress={progress} />
              )}
              {error && (
                <Alert variant="destructive" className="p-2.5">
                  <AlertCircle size={14} />
                  <AlertDescription className="text-xs">
                    <p>{error}</p>
                  </AlertDescription>
                </Alert>
              )}
              <div className="sticky -bottom-5 -mx-5 -mb-5 flex items-center justify-end gap-3 bg-background px-5 py-3">
                {from === "ta" && scenery && (
                  <span role="status" className="text-sm">
                    {plural(scenery.features.length, {
                      one: "# feature",
                      other: "# features",
                    })}
                    {", "}
                    {plural(scenery.grass.length, {
                      one: "# grass cell",
                      other: "# grass cells",
                    })}
                  </span>
                )}
                {toDo && !creating && (
                  <p
                    id="new-project-to-do"
                    aria-live="polite"
                    className="mr-auto text-sm text-muted-foreground"
                  >
                    {toDo}
                  </p>
                )}
                <Button
                  type="submit"
                  disabled={!canCreate}
                  aria-describedby={toDo ? "new-project-to-do" : undefined}
                >
                  {creating && <Loader2 className="animate-spin" />}
                  <Trans>Create project</Trans>
                </Button>
              </div>
            </form>
            {from === "generated" && sized && (
              <GeneratedLandPreview land={land} units={units} />
            )}
            {from === "ta" && (
              <TaMapList
                folder={taFolder}
                maps={taMaps}
                selected={taMap}
                onSelect={pickTaMap}
                disabled={creating}
              />
            )}
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
