import { useCallback, useEffect, useRef } from "react";
import { givePortsBack, keepPorts } from "./portLoan";

/**
 * Give a hosting form's ports back when it goes away without having hosted.
 *
 * Returns a wrapper to host through. The form can be closed while that is still
 * running, because landing in the battle room closes it, so the ports then wait
 * for how it ends.
 */
export function usePortsUntilHosted(): <T>(
  host: () => Promise<T>,
) => Promise<T> {
  const mounted = useRef(true);
  // Hosting now, or hosted already.
  const hosting = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (!hosting.current) void givePortsBack();
    };
  }, []);
  return useCallback(async (host) => {
    hosting.current = true;
    try {
      const answer = await host();
      void keepPorts();
      return answer;
    } catch (e) {
      hosting.current = false;
      if (!mounted.current) void givePortsBack();
      throw e;
    }
  }, []);
}
