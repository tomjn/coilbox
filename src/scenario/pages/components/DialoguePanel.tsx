/**
 * The dialogue panel: the radio messages a trigger plays, and the portrait and
 * voice clip each one carries.
 *
 * A line is not shown by being written. A `dialogue` action names one and the
 * runtime plays it, so this panel is the words and the media, and the trigger
 * panel is when.
 *
 * It names one by id, which is also what the compiled mission is addressed by
 * and what a mission problem calls a line. So the id is minted once and shown
 * here rather than edited (issue #2248). It used to be the name box, and typing
 * in it rewrote every trigger that played the line.
 *
 * `portrait` and `audio` are bare file names, not paths and not data URIs,
 * because LuaUI loads them out of the game's VFS beside the compiled mission.
 * Importing one copies the author's file into the scenario's own media folder
 * under a minted name, so the document never depends on where the author keeps
 * their art.
 *
 * The preview reads that stored file back over the `coilbox://` protocol's
 * `scenario` root, so a voice clip streams and seeks like any other audio
 * source instead of arriving as one base64 string. A mission a game ships has
 * no file in that store, so its clips come out of the game archive instead:
 * see {@link useClipSrc}.
 */

import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { open } from "@tauri-apps/plugin-dialog";
import {
  Copy,
  ImageIcon,
  MessageSquare,
  Plus,
  Trash2,
  Volume2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Textarea } from "@/components/ui/textarea";
import { describeError } from "@/i18n/uiError";
import { playableMediaUrl } from "@/lib/mediaStream";
import { useFieldText } from "@/lib/useFieldText";
import { loadedCampaigns } from "../../../campaign/campaigns";
import { clipIsAttached } from "../../../campaign/scenarioMedia";
import type { Scenario, ScenarioDialogue } from "../../model";
import { dialogueClipUrl, readDialogueClip } from "../../scenarioMedia";
import { deleteScenarioMedia, importScenarioMedia } from "../../storage";
import type { MissionIssue } from "../../validate";
import { notifyDeleted } from "./deleteNotice";
import { editedScenario, type ScenarioEdit } from "./edits";
import { EditorPanel, FieldProblem, TextField } from "./panels";
import {
  addDialogue,
  dialogueMedia,
  duplicateDialogue,
  editDialogue,
  nextDialogueId,
  portraitDrawable,
  removeDialogue,
} from "./registries";
import { entryFieldProblem } from "./triggerProblems";

/** What the file dialog offers for each of the two clips. The engine reads more
 *  image formats than these, but these are the ones a portrait is drawn in.
 *  `dds` stays on the list because it is what a game's own art is shipped as,
 *  even though the preview cannot show one: see {@link portraitDrawable}. */
const FILTER_EXTENSIONS = {
  portrait: ["png", "jpg", "jpeg", "dds", "bmp"],
  audio: ["ogg", "wav", "mp3"],
};

/** Whether any line of the document names this clip. A duplicated line names the
 *  same files as the line it was copied from. */
function clipIsNamed(scenario: Scenario, file: string): boolean {
  return scenario.dialogue.some((line) => dialogueMedia(line).includes(file));
}

/**
 * Drop a clip a line no longer names, unless another line (issue #6717) or a
 * campaign mission (issue #871) still names it.
 *
 * The lines are read from `current` once the campaigns have loaded, because an
 * undo in between can put the reference back.
 *
 * The editor owns the scenario document, but not the missions that snapshotted
 * it, and such a mission loads its portraits and voices by file name out of this
 * same store. So a clip one of them still names is left orphaned rather than
 * deleted, which is the trade issue #866 made for a whole deleted scenario. The
 * campaign list is read at delete time rather than through `useCampaigns`,
 * because a cold cache would read as "no campaigns" and delete the file.
 */
async function dropClip(current: () => Scenario, file: string): Promise<void> {
  const campaigns = await loadedCampaigns();
  const scenario = current();
  if (clipIsNamed(scenario, file)) return;
  const attached = clipIsAttached(
    campaigns.map((c) => c.campaign),
    scenario.id,
    file,
  );
  if (!attached) await deleteScenarioMedia(scenario.id, file);
}

