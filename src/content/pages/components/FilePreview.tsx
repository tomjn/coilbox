import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { Check, Copy, Download, FileQuestion } from "lucide-react";
import { useState } from "react";
import { CodeBlock } from "@/components/CodeBlock";
import { Skeleton } from "@/components/ui/skeleton";
import { formatBytes } from "@/lib/format";
import type { CodeLanguage } from "@/lib/highlight";
import { modelFormatFor } from "../../archiveModel";
import type { ArchiveFileResult } from "../../bindings";
import { ArchiveModelPreview } from "./ArchiveModelPreview";
import { Centered } from "./states";

/** Extension -> language. Anything unmapped renders as plain text. */
const LANG: Record<string, CodeLanguage> = {
  lua: "lua",
  json: "json",
  xml: "xml",
  html: "html",
  css: "css",
  js: "javascript",
  md: "markdown",
  yml: "yaml",
  yaml: "yaml",
  glsl: "glsl",
  h: "c",
  bos: "c",
  // Spring's TDF-family config files are INI-shaped enough to read well as INI.
  cfg: "ini",
  ini: "ini",
  tdf: "ini",
  fbi: "ini",
  smd: "ini",
  gui: "ini",
};

function langFor(path: string): CodeLanguage {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  return LANG[ext] ?? "text";
}

/** The selected member's contents: a drawn model, highlighted text, an inline
 * image, or a metadata-only notice for binary / too-large files. */
function PreviewBody({
  path,
  result,
  loading,
  archive,
  archiveLabel,
  enginePath,
  dataDir,
  size,
}: {
  path: string;
  result: ArchiveFileResult | null;
  loading: boolean;
  archive: string;
  archiveLabel?: string;
  enginePath?: string;
  dataDir?: string;
  size?: number;
}) {
  const { t } = useLingui();
  // Models are classified here rather than by the preview command, which
  // decodes bytes and has nothing to make of a `.3do`. The read they need is a
  // different one anyway: it mounts the archive set to resolve the model's
  // textures, which no other preview pays for.
  const model = modelFormatFor(path);
  if (model) {
    return (
      <ArchiveModelPreview
        enginePath={enginePath}
        dataDir={dataDir}
        archive={archive}
        archiveLabel={archiveLabel}
        path={path}
        format={model}
        size={size}
      />
    );
  }
  if (loading) {
    return (
      <Skeleton className="h-full min-h-40 rounded-lg border border-border/50 bg-card" />
    );
  }
  if (!result || result.failure) {
    return (
      <Centered>
        <Trans>Could not read this file.</Trans>
        {result?.failure && (
          <span className="max-w-full break-words font-mono text-xs">
            {result.failure}
          </span>
        )}
      </Centered>
    );
  }
  if (result.kind === "text" && result.text != null) {
    return (
      <CodeBlock
        code={result.text}
        lang={langFor(path)}
        className="h-full rounded-lg border border-border/50 [&_pre]:min-h-full"
      />
    );
  }
  if (result.kind === "image" && result.dataUrl) {
    return (
      <div className="flex h-full items-center justify-center overflow-auto rounded-lg border border-border/50 bg-[repeating-conic-gradient(theme(colors.muted.DEFAULT)_0_25%,transparent_0_50%)] bg-[length:16px_16px] p-3">
        <img
          src={result.dataUrl}
          alt={path}
          className="max-h-full max-w-full object-contain"
        />
      </div>
    );
  }
  const fileSize = formatBytes(result.size);
  return (
    <Centered>
      <FileQuestion className="size-6" />
      {result.truncated
        ? t`Too large to preview (${fileSize}).`
        : t`No preview for this file type (${fileSize}).`}
    </Centered>
  );
}

/** Filename plus the copy/download actions for the selected member. */
function PreviewToolbar({
  path,
  result,
  onDownload,
}: {
  path: string;
  result: ArchiveFileResult | null;
  onDownload: () => Promise<boolean>;
}) {
  const { t } = useLingui();
  const base = path.split("/").pop() ?? path;
  const text = result?.kind === "text" ? result.text : undefined;
  const [copied, setCopied] = useState(false);
  const [dl, setDl] = useState<"idle" | "saving" | "saved" | "error">("idle");

  const copy = async () => {
    if (text == null) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // clipboard may be unavailable; the preview text is still selectable.
    }
  };

  const download = async () => {
    setDl("saving");
    try {
      const saved = await onDownload();
      setDl(saved ? "saved" : "idle");
      if (saved) setTimeout(() => setDl("idle"), 1500);
    } catch (e) {
      console.error("archive member download failed", e);
      setDl("error");
      setTimeout(() => setDl("idle"), 2500);
    }
  };

  const dlLabel =
    dl === "saving"
      ? t`Saving`
      : dl === "saved"
        ? t`Saved`
        : dl === "error"
          ? t`Failed`
          : t`Download`;

  return (
    <div className="flex shrink-0 items-center gap-2">
      <span
        className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground"
        title={path}
      >
        {base}
      </span>
      {text != null && (
        <Button size="sm" variant="outline" className="gap-1.5" onClick={copy}>
          {copied ? (
            <Check className="size-3.5" />
          ) : (
            <Copy className="size-3.5" />
          )}
          {copied ? t`Copied` : t`Copy`}
        </Button>
      )}
      <Button
        size="sm"
        variant="outline"
        className="gap-1.5"
        onClick={download}
        disabled={dl === "saving"}
      >
        <Download className="size-3.5" /> {dlLabel}
      </Button>
    </div>
  );
}

/**
 * Preview the selected archive member with a toolbar to copy (text) or download
 * (any file) it. Shows a prompt when nothing is selected.
 */
export function FilePreview({
  path,
  result,
  loading,
  onDownload,
  archive,
  archiveLabel,
  enginePath,
  dataDir,
  size,
}: {
  path: string | null;
  result: ArchiveFileResult | null;
  loading: boolean;
  onDownload: () => Promise<boolean>;
  /** The archive the member is in, which a model is read back out of. */
  archive: string;
  /** The game or map behind that file name, when the archive is one. Only for
   *  naming: a model opened into the builder is filed under it. */
  archiveLabel?: string;
  enginePath?: string;
  dataDir?: string;
  /** The member's size from the archive listing. A model preview is skipped
   *  above a cap, and the listing already knows how big every member is. */
  size?: number;
}) {
  if (!path) {
    return (
      <Centered>
        <FileQuestion className="size-6" />
        <Trans>Select a file to preview it.</Trans>
      </Centered>
    );
  }
  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <PreviewToolbar path={path} result={result} onDownload={onDownload} />
      <div className="min-h-0 flex-1">
        <PreviewBody
          path={path}
          result={result}
          loading={loading}
          archive={archive}
          archiveLabel={archiveLabel}
          enginePath={enginePath}
          dataDir={dataDir}
          size={size}
        />
      </div>
    </div>
  );
}
