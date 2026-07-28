import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";

const defaultPython = process.platform === "win32"
  ? ".venv\\Scripts\\python.exe"
  : ".venv/bin/python";
const explicitPythonPath = process.env.CP_SAT_PYTHON;
const pythonPath = explicitPythonPath || defaultPython;
const mustExistOnDisk = !explicitPythonPath || pythonPath.includes("/") || pythonPath.includes("\\");

if (mustExistOnDisk && !existsSync(pythonPath)) {
  process.stderr.write(`CP-SAT Python interpreter not found: ${pythonPath}\n`);
  process.exit(1);
}

function exitForChildResult(result, label) {
  if (result.error) {
    process.stderr.write(`${label} could not start: ${result.error.message}\n`);
    process.exit(1);
  }
  if (result.signal) {
    process.stderr.write(`${label} was terminated by ${result.signal}\n`);
    process.exit(1);
  }
  if (result.status !== 0) process.exit(result.status ?? 1);
}

const python = spawnSync(pythonPath, ["-m", "unittest", "solver.test_cp_sat_solver", "-v"], {
  cwd: process.cwd(),
  env: process.env,
  stdio: "inherit",
  windowsHide: true,
  shell: false,
});
exitForChildResult(python, "CP-SAT Python tests");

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
exitForChildResult(integration, "CP-SAT integration test");
