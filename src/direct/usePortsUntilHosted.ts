import { useCallback, useEffect, useState } from "react";
import { formClosed, formOpened, hostFromForm } from "./portLoan";

/**
 * Give a hosting form's ports back when it goes away without having hosted.
 *
 * `form` is the id to ask for ports with. `holdingPorts` is a wrapper to host
 * through, which gives the ports to `to` once that has worked. The form can be
 * closed while it is still running, because landing in the battle room closes
 * it, so the ports then wait for how it ends.
 */
export function usePortsUntilHosted(to: "room" | "battle"): {
  form: string;
  holdingPorts: <T>(host: () => Promise<T>) => Promise<T>;
} {
  const [form] = useState(() => crypto.randomUUID());
  useEffect(() => {
    formOpened(form);
    return () => formClosed(form);
  }, [form]);
  const holdingPorts = useCallback(
    <T>(host: () => Promise<T>) => hostFromForm(form, to, host),
    [form, to],
  );
  return { form, holdingPorts };
}
