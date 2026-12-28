/**
 * The page's side of a worker that answers jobs by id. The worker posts back
 * `{ id, result }` or `{ id, error }`.
 */

interface Waiting {
  resolve: (result: never) => void;
  reject: (err: Error) => void;
}

/**
 * One worker, made by `start` when it is first needed, and the jobs it was
 * given. A worker that fails rejects all of them and is replaced on the next
 * job.
 */
export function workerJobs(
  start: () => Worker,
): <T>(job: unknown) => Promise<T> {
  let worker: Worker | undefined;
  let lastId = 0;
  const waiting = new Map<number, Waiting>();

  function running(): Worker {
    if (worker) return worker;
    const made = start();
    made.onmessage = (
      event: MessageEvent<{ id: number; result?: unknown; error?: string }>,
    ) => {
      const { id, result, error } = event.data;
      const job = waiting.get(id);
      if (!job) return;
      waiting.delete(id);
      if (error !== undefined) job.reject(new Error(error));
      else job.resolve(result as never);
    };
    // The worker itself failed, so nothing it was asked for will come back.
    made.onerror = (event) => {
      const err = new Error(event.message || "the map worker stopped");
      for (const job of waiting.values()) job.reject(err);
      waiting.clear();
      made.terminate();
      worker = undefined;
    };
    worker = made;
    return made;
  }

  return <T>(job: unknown) =>
    new Promise<T>((resolve, reject) => {
      const id = ++lastId;
      waiting.set(id, { resolve, reject });
      try {
        running().postMessage({ id, job });
      } catch (err) {
        // No worker could be made, or the job could not be sent to it.
        waiting.delete(id);
        reject(err);
      }
    });
}