export function DialoguePanel({
  scenario,
  onChange,
  onUndo,
  issues,
}: {
  scenario: Scenario;
  /** Applies an edit to the document as it stands, at once. */
  onChange: (edit: ScenarioEdit) => void;
  /** The page's own step back, the same one Cmd+Z and the map toolbar call.
   *  Handed to a delete's undo notice so that button does exactly what the
   *  shortcut does rather than a second way of getting there (issue #2280,
   *  issue #2306). */
  onUndo: () => void;
  /** What the validator has found wrong with the mission (issue #2339). A
   *  line with no text is the one of these a line's own field can show, the
   *  way a team select already does (issue #2307): the rest name a placement
   *  or a def rather than a field on this panel. */
  issues: MissionIssue[];
}) {
  const { t } = useLingui();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // The document as it stands, for work that finishes after an await.
  const latest = useRef(scenario);
  latest.current = scenario;
  const current = useCallback(() => latest.current, []);
  // An import can finish after the author has left the editor. It writes nothing
  // then, because the document it would write is no longer the newest one.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const change = (edit: ScenarioEdit) => {
    if (!mounted.current) return;
    onChange((doc) => {
      latest.current = editedScenario(doc, edit);
      return latest.current;
    });
  };
  const selected =
    scenario.dialogue.find((d) => d.id === selectedId) ??
    scenario.dialogue[0] ??
    null;

  const count = scenario.dialogue.length;
  const create = () => {
    const id = nextDialogueId(scenario);
    change(addDialogue(scenario, id));
    setSelectedId(id);
  };

  return (
    <EditorPanel
      title={t`Dialogue`}
      icon={MessageSquare}
      summary={
        count === 0
          ? t`Nobody says anything yet`
          : plural(count, { one: "# line", other: "# lines" })
      }
    >
      <div className="flex flex-col gap-4 lg:flex-row">
        <div className="flex shrink-0 flex-col gap-2 lg:w-72">
          {count === 0 ? (
            <p className="text-xs text-muted-foreground">
              <Trans>
                A line is a radio message: who is speaking, what they say, and
                the portrait and voice clip that go with it. A trigger's{" "}
                <code>dialogue</code> action plays one.
              </Trans>
            </p>
          ) : (
            <ul className="flex flex-col gap-1">
              {scenario.dialogue.map((line) => (
                <li key={line.id}>
                  <DialogueRow
                    line={line}
                    current={line.id === selected?.id}
                    onSelect={() => setSelectedId(line.id)}
                  />
                </li>
              ))}
            </ul>
          )}
          <Button
            size="sm"
            variant="outline"
            className="h-7 gap-1.5 px-2 text-xs"
            onClick={create}
          >
            <Plus className="size-3.5" /> <Trans>New line</Trans>
          </Button>
        </div>

        {selected && (
          <div className="min-w-0 flex-1">
            <DialogueForm
              key={selected.id}
              line={selected}
              scenario={scenario}
              current={current}
              onChange={change}
              onSelect={setSelectedId}
              onUndo={onUndo}
              issues={issues}
            />
          </div>
        )}
      </div>
    </EditorPanel>
  );
}

/** One line in the list: who says it, and what they say. */
function DialogueRow({
  line,
  current,
  onSelect,
}: {
  line: ScenarioDialogue;
  current: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      className={`flex w-full flex-col gap-0.5 rounded-md border px-2 py-1.5 text-left ${
        current
          ? "border-primary/60 bg-primary/10"
          : "border-border/50 hover:bg-muted/40"
      }`}
    >
      <span className="flex items-center gap-1.5">
        <span className="min-w-0 flex-1 truncate text-xs font-medium">
          {line.speaker.trim() || (
            <span className="font-normal text-muted-foreground">
              <Trans>No speaker yet</Trans>
            </span>
          )}
        </span>
        {line.portrait && <ImageIcon className="size-3 shrink-0 opacity-60" />}
        {line.audio && <Volume2 className="size-3 shrink-0 opacity-60" />}
      </span>
      <span className="truncate text-[11px] text-muted-foreground">
        {line.text.trim() || line.id}
      </span>
    </button>
  );
}

/** What the delete notice calls a line: who says it and what they say, cut
 *  short so the toast reads as a line rather than a paragraph, and the id it
 *  was minted with if the author deleted it before writing anything. The same
 *  shape as {@link objectiveLabel} in ObjectivePanel. */
function dialogueLabel(line: ScenarioDialogue): string {
  const speaker = line.speaker.trim();
  const text = line.text.trim();
  const said = speaker && text ? `${speaker}: ${text}` : speaker || text;
  if (!said) return line.id;
  return said.length > 40 ? `${said.slice(0, 40)}…` : said;
}

