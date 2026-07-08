import test from "node:test";
import assert from "node:assert/strict";
import { loadData } from "../src/data-store.js";
import { runPrecheck } from "../src/deploy-agent.js";

test("precheck passes a small valid server placement", () => {
  const data = loadData();
  const result = runPrecheck(data, {
    servers: [
      {
        id: "SRV-TINY-01",
        name: "tiny service node",
        cabinet_id: "CAB-11",
        layer_id: "CAB-11-L02",
        u_size: 2,
        power_w: 600,
        weight_kg: 18,
        network_ports: 1,
      },
    ],
  });

  assert.deepEqual(result.blockers, []);
  assert.equal(result.allowed, true);
});

test("precheck blocks cabinet power overflow without using branch conservative capacity as a blocker", () => {
  const data = loadData();
  const result = runPrecheck(data, {
    servers: [
      {
        id: "SRV-GPU-OVER-01",
        name: "oversized gpu node",
        cabinet_id: "CAB-09",
        layer_id: "CAB-09-L02",
        u_size: 4,
        power_w: 25000,
        weight_kg: 80,
        network_ports: 2,
      },
    ],
  });

  const codes = result.blockers.map((item) => item.code);
  assert.ok(codes.includes("CABINET_POWER_EXCEEDED"));
  assert.equal(codes.includes("POWER_BRANCH_EXCEEDED"), false);
  assert.equal(result.allowed, false);
});

test("precheck warns when a PDU load reaches 8KW", () => {
  const data = loadData();
  const result = runPrecheck(data, {
    servers: [
      {
        id: "SRV-PDU-WARN-01",
        name: "dense compute node",
        cabinet_id: "CAB-12",
        layer_id: "CAB-12-L02",
        u_size: 4,
        power_w: 8200,
        weight_kg: 50,
        network_ports: 2,
      },
    ],
  });

  assert.ok(result.warnings.some((item) => item.code === "PDU_LOAD_HIGH"));
  assert.equal(result.allowed, true);
});

test("precheck blocks invalid rack layer rules", () => {
  const data = loadData();
  const result = runPrecheck(data, {
    servers: [
      {
        id: "SRV-LAYER-01",
        name: "bad layer server",
        cabinet_id: "CAB-13",
        layer_id: "CAB-13-L01",
        u_size: 4,
        power_w: 500,
        weight_kg: 20,
        network_ports: 1,
      },
    ],
  });

  assert.ok(result.blockers.some((item) => item.code === "BOTTOM_LAYER_SERVER_INVALID"));
  assert.equal(result.allowed, false);
});

test("precheck ignores access switch downlink fullness as a blocker", () => {
  const data = loadData();
  const result = runPrecheck(data, {
    servers: [
      {
        id: "SRV-NET-OVER-01",
        name: "network heavy node",
        cabinet_id: "CAB-01",
        layer_id: "CAB-01-L02",
        u_size: 2,
        power_w: 500,
        weight_kg: 10,
        network_ports: 2,
      },
    ],
  });

  assert.equal(result.blockers.some((item) => item.code === "NETWORK_PORT_EXCEEDED"), false);
  assert.equal(result.allowed, true);
});
