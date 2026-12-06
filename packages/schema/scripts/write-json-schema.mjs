// Writes packages/schema/json/<name>.schema.json from the built package.
// Run with `pnpm --filter @vyera/schema json-schema` after `pnpm build`.
import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { jsonSchemas } from "../dist/index.js";

const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../json");
for (const [name, schema] of Object.entries(jsonSchemas())) {
  writeFileSync(path.join(out, `${name}.schema.json`), `${JSON.stringify(schema, null, 2)}\n`);
  console.log(`wrote json/${name}.schema.json`);
}
