import { expect, it } from "vitest";
import { createReadSlots } from "./read-slots";

it("runs at most the given number of reads and continues after a failure", async () => {
  const withSlot = createReadSlots(2);
  let open = 0;
  let most = 0;
  const read = (fails: boolean) =>
    withSlot(async () => {
      most = Math.max(most, ++open);
      await new Promise((resolve) => setTimeout(resolve, 1));
      open -= 1;
      if (fails) throw new Error("SERVICE_UNAVAILABLE");
    });
  const results = await Promise.allSettled([0, 1, 2, 3, 4].map((n) => read(n === 1)));
  expect(results.map((row) => row.status === "rejected")).toEqual([
    false,
    true,
    false,
    false,
    false,
  ]);
  expect(most).toBe(2);
});
