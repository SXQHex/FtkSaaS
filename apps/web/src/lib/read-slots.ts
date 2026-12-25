/** Satır başına yapılan ek okumaların aynı anda en çok `limit` tanesini yürütür. */
export function createReadSlots(limit: number) {
  let active = 0;
  const waiting: (() => void)[] = [];
  return async function withReadSlot<T>(read: () => Promise<T>) {
    if (active < limit) active += 1;
    else await new Promise<void>((resolve) => waiting.push(resolve));
    try {
      return await read();
    } finally {
      // Transfer the slot before a new query can start ahead of the waiting reads.
      const next = waiting.shift();
      if (next) next();
      else active -= 1;
    }
  };
}
