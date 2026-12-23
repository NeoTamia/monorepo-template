// Fails when a catalog package is installed more than once. With the isolated linker, two copies of
// the same package (for example Elysia or Drizzle resolved against different peers) make their types
// incompatible and surface as unreadable type errors far from the cause.
import { readdirSync } from "node:fs";

interface Workspaces {
  catalog?: Record<string, string>;
  catalogs?: Record<string, Record<string, string>>;
}

const { workspaces } = (await Bun.file("package.json").json()) as { workspaces: Workspaces };
// Packages pinned on purpose in a named catalog (such as the TypeScript 6 compiler API for Vue) are
// expected to have a second copy.
const allowed = new Set(Object.values(workspaces.catalogs ?? {}).flatMap(Object.keys));
const names = Object.keys(workspaces.catalog ?? {}).filter(name => !allowed.has(name));
const installed = readdirSync("node_modules/.bun");

const duplicates = names
  .map(name => {
    const prefix = `${name.replace("/", "+")}@`;
    return { name, copies: installed.filter(entry => entry.startsWith(prefix)) };
  })
  .filter(({ copies }) => copies.length > 1);

for (const { name, copies } of duplicates) {
  console.error(`${name} is installed ${copies.length} times: ${copies.join(", ")}`);
}
if (duplicates.length > 0) {
  console.error("Stale copies after a version change? Reinstall with: rm -rf node_modules && bun install");
  process.exit(1);
}
console.info(`${names.length} catalog packages, one copy each`);
