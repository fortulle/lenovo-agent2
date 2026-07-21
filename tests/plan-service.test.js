import test from "node:test";
import assert from "node:assert/strict";
import { createDemoState } from "../src/demo-state.js";
import { createPlanningEngine } from "../src/planning/planning-engine.js";
import { createMemoryRepository } from "../src/repositories/state-repository.js";
import { createPlanService } from "../src/workflows/plan-service.js";
import { createSimulatedExecutionAdapter } from "../src/workflows/simulated-execution-adapter.js";

function sampleDevice(overrides = {}) {
  return {
    id: "SRV-PLAN-SERVICE",
    u_size: 4,
    rated_power_w: 1_200,
    real_power_w: null,
    weight_kg: 30,
    network_ports: 2,
    preferred_rack_ids: ["CAB-03"],
    ...overrides,
  };
}

function fixture() {
  const repository = createMemoryRepository(createDemoState());
  const service = createPlanService({
    repository,
    planner: createPlanningEngine(),
    executor: createSimulatedExecutionAdapter(),
  });
  return { repository, service };
}

test("a valid plan executes after one confirmation and writes linked audit", async () => {
  const { repository, service } = fixture();
  const plan = await service.create({ kind: "placement", device: sampleDevice() }, "planner");

  assert.equal(plan.status, "awaiting_confirmation");
  assert.equal(repository.read().devices.some((device) => device.id === sampleDevice().id), false);

  const result = await service.confirm(plan.id, "admin");
  const state = repository.read();
  assert.equal(result.plan.status, "succeeded");
  assert.equal(state.devices.some((device) => device.id === sampleDevice().id && device.status === "running"), true);
  assert.ok(state.audit.some((entry) => entry.entity_id === plan.id && entry.action === "plan_succeeded"));
  assert.ok(state.changes.some((change) => change.plan_id === plan.id && change.status === "succeeded"));
  await assert.rejects(() => service.confirm(plan.id, "admin"), (error) => error.code === "PLAN_ALREADY_CONFIRMED");
});

test("confirmation rejects a stale state version", async () => {
  const { repository, service } = fixture();
  const plan = await service.create({ kind: "placement", device: sampleDevice() }, "planner");
  repository.mutate(repository.read().version, (draft) => {
    draft.audit.push({ id: "EXTERNAL", action: "external_change" });
  });

  await assert.rejects(
    () => service.confirm(plan.id, "admin"),
    (error) => error.code === "PLAN_STALE" && error.plan_version < error.state_version,
  );
});

test("a request with no valid candidate never becomes confirmable", async () => {
  const { service } = fixture();
  const plan = await service.create({ kind: "placement", device: sampleDevice({ id: "TOO-LARGE", u_size: 20 }) }, "planner");

  assert.equal(plan.status, "validated");
  assert.ok(plan.validation.blockers.some((issue) => issue.code === "NO_VALID_PLAN"));
  await assert.rejects(() => service.confirm(plan.id, "admin"), (error) => error.code === "PLAN_NOT_CONFIRMABLE");
});

test("warning plans still use exactly one final confirmation", async () => {
  const { service } = fixture();
  const plan = await service.create({
    kind: "placement",
    device: sampleDevice({ id: "POWER-WARNING", u_size: 2, rated_power_w: 8_000, preferred_rack_ids: ["CAB-01"] }),
  }, "planner");

  assert.equal(plan.status, "awaiting_confirmation");
  assert.ok(plan.validation.warnings.some((issue) => issue.code === "RACK_POWER_HIGH"));
  const result = await service.confirm(plan.id, "admin");
  assert.equal(result.plan.status, "succeeded");
  assert.equal(result.plan.confirmation_count, 1);
});

test("simulated execution failure rolls back inventory and records failure", async () => {
  const { repository, service } = fixture();
  const plan = await service.create({
    kind: "placement",
    fail_at: "written",
    device: sampleDevice({ id: "FAIL-ROLLBACK" }),
  }, "planner");
  const deviceCount = repository.read().devices.length;

  const result = await service.confirm(plan.id, "admin");
  const state = repository.read();
  assert.equal(result.plan.status, "failed");
  assert.equal(result.execution.rolled_back, true);
  assert.equal(state.devices.length, deviceCount);
  assert.ok(state.audit.some((entry) => entry.entity_id === plan.id && entry.action === "plan_failed"));
});
