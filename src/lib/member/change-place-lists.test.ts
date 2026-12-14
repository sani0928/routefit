import { describe, expect, it, vi } from "vitest";
import { changePlaceLists } from "./change-place-lists";

describe("moving saved places", () => {
  it("keeps all sources on a partial failure and only counts successful writes", async () => {
    const remove = vi.fn(async () => "removed" as const);
    const result = await changePlaceLists(["new", "existing", "missing"], ["a", "b"],
      async id => id === "new" ? "created" : id === "existing" ? "duplicate" : { error: "failed" }, remove);
    expect(remove).not.toHaveBeenCalled();
    expect(result).toEqual({
      added: ["new", "existing"], removed: [], createdCount: 1,
      keptOriginals: true, failedCount: 1, error: "failed",
    });
  });

  it("permits deletion after every target confirms membership or for deletion alone", async () => {
    for (const ids of [[], ["new"], ["existing"], ["new", "existing"]]) {
      const remove = vi.fn(async () => "removed" as const);
      const result = await changePlaceLists(ids, ["a"], async id => id === "new" ? "created" : "duplicate", remove);
      expect(remove).toHaveBeenCalledTimes(1);
      expect(result).toMatchObject({ added: ids, removed: ["a"], failedCount: 0, keptOriginals: false });
    }
  });

  it("keeps the failed source when only some deletions succeed", async () => {
    const changes = await changePlaceLists(["new"], ["a", "b"], async () => "created",
      async id => id === "a" ? "removed" : { error: "failed" });
    expect(changes).toMatchObject({ added: ["new"], removed: ["a"], error: "failed" });
  });
});
