/**
 * New ids for an edit that is worked out more than once: when it is asked for,
 * to know what to select, and again from the document the reducer has by then
 * (#7302). Each call gives a function that hands out the same ids in the same
 * order.
 */
export function repeatableIds(): () => () => string {
  const ids: string[] = [];
  return () => {
    let next = 0;
    return () => {
      const at = next++;
      ids[at] ??= crypto.randomUUID();
      return ids[at];
    };
  };
}
