// Adds items to a location's list as another computer's sync puts them there, for tests that start from a list.
import { writeAll } from "../driver.ts";
import { addItem, renderManifest } from "../manifest.ts";
import { MANIFEST_KEY } from "../paths.ts";
import { fetchManifest } from "../run.ts";

/** "done", or what of one of `items` another item on the list has ("id" or "path"). */
export async function addToList(backend, items) {
  const { manifest, rev } = await fetchManifest(backend);
  const next = addItem(manifest, items);
  if ("taken" in next) return next.taken;
  const written = await writeAll(backend, [{ key: MANIFEST_KEY, bytes: new TextEncoder().encode(renderManifest(next)), expected: rev }], "sync: items");
  return written.error ? written.error.code : "done";
}
