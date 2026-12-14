type Addition = "created" | "duplicate";
type Failure = { error: string };

// A move is a copy followed by a delete. Preserve every source membership
// unless all destinations acknowledged the copy, including existing entries.
export async function changePlaceLists(
  addIds: string[],
  removeIds: string[],
  add: (id: string) => Promise<Addition | Failure>,
  remove: (id: string) => Promise<"removed" | Failure>,
) {
  const additions = await Promise.all(addIds.map(add));
  const failed = additions.filter(result => typeof result !== "string");
  const removals = failed.length ? [] : await Promise.all(removeIds.map(remove));
  return {
    added: addIds.filter((_, index) => typeof additions[index] === "string"),
    removed: removeIds.filter((_, index) => removals[index] === "removed"),
    createdCount: additions.filter(result => result === "created").length,
    failedCount: failed.length,
    keptOriginals: failed.length > 0 && removeIds.length > 0,
    error: failed[0]?.error ?? removals.find(result => typeof result !== "string")?.error,
  };
}
