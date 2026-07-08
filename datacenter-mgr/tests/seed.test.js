import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const readJson = (name) => JSON.parse(readFileSync(join(root, "data", name), "utf8"));

test("seed topology contains room, power branches, network core, and access switches", () => {
  const topology = readJson("topology.json");

  assert.equal(topology.room.id, "ROOM-01");
  assert.equal(topology.room.server_power_limit_w, 200000);
  assert.deepEqual(
    topology.power_branches.map((branch) => branch.id),
    ["PBR-LEFT", "PBR-RIGHT"],
  );
  assert.equal(topology.network.core.id, "CORE-01");
  assert.equal(topology.network.access_switches.length, 10);
  assert.equal(topology.network.access_switches[0].uplink, "10Gx2");
  assert.equal(topology.network.access_switches[0].downlink, "1Gx48");
});

test("seed cabinets map all strong and weak topology identifiers", () => {
  const cabinets = readJson("cabinets.json");
  const ids = cabinets.map((cabinet) => cabinet.id);

  assert.equal(cabinets.length, 22);
  assert.ok(ids.includes("CAB-01"));
  assert.ok(ids.includes("CAB-20"));
  assert.ok(ids.includes("NET-01"));
  assert.ok(ids.includes("NET-02"));
  assert.equal(cabinets.find((cabinet) => cabinet.id === "CAB-01").power_branch_id, "PBR-LEFT");
  assert.equal(cabinets.find((cabinet) => cabinet.id === "CAB-20").network_access_switch_id, "ASW-10");
});

test("each access switch serves exactly two 1Gx24 server cabinets", () => {
  const topology = readJson("topology.json");
  const cabinets = readJson("cabinets.json").filter((cabinet) => cabinet.role !== "network");

  for (const accessSwitch of topology.network.access_switches) {
    const connected = cabinets.filter((cabinet) => cabinet.network_access_switch_id === accessSwitch.id);
    assert.equal(connected.length, 2);
    assert.equal(connected.reduce((sum, cabinet) => sum + cabinet.network_ports_required, 0), 48);
  }
});
