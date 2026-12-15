import { Trans, useLingui } from "@lingui/react/macro";
import { Button, Input } from "@picoframe/frame";
import { AlertCircle, Loader2, X } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { type FormEvent, useEffect, useState } from "react";
import { Field } from "@/components/Field";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { errorText } from "@/lib/helpers";
import { mcCreateProject } from "../../bindings";
import { useMapconvConfig } from "../../config";
import { PathField } from "./PathField";

/**
 * A right-hand drawer that starts a new map: it asks for a name, a folder to
 * put the project in and the texture to paint the map with, then makes the
 * project folder and hands it back. Styled as `MapPickerDrawer`.
 */
export function NewProjectDrawer({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (project: {
    name: string;
    folder: string;
    texture: string;
  }) => void;
}) {
  const { t } = useLingui();
  const [cfg] = useMapconvConfig();
  const [name, setName] = useState("");
  const [parent, setParent] = useState("");
  const [texture, setTexture] = useState("");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName("");
    setParent(cfg.lastOutDir ?? "");
    setTexture("");
    setError(null);
  }, [open, cfg.lastOutDir]);

  const canCreate =
    !creating && name.trim() !== "" && parent !== "" && texture !== "";

  async function create(e: FormEvent) {
    e.preventDefault();
    if (!canCreate) return;
    setCreating(true);
    setError(null);
    try {
      const made = await mcCreateProject({
        parent,
        name: name.trim(),
        texture,
      });
      onCreated({ name: name.trim(), ...made });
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
            <Trans>
              Name the map, pick where its folder goes and its texture.
            </Trans>
          </DialogPrimitive.Description>

          <form
            onSubmit={create}
            className="flex min-h-0 flex-1 flex-col gap-5 overflow-auto px-5 py-5"
          >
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
              defaultPath={cfg.lastOutDir}
            />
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
