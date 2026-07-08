import test from "node:test";
import assert from "node:assert/strict";
import { loadData } from "../src/data-store.js";
import { recommendPlacement } from "../src/placement-recommender.js";

test("placement recommender returns ranked cabinet and layer positions from server input parameters", () => {
  const data = loadData();
  const result = recommendPlacement(data, {
    id: "SRV-REC-01",
    u_size: 4,
    power_w: 1800,
    weight_kg: 32,
    network_ports: 2,
    count: 1,
  });

  assert.equal(result.input.u_size, 4);
  assert.equal(result.ignored_constraints.includes("POWER_BRANCH_CAPACITY"), true);
  assert.equal(result.ignored_constraints.includes("ACCESS_SWITCH_PORT_FULLNESS"), true);
  assert.ok(result.items.length > 0);

  const first = result.items[0];
  assert.match(first.cabinet_id, /^CAB-/);
  assert.match(first.layer_id, /^CAB-\d{2}-L0[2-4]$/);
  assert.equal(first.allowed, true);
  assert.equal(first.blockers.length, 0);
  assert.equal(typeof first.score, "number");
  assert.ok(first.remaining_u_after >= 0);
  assert.ok(first.power_margin_w >= 0);
  assert.ok(first.weight_margin_kg >= 0);
  assert.ok(first.reasons.some((reason) => reason.includes("输入参数")));
  assert.equal(first.warnings.some((warning) => warning.code === "NETWORK_PORT_FULL"), false);
});

test("placement recommender can recommend left-branch cabinets despite conservative branch conflict", () => {
  const data = loadData();
  const result = recommendPlacement(data, {
    id: "SRV-REC-LEFT",
    u_size: 2,
    power_w: 500,
    weight_kg: 10,
    network_ports: 1,
    count: 1,
    preferred_cabinet_ids: ["CAB-03"],
  });

  assert.equal(result.items[0].cabinet_id, "CAB-03");
  assert.equal(result.items[0].blockers.some((item) => item.code === "POWER_BRANCH_EXCEEDED"), false);
});

test("placement recommender rejects candidates that do not fit physical input parameters", () => {
  const data = loadData();
  const result = recommendPlacement(data, {
    id: "SRV-REC-HUGE",
    u_size: 20,
    power_w: 500,
    weight_kg: 10,
    network_ports: 1,
    count: 1,
  });

  assert.equal(result.items.length, 0);
  assert.ok(result.rejected_count > 0);
});
