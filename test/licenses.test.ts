import { expect, test } from "bun:test";
import { join } from "node:path";
import { thirdPartyLicenses } from "../scripts/licenses";

test("THIRD_PARTY_LICENSES.txt covers the installed dependencies; if not, run bun run licenses", async () => {
  const committed = await Bun.file(join(import.meta.dir, "../THIRD_PARTY_LICENSES.txt")).text();
  expect(committed === thirdPartyLicenses()).toBe(true);
});
