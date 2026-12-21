import { useCallback, useEffect, useState } from "react";
import { contentWidgetInstall, contentWidgetStatus } from "../content/bindings";
import { describeError } from "../i18n/uiError";

/**
 * Whether coilbox's save widget is in a content folder, and the install that
 * puts it there (issue #6382). The widget makes the engine's own save key,
 * Ctrl+Shift+F8, work. It goes in only when the player presses a button.
 *
 * `installed` is null until the folder has been read, and while there is no
 * folder to read. A widget whose files are out of date counts as installed,
 * because the key works with it.
 */
export function useSaveWidget(rootPath: string | undefined) {
  const [installed, setInstalled] = useState<boolean | null>(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setInstalled(null);
    if (!rootPath) return;
    let current = true;
    contentWidgetStatus({ rootPath, widget: "save" }).then(
      (status) => {
        if (current) setInstalled(status.installed);
      },
      (e) => {
        if (current) setError(describeError(e));
      },
    );
    return () => {
      current = false;
    };
  }, [rootPath]);

  const add = useCallback(async () => {
    if (!rootPath) return;
    setAdding(true);
    setError(null);
    try {
      await contentWidgetInstall({ rootPath, widget: "save" });
      const status = await contentWidgetStatus({ rootPath, widget: "save" });
      setInstalled(status.installed);
    } catch (e) {
      setError(describeError(e));
    } finally {
      setAdding(false);
    }
  }, [rootPath]);

  return { installed, adding, error, add };
}
