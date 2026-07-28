import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

test("solver launcher accepts a PATH-resolved explicit interpreter override", () => {
  const result = spawnSync(process.execPath, ["scripts/run-solver-tests.js"], {
    cwd: process.cwd(),
    env: { ...process.env, CP_SAT_PYTHON: "node" },
    encoding: "utf8",
    windowsHide: true,
    shell: false,
  });

  assert.notEqual(result.status, 0);
  assert.doesNotMatch(result.stderr, /CP-SAT Python interpreter not found/);
});

test("solver launcher reports signal-terminated child processes explicitly", () => {
  const launcher = readFileSync("scripts/run-solver-tests.js", "utf8");

  assert.match(launcher, /result\.signal/);
  assert.match(launcher, /was terminated by/);
});
