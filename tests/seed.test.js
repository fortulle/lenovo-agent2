import test from "node:test";
import assert from "node:assert/strict";
import { createDemoState } from "../src/demo-state.js";

test("seed topology contains verified room, power, and network facts", () => {
  const state = createDemoState();

  assert.equal(state.room.id, "L5-A2-08");
  assert.deepEqual(state.power_sources.map((source) => source.id), ["JG1", "JG2", "KT1"]);
  assert.equal(state.topology.network.core.id, "CORE-01");
  assert.equal(state.topology.network.access_switches.length, 10);
  assert.equal(state.topology.redundancy.status, "unverified");
});

test("seed racks map all strong and weak topology identifiers", () => {
  const state = createDemoState();
  const ids = state.racks.map((rack) => rack.id);

  assert.equal(state.racks.length, 22);
  assert.ok(ids.includes("CAB-01"));
  assert.ok(ids.includes("CAB-20"));
  assert.ok(ids.includes("CAB-21"));
  assert.ok(ids.includes("CAB-22"));
  assert.equal(state.racks.find((rack) => rack.id === "CAB-01").source_id, "JG1");
  assert.equal(state.racks.find((rack) => rack.id === "CAB-20").network_switch_id, "ASW-10");
});

test("each access switch serves exactly two server racks with 24-port limits", () => {
  const state = createDemoState();
  const serverRacks = state.racks.filter((rack) => rack.role === "server");

  for (const accessSwitch of state.topology.network.access_switches) {
    const connected = serverRacks.filter((rack) => rack.network_switch_id === accessSwitch.id);
    assert.equal(connected.length, 2);
    assert.equal(connected.reduce((sum, rack) => sum + rack.network_port_limit, 0), 48);
  }
});
