import { Trans, useLingui } from "@lingui/react/macro";
import { Button, Input } from "@picoframe/frame";
import { AlertCircle, Loader2, X } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { type FormEvent, useEffect, useState } from "react";
import { Field } from "@/components/Field";
import { OptionSelect } from "@/components/OptionSelect";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { errorText } from "@/lib/helpers";
import { mcCreateBlankProject, mcCreateProject } from "../../bindings";
import { useMapconvConfig } from "../../config";
import { outsideProjects } from "../../newProjectLocation";
import type { MapProject } from "../../projects";
import { ColourField } from "./MapinfoOptions";
import { PathField } from "./PathField";

/** What a new project starts from. */
type StartFrom = "images" | "blank";

/** A project the drawer made. `heightmap` and `groundHeight` come with a blank
 * map, whose ground is level. */
export interface NewProject {
  name: string;
  folder: string;
  texture: string;
  heightmap?: string;
  groundHeight?: number;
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
  const ready = {
    images: texture !== "",
    blank: Number.isFinite(groundHeight) && groundHeight > 0,
  }[from];
  const canCreate = !creating && name.trim() !== "" && parent !== "" && ready;

  async function make(): Promise<NewProject> {
    const at = { parent, name: name.trim() };
    if (from === "images") {
      const made = await mcCreateProject({ ...at, texture });
      return { name: at.name, ...made };
    }
    const made = await mcCreateBlankProject({
      ...at,
      width: Number(width),
      height: Number(height),
      colour: channels(colour),
    });
    return { name: at.name, ...made, groundHeight };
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
        <DialogPrimitive.Content className="fixed inset-y-0 right-0 z-50 flex w-[560px] max-w-[92vw] flex-col border-l border-border bg-background shadow-xl duration-200 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right">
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

          <form
            onSubmit={create}
            className="flex min-h-0 flex-1 flex-col gap-5 overflow-auto px-5 py-5"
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
                ].map((choice) => (
                  <Label key={choice.value} className="py-1 font-normal">
                    <RadioGroupItem value={choice.value} />
                    {choice.label}
                  </Label>
                ))}
              </RadioGroup>
            </fieldset>
            <Field label={t`Map name`} hint={t`also the project folder's name`}>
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
            {from === "images" ? (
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
            ) : (
              <>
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
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
