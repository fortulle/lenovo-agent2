import test from "node:test";
import assert from "node:assert/strict";
import { createDemoState } from "../src/demo-state.js";
import { capacitySnapshot } from "../src/domain/capacity.js";
import { evaluateActions } from "../src/domain/constraint-engine.js";

function device(overrides = {}) {
  return {
    id: "SRV-CONSTRAINT",
    u_size: 2,
    rated_power_w: 1_000,
    real_power_w: null,
    weight_kg: 20,
    network_ports: 2,
    status: "pending",
    data_source: "demo",
    ...overrides,
  };
}

function placement(deviceOverrides = {}, actionOverrides = {}) {
  return {
    type: "place_device",
    rack_id: "CAB-01",
    layer_id: "L02",
    device: device(deviceOverrides),
    ...actionOverrides,
  };
}

test("capacity uses the design ceiling and treats missing telemetry as unknown", () => {
  const snapshot = capacitySnapshot(createDemoState(), "CAB-01");

  assert.equal(snapshot.source, "rule");
  assert.equal(snapshot.design_power_w, 10_000);
  assert.equal(snapshot.rated_power_used_w, 0);
  assert.equal(snapshot.real_power_w, null);
  assert.equal(snapshot.real_power_source, "unknown");
  assert.equal(snapshot.usable_u, 34);
});

test("10U devices are blocked outside L01", () => {
  const result = evaluateActions(createDemoState(), [placement(
    { id: "TEN-U", u_size: 10 },
    { layer_id: "L02" },
  )]);

  assert.equal(result.allowed, false);
  assert.ok(result.blockers.some((issue) => issue.code === "TEN_U_REQUIRES_L01"));
});

test("10U devices fit L01 with its single 2U reserve", () => {
  const result = evaluateActions(createDemoState(), [placement(
    { id: "TEN-U-VALID", u_size: 10 },
    { layer_id: "L01" },
  )]);

  assert.equal(result.allowed, true);
  assert.equal(result.after["CAB-01"].used_u, 10);
});

test("devices larger than the supported 10U server size are blocked", () => {
  const result = evaluateActions(createDemoState(), [placement({ id: "TOO-LARGE", u_size: 20 })]);

  assert.equal(result.allowed, false);
  assert.ok(result.blockers.some((issue) => issue.code === "DEVICE_U_UNSUPPORTED"));
});

test("power uses the 10kW rack design ceiling", () => {
  const result = evaluateActions(createDemoState(), [placement(
    { id: "POWER-OVER", u_size: 10, rated_power_w: 10_001 },
    { layer_id: "L01" },
  )]);

  assert.equal(result.allowed, false);
  assert.ok(result.blockers.some((issue) => issue.code === "RACK_POWER_EXCEEDED"));
});

test("warns at 80 percent design power without blocking", () => {
  const result = evaluateActions(createDemoState(), [placement({ id: "POWER-HIGH", rated_power_w: 8_000 })]);

  assert.equal(result.allowed, true);
  assert.ok(result.warnings.some((issue) => issue.code === "RACK_POWER_HIGH"));
});

test("blocks layer, weight, port, and network-rack violations", () => {
  const state = createDemoState();
  const result = evaluateActions(state, [
    placement({ id: "U-A", u_size: 4 }),
    placement({ id: "U-B", u_size: 4 }),
    placement({ id: "U-C", u_size: 4 }),
    placement({ id: "WEIGHT", weight_kg: 421 }, { rack_id: "CAB-02" }),
    placement({ id: "PORTS", network_ports: 25 }, { rack_id: "CAB-03" }),
    placement({ id: "NETWORK-RACK" }, { rack_id: "CAB-21" }),
  ]);

  const codes = new Set(result.blockers.map((issue) => issue.code));
  assert.equal(codes.has("LAYER_U_EXCEEDED"), true);
  assert.equal(codes.has("RACK_WEIGHT_EXCEEDED"), true);
  assert.equal(codes.has("RACK_PORTS_EXCEEDED"), true);
  assert.equal(codes.has("SERVER_RACK_REQUIRED"), true);
  assert.equal(state.devices.some((item) => item.id === "U-A"), false);
});
