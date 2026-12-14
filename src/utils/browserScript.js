/**
 * Serializes ESLint/TypeScript-checked browser functions into a self-contained
 * IIFE string runnable in both Chromium page.evaluate() and node:vm sandboxes.
 * Preserves the marker comment verbatim for test/mock dispatch checks.
 *
 * @param {string} marker
 * @param {Function} entryFn
 * @param {Function[]} [deps]
 * @param {unknown[]} [args]
 */
function serializeBrowserScript(marker, entryFn, deps = [], args = []) {
  const depSources = deps.map((fn) => fn.toString()).join("\n");
  const serializedArgs = args.map((arg) => JSON.stringify(arg)).join(", ");
  const parts = [`(() => {`, `  /*${marker}*/`];
  if (depSources) parts.push(depSources);
  parts.push(`  return (${entryFn.toString()})(${serializedArgs});`);
  parts.push(`})()`);
  return parts.join("\n");
}

module.exports = {
  serializeBrowserScript,
};
