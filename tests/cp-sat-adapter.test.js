import test from "node:test";
import assert from "node:assert/strict";
import { createDemoState } from "../src/demo-state.js";
import { evaluateActions } from "../src/domain/constraint-engine.js";
import { createCpSatAdapter } from "../src/planning/cp-sat-adapter.js";

function request(overrides = {}) {
  return {
    id: "ADAPTER-SRV",
    count: 1,
    u_size: 2,
    rated_power_w: 500,
    weight_kg: 20,
    network_ports: 2,
    preferred_rack_ids: [],
    ...overrides,
  };
}

function adapterReturning(payload, overrides = {}) {
  return createCpSatAdapter({
    config: { enabled: true, pythonPath: "python", timeoutMs: 2_500 },
    validator: evaluateActions,
    scriptPath: "solver/cp_sat_solver.py",
    runProcess: () => ({
      status: 0,
      stdout: JSON.stringify(payload),
      stderr: "",
      ...overrides,
    }),
  });
}

test("adapter converts a valid Python placement and revalidates it", () => {
  const state = createDemoState();
  state.devices = [];
  const adapter = adapterReturning({
    schema_version: 1,
    engine: "cp_sat",
    status: "optimal",
    duration_ms: 12,
    candidates: [{
      objective_value: 1,
      placements: [{ device_index: 0, rack_id: "CAB-01", layer_id: "L01", start_u: 1 }],
    }],
  });

  const result = adapter.solve(state, request(), { strategyId: "balanced_optimal" });

  assert.equal(result.outcome, "success");
  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0].validation.allowed, true);
  assert.equal(result.candidates[0].actions[0].device.id, "ADAPTER-SRV");
  assert.equal(result.solver.engine, "cp_sat");
});

test("adapter rejects unknown placements and maps process failures to safe codes", () => {
  const state = createDemoState();
  const invalid = adapterReturning({
    schema_version: 1,
    engine: "cp_sat",
    status: "optimal",
    duration_ms: 1,
    candidates: [{
      objective_value: 1,
      placements: [{ device_index: 0, rack_id: "CAB-404", layer_id: "L01", start_u: 1 }],
    }],
  }).solve(state, request(), { strategyId: "balanced_optimal" });
  assert.equal(invalid.outcome, "unavailable");
  assert.equal(invalid.solver.fallback_reason, "CP_SAT_CONTRACT_INVALID");

  const timedOut = createCpSatAdapter({
    config: { enabled: true, pythonPath: "python", timeoutMs: 2_500 },
    validator: evaluateActions,
    runProcess: () => ({ status: null, stdout: "", stderr: "", error: { code: "ETIMEDOUT" } }),
  }).solve(state, request(), { strategyId: "balanced_optimal" });
  assert.equal(timedOut.outcome, "unavailable");
  assert.equal(timedOut.solver.fallback_reason, "CP_SAT_TIMEOUT");
});

test("adapter enforces the four-candidate contract", () => {
  const state = createDemoState();
  state.devices = [];
  const candidates = [1, 3, 5, 7, 9].map((startU) => ({
    objective_value: startU,
    placements: [{ device_index: 0, rack_id: "CAB-01", layer_id: "L01", start_u: startU }],
  }));
  const result = adapterReturning({
    schema_version: 1,
    engine: "cp_sat",
    status: "optimal",
    duration_ms: 10,
    candidates,
  }).solve(state, request(), { strategyId: "balanced_optimal" });

  assert.equal(result.outcome, "unavailable");
  assert.equal(result.solver.fallback_reason, "CP_SAT_CONTRACT_INVALID");
});
