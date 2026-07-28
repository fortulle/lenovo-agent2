import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";

const defaultPython = process.platform === "win32"
  ? ".venv\\Scripts\\python.exe"
  : ".venv/bin/python";
const pythonPath = process.env.CP_SAT_PYTHON || defaultPython;

if (!existsSync(pythonPath)) {
  process.stderr.write(`CP-SAT Python interpreter not found: ${pythonPath}\n`);
  process.exit(1);
}

const python = spawnSync(pythonPath, ["-m", "unittest", "solver.test_cp_sat_solver", "-v"], {
  cwd: process.cwd(),
  env: process.env,
  stdio: "inherit",
  windowsHide: true,
  shell: false,
});
if (python.status !== 0) process.exit(python.status ?? 1);

const integration = spawnSync(process.execPath, ["--test", "tests/cp-sat-integration.test.js"], {
  cwd: process.cwd(),
  env: {
    ...process.env,
    CP_SAT_INTEGRATION: "1",
    CP_SAT_PYTHON: pythonPath,
  },
  stdio: "inherit",
  windowsHide: true,
  shell: false,
});
process.exit(integration.status ?? 1);