/** The selected line: its id, who says it, what they say, and its clips. */
function DialogueForm({
  line,
  scenario,
  current,
  onChange,
  onSelect,
  onUndo,
  issues,
}: {
  line: ScenarioDialogue;
  scenario: Scenario;
  /** The document as it stands, for reading after an await. */
  current: () => Scenario;
  onChange: (edit: ScenarioEdit) => void;
  onSelect: (id: string | null) => void;
  onUndo: () => void;
  issues: MissionIssue[];
}) {
  const { t } = useLingui();
  // The words are held here while they are typed and written when the box is
  // left, because every change is saved. That copy follows the line when the
  // line changes on its own, which is what an undo does (issue #2185): the form
  // is keyed by the line's id and the words are not the id, so nothing remounts
  // it and the box carried on showing the words from before the step back.
  const [text, setText] = useFieldText(line.text);
  const [error, setError] = useState<string | null>(null);
  const textDescribedBy = useId();
  // `checkText` in validate.ts reports this as a warning, never an error: a
  // blank line still plays, it just opens the radio panel on an empty
  // message until somebody writes it. So this is shown next to the field the
  // same way a difficulty range problem is, without claiming the text was
  // refused.
  const textProblem = entryFieldProblem(issues, "dialogue", line.id, "text");

  const edit = (patch: Partial<Omit<ScenarioDialogue, "id">>) =>
    onChange(editDialogue(scenario, line.id, patch));
  const duplicate = () => {
    const id = nextDialogueId(scenario);
    onChange(duplicateDialogue(scenario, line.id, id));
    onSelect(id);
  };

  /** Copy a file the author picked into the scenario's media folder, and drop
   *  whatever the line held before, so a replaced clip is not left on disk. The
   *  author can edit while the file dialog is open, so both what the line held
   *  and what it is written into come from the document as it stands. */
  const importMedia = async (field: "portrait" | "audio") => {
    setError(null);
    try {
      const src = await open({
        multiple: false,
        filters: [
          {
            name: field === "portrait" ? t`Image` : t`Audio`,
            extensions: FILTER_EXTENSIONS[field],
          },
        ],
      });
      if (typeof src !== "string") return;
      const file = await importScenarioMedia(scenario.id, src);
      const previous = current().dialogue.find((d) => d.id === line.id)?.[
        field
      ];
      onChange((doc) => editDialogue(doc, line.id, { [field]: file }));
      if (previous) await dropClip(current, previous);
    } catch (e) {
      setError(describeError(e));
    }
  };

  const dropMedia = async (field: "portrait" | "audio") => {
    const file = line[field];
    edit({ [field]: undefined });
    if (file) {
      try {
        await dropClip(current, file);
      } catch {
        // The reference is gone either way, so a clip left on disk is not worth
        // stopping the author over.
      }
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-1.5">
        {/* Read only. The mission problems list names a line by this, so it is
            worth being able to read, and nothing moves it (issue #2248). */}
        <span className="font-mono text-xs text-muted-foreground">
          {line.id}
        </span>
        <TextField
          value={line.speaker}
          label={t`Speaker`}
          placeholder={t`Speaker`}
          onCommit={(speaker) => edit({ speaker })}
          className="h-7 w-44 text-xs"
        />
        <Button
          size="sm"
          variant="ghost"
          className="ml-auto h-7 gap-1.5 px-2 text-xs"
          onClick={duplicate}
        >
          <Copy className="size-3.5" /> <Trans>Duplicate</Trans>
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="h-7 gap-1.5 px-2 text-xs text-destructive hover:text-destructive"
          onClick={() => {
            const next = removeDialogue(scenario, line.id);
            const clips = dialogueMedia(line).filter(
              (file) => !clipIsNamed(next, file),
            );
            onChange(next);
            onSelect(null);
            for (const file of clips) {
              void dropClip(current, file).catch(() => {});
            }
            // Undo puts the line straight back, id, words and clip
            // references included: it is one more step in the same history
            // as everything else on this page. What it cannot promise back is
            // the clip itself. `dropClip` above deletes the file off disk
            // (issue #871's campaign exemption aside), and that deletion has
            // no undo of its own, so the notice says so rather than
            // implying Undo is as complete here as it is everywhere else
            // (issue #2306).
            const label = dialogueLabel(line);
            const message =
              clips.length > 0
                ? t`Deleted dialogue line "${label}". Undo brings back the line; its clip may already be gone.`
                : t`Deleted dialogue line "${label}".`;
            notifyDeleted(message, onUndo);
          }}
        >
          <Trash2 className="size-3.5" /> <Trans>Delete</Trans>
        </Button>
      </div>

      <div className="flex flex-col gap-0.5">
        <Textarea
          aria-label={t`What is said`}
          aria-describedby={textDescribedBy}
          value={text}
          placeholder={t`Contact! Raiders inbound from the north pass.`}
          className="min-h-16 text-xs"
          onChange={(e) => setText(e.target.value)}
          onBlur={() => {
            if (text !== line.text) edit({ text });
          }}
        />
        <FieldProblem id={textDescribedBy} problem={textProblem} />
      </div>

      {error && (
        <p className="rounded bg-destructive/15 px-2 py-1.5 text-[11px] text-destructive">
          {error}
        </p>
      )}

      <div className="flex flex-col gap-2 sm:flex-row">
        {/* Keyed on the file so replacing a clip starts over rather than
            inheriting the previous one's load failure. */}
        <MediaField
          key={`portrait:${line.portrait ?? ""}`}
          field="portrait"
          file={line.portrait}
          scenarioId={scenario.id}
          onImport={() => void importMedia("portrait")}
          onDrop={() => void dropMedia("portrait")}
        />
        <MediaField
          key={`audio:${line.audio ?? ""}`}
          field="audio"
          file={line.audio}
          scenarioId={scenario.id}
          onImport={() => void importMedia("audio")}
          onDrop={() => void dropMedia("audio")}
        />
      </div>

      <p className="text-[11px] text-muted-foreground">
        <Trans>
          A clip is copied into this scenario, so the author's own file can move
          afterwards. Both travel with an export, and both are written beside
          the compiled mission at launch, where the engine loads them by name.
        </Trans>
      </p>
    </div>
  );
}

/**
 * Where the preview draws this clip from, and whether reading it failed.
 *
 * A stored scenario answers straight away with a `scenario://` URL, so the
 * common case never blanks the preview for a frame. A mission a game ships has
 * nothing in that store: its clips are inside the game archive, so they are
 * pulled out and held as a `data:` URI for as long as the panel is open (issue
 * #2235). Before that read existed the editor drew no portrait for one of those
 * missions at all, and said nothing about why.
 */
function useClipSrc(scenarioId: string, file: string | undefined) {
  const direct = file ? dialogueClipUrl(scenarioId, file) : null;
  const [read, setRead] = useState<string | null>(null);
  const [unreadable, setUnreadable] = useState(false);

  useEffect(() => {
    setRead(null);
    setUnreadable(false);
    if (!file || direct) return;
    let live = true;
    readDialogueClip(scenarioId, file).then(
      (url) => live && setRead(url),
      (e) => {
        if (!live) return;
        console.warn("could not read the dialogue clip", file, e);
        setUnreadable(true);
      },
    );
    return () => {
      live = false;
    };
  }, [scenarioId, file, direct]);

  return { src: direct ?? read, unreadable };
}

/** One of a line's two clips: what it holds, what it looks or sounds like, and
 *  the buttons that change it. */
function MediaField({
  field,
  file,
  scenarioId,
  onImport,
  onDrop,
}: {
  field: "portrait" | "audio";
  file: string | undefined;
  scenarioId: string;
  onImport: () => void;
  onDrop: () => void;
}) {
  const { t } = useLingui();
  const [undrawable, setUndrawable] = useState(false);
  const { src, unreadable } = useClipSrc(scenarioId, file);
  const failed = undrawable || unreadable;
  const Icon = field === "portrait" ? ImageIcon : Volume2;

  return (
    <section className="flex min-w-0 flex-1 flex-col gap-2 rounded-md border border-border/50 p-2">
      <header className="flex items-center gap-1.5">
        <Icon className="size-3.5 shrink-0 text-muted-foreground" />
        <h3 className="text-xs font-medium">
          {field === "portrait" ? t`Portrait` : t`Voice clip`}
        </h3>
        {file && (
          <Button
            size="sm"
            variant="ghost"
            className="ml-auto size-6 p-0 text-destructive hover:text-destructive"
            aria-label={
              field === "portrait"
                ? t`Remove the portrait`
                : t`Remove the audio`
            }
            onClick={onDrop}
          >
            <X className="size-3.5" />
          </Button>
        )}
      </header>

      {file ? (
        <>
          {failed ? (
            <p className="text-[11px] text-amber-300">
              <Trans>
                The file is in the document but could not be read back, so it
                will be missing from the mission too.
              </Trans>
            </p>
          ) : field === "portrait" && !portraitDrawable(file) ? (
            <p className="text-[11px] text-muted-foreground">
              <Trans>
                DDS is a format the engine reads and no browser engine does, so
                coilbox cannot show it here. The mission still gets it.
              </Trans>
            </p>
          ) : !src ? (
            <p className="text-[11px] text-muted-foreground">
              <Trans>Reading the file…</Trans>
            </p>
          ) : field === "portrait" ? (
            <img
              src={src}
              alt={t`The portrait this line shows`}
              className="size-24 rounded border border-border/50 object-cover"
              onError={() => setUndrawable(true)}
            />
          ) : (
            // biome-ignore lint/a11y/useMediaCaption: the caption of a voice clip is the line's own text, which is in the box above it
            <audio
              src={playableMediaUrl(src)}
              controls
              className="w-full"
              onError={() => setUndrawable(true)}
            />
          )}
          <p className="truncate font-mono text-[10px] text-muted-foreground">
            {file}
          </p>
        </>
      ) : (
        <Button
          size="sm"
          variant="outline"
          className="h-7 gap-1.5 px-2 text-xs"
          onClick={onImport}
        >
          <Plus className="size-3.5" />
          {field === "portrait" ? t`Import an image` : t`Import a clip`}
        </Button>
      )}
    </section>
  );
}
