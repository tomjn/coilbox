import { Trans, useLingui } from "@lingui/react/macro";
import { Button, cn, Input } from "@picoframe/frame";
import { AlertCircle, Loader2, X } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { type FormEvent, useEffect, useState } from "react";
import { Field } from "@/components/Field";
import { OptionSelect } from "@/components/OptionSelect";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { errorText } from "@/lib/helpers";
import {
  mcCreateBlankProject,
  mcCreateGeneratedProject,
  mcCreateProject,
} from "../../bindings";
import { useMapconvConfig } from "../../config";
import { mapSamples } from "../../generatedLand";
import { buildLandOffThread } from "../../generatedLandJobs";
import { outsideProjects } from "../../newProjectLocation";
import type { MapProject } from "../../projects";
import {
  base64,
  GeneratedLandFields,
  GeneratedLandPreview,
  type LandFields,
  landFieldDefaults,
  landScale,
} from "./GeneratedLand";
import { ColourField } from "./MapinfoOptions";
import { PathField } from "./PathField";

/** What a new project starts from. */
type StartFrom = "images" | "blank" | "generated";

/** A project the drawer made. `heightmap` and the heights its ends stand for
 * come with a blank map and with generated land. */
export interface NewProject {
  name: string;
  folder: string;
  texture: string;
  heightmap?: string;
  minHeight?: number;
  maxHeight?: number;
  /** Write ground detail once the map is first compiled. */
  groundDetail?: boolean;
}

/** A blank map's sides, in the map size units lobbies show. */
const SIZES = Array.from({ length: 16 }, (_, i) => {
  const size = String((i + 1) * 2);
  return { value: size, label: size };
});

const GROUND_COLOUR = "#6f6a4f";

