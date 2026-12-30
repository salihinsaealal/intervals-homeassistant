import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { describe, test } from "node:test";

import { RIDER } from "../../custom_components/intervals_training/frontend/intervals-road.js";

const FRONTEND = new URL("../../custom_components/intervals_training/frontend/", import.meta.url);
const FILES = readdirSync(FRONTEND).filter((name) => name.endsWith(".js"));
const IMPORT = /^import\s[^;]*?from "([^"]+)";$/gm;

describe("the card files", () => {
  test("load each other with plain imports, from the folder they are in", () => {
    // The hash is in the folder's address, so a new file never meets an old one.
    assert.ok(FILES.length > 1);
    let count = 0;
    for (const name of FILES) {
      const code = readFileSync(new URL(name, FRONTEND), "utf8");
      for (const [, path] of code.matchAll(IMPORT)) {
        assert.match(path, /^\.\/[\w-]+\.js$/, name);
        assert.ok(existsSync(new URL(path, FRONTEND)), `${name}: ${path}`);
        count += 1;
      }
    }
    assert.ok(count > 1);
  });

  test("do not wait while they load, which old browsers cannot do", () => {
    for (const name of FILES) {
      const code = readFileSync(new URL(name, FRONTEND), "utf8")
        .replaceAll(IMPORT, "")
        .replaceAll(/^export /gm, "")
        .replaceAll("import.meta.url", '""'); // only modules know it
      assert.doesNotMatch(code, /\bimport\s*\(/, name);
      // Outside an async function, `await` is a syntax error in a plain function.
      assert.doesNotThrow(() => new Function(code), name);
    }
  });

  test("have every picture the mountain can ask for, and no other", () => {
    const pictures = readdirSync(FRONTEND).filter((name) => name.endsWith(".webp")).sort();
    const sheets = Array.from({ length: Math.ceil((Math.max(...RIDER.use) + 1) / RIDER.sheet) }, (_, n) => n);
    const wanted = [
      ...["day", "dusk", "night", "grey"].map((light) => `mountain-${light}.webp`),
      ...["fresh", "tired"].flatMap((kind) => sheets.map((n) => `rider-${kind}-${n}.webp`)),
      "rider-rest.webp",
    ];
    assert.deepEqual(pictures, wanted.sort());
  });
});
