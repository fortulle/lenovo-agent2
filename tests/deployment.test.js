import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("solver dependency is pinned and container owns Python runtime", () => {
  const requirements = readFileSync("requirements-solver.txt", "utf8");
  const dockerfile = readFileSync("Dockerfile", "utf8");

  assert.match(requirements, /^ortools==9\.15\.6755\s*$/m);
  assert.match(dockerfile, /python3\s+-m\s+venv\s+\/opt\/venv/);
  assert.match(dockerfile, /\/opt\/venv\/bin\/pip\s+install/);
  assert.match(dockerfile, /CP_SAT_ENABLED=true/);
  assert.match(dockerfile, /CP_SAT_PYTHON=\/opt\/venv\/bin\/python/);
  assert.match(dockerfile, /HOST=0\.0\.0\.0/);
  assert.match(dockerfile, /EXPOSE 3000/);
});