/** `#6f6a4f` as three channels from 0 to 255. */
function channels(hex: string): [number, number, number] {
  const channel = (at: number) => Number.parseInt(hex.slice(at, at + 2), 16);
  return [channel(1), channel(3), channel(5)];
}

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
  const { t } = useLingui();
  const [cfg, setCfg] = useMapconvConfig();
  const [name, setName] = useState("");
  const [parent, setParent] = useState("");
  const [texture, setTexture] = useState("");
  const [from, setFrom] = useState<StartFrom>("images");
  const [width, setWidth] = useState("8");
  const [height, setHeight] = useState("8");
  const [colour, setColour] = useState(GROUND_COLOUR);
  const [ground, setGround] = useState("100");
  const [land, setLand] = useState<LandFields>(landFieldDefaults);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName("");
    setParent("");
    setTexture("");
    setFrom("images");
    setWidth("8");
    setHeight("8");
    setColour(GROUND_COLOUR);
    setGround("100");
    setLand(landFieldDefaults());
    setError(null);
  }, [open]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: suggested once per opening, from the projects as they are then
  useEffect(() => {
    if (!open) return;
    let live = true;
    const suggestion =
      cfg.lastProjectParent !== undefined
        ? Promise.resolve(cfg.lastProjectParent)
        : outsideProjects(cfg.lastOutDir ?? "", projects);
    // A folder picked while this was looked up stays.
    void suggestion.then((dir) => {
      if (live) setParent((picked) => picked || dir);
    });
    return () => {
      live = false;
    };
  }, [open, cfg.lastProjectParent, cfg.lastOutDir]);

  // Above the sea, since the map's highest point is twice the ground height.
  const groundHeight = Number(ground);
  const units = { width: Number(width), height: Number(height) };
  const scale = landScale(land, units);
  const ready = {
    images: texture !== "",
    blank: Number.isFinite(groundHeight) && groundHeight > 0,
    generated: scale !== null,
  }[from];
  const canCreate = !creating && name.trim() !== "" && parent !== "" && ready;

  async function make(): Promise<NewProject> {
    const at = { parent, name: name.trim() };
    if (from === "images") {
      const made = await mcCreateProject({ ...at, texture });
      return { name: at.name, ...made };
    }
    if (from === "generated" && scale) {
      const built = await buildLandOffThread({
        choices: scale.choices,
        scale: scale.scale,
        columns: mapSamples(units.width),
        rows: mapSamples(units.height),
      });
      const made = await mcCreateGeneratedProject({
        ...at,
        ...units,
        heights: base64(built.heights),
        picture: base64(built.picture),
        side: built.side,
      });
      return {
        name: at.name,
        ...made,
        minHeight: -scale.scale.deepest,
        maxHeight: scale.scale.highest,
        groundDetail: true,
      };
    }
    const made = await mcCreateBlankProject({
      ...at,
      ...units,
      colour: channels(colour),
    });
    // The level heightmap sits halfway up, so the ground is at the height
    // asked for.
    return {
      name: at.name,
      ...made,
      minHeight: 0,
      maxHeight: groundHeight * 2,
    };
  }

  async function create(e: FormEvent) {
    e.preventDefault();
    if (!canCreate) return;
    setCreating(true);
    setError(null);
    try {
      const made = await make();
      if (cfg.rememberDirs) setCfg({ ...cfg, lastProjectParent: parent });
      onCreated(made);
      onOpenChange(false);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setCreating(false);
    }
  }

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-black/55 backdrop-blur-[1px] data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0" />
        <DialogPrimitive.Content
          className={cn(
            "fixed inset-y-0 right-0 z-50 flex max-w-[96vw] flex-col border-l border-border bg-background shadow-xl duration-200 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right",
            from === "generated" ? "w-[1100px]" : "w-[560px]",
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
                from === "generated"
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
                  onValueChange={(v) => setFrom(v as StartFrom)}
                  className="flex flex-wrap gap-4"
                  aria-label={t`Start from`}
                >
                  {[
                    { value: "images", label: t`Image files` },
                    { value: "blank", label: t`Blank map` },
                    { value: "generated", label: t`Generated land` },
                  ].map((choice) => (
                    <Label key={choice.value} className="py-1 font-normal">
                      <RadioGroupItem value={choice.value} />
                      {choice.label}
                    </Label>
                  ))}
                </RadioGroup>
              </fieldset>
              <Field
                label={t`Map name`}
                hint={t`also the project folder's name`}
              >
                <Input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  disabled={creating}
                  placeholder="mymap"
                  autoFocus
                />
              </Field>
              <PathField
                label={t`Location`}
                hint={t`the project folder is made inside this one`}
                value={parent}
                onChange={setParent}
                disabled={creating}
                directory
                defaultPath={parent || undefined}
              />
              {from !== "images" && (
                <div className="grid grid-cols-2 gap-3">
                  <Field label={t`Width`} hint={t`in map size units`}>
                    <OptionSelect
                      value={width}
                      onValueChange={setWidth}
                      options={SIZES}
                      disabled={creating}
                    />
                  </Field>
                  <Field label={t`Height`} hint={t`in map size units`}>
                    <OptionSelect
                      value={height}
                      onValueChange={setHeight}
                      options={SIZES}
                      disabled={creating}
                    />
                  </Field>
                </div>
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
                  hint={t`the map's colour image · each side a multiple of 1024px`}
                  value={texture}
                  onChange={setTexture}
                  disabled={creating}
                  filters={[
                    {
                      name: t`Images`,
                      extensions: [
                        "png",
                        "bmp",
                        "tga",
                        "jpg",
                        "jpeg",
                        "tif",
                        "tiff",
                      ],
                    },
                  ]}
                  defaultPath={cfg.lastTextureDir}
                  preview
                />
              )}
              {from === "blank" && (
                <>
                  <ColourField
                    label={t`Ground colour`}
                    value={colour}
                    fallback={GROUND_COLOUR}
                    onChange={setColour}
                    disabled={creating}
                    resettable={false}
                  />
                  <Field label={t`Ground height`} hint={t`elmos above the sea`}>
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
              {error && (
                <Alert variant="destructive" className="p-2.5">
                  <AlertCircle size={14} />
                  <AlertDescription className="text-xs">
                    <p>{error}</p>
                  </AlertDescription>
                </Alert>
              )}
              <div className="flex justify-end">
                <Button type="submit" disabled={!canCreate}>
                  {creating && <Loader2 className="animate-spin" />}
                  <Trans>Create project</Trans>
                </Button>
              </div>
            </form>
            {from === "generated" && (
              <GeneratedLandPreview land={land} units={units} />
            )}
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
