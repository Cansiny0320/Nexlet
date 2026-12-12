// Keep a failed unmounted editor's save callback until its pending data is saved.
const pendingEditors = new Set<() => Promise<void>>();
export function registerUpdateSave(save: () => Promise<void>) {
  let unmounted = false;
  let finalSave: Promise<void> | undefined;
  const run = () => {
    if (!unmounted) return save();
    if (finalSave) return finalSave;
    finalSave = save().then(
      () => {
        pendingEditors.delete(run);
      },
      (error) => {
        finalSave = undefined;
        throw error;
      },
    );
    return finalSave;
  };
  pendingEditors.add(run);
  return () => {
    unmounted = true;
    void run().catch(() => {});
  };
}
export async function saveBeforeUpdate() {
  await Promise.all([...pendingEditors].map((save) => save()));
}
