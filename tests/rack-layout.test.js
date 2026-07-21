import test from "node:test";
import assert from "node:assert/strict";
import { createDemoState } from "../src/demo-state.js";
import { deriveLayers, packDevices } from "../src/domain/rack-layout.js";

test("derives four layers and reserves 2U once per layer", () => {
  const rack = createDemoState().racks[0];
  const layers = deriveLayers(rack);

  assert.deepEqual(
    layers.map((layer) => [layer.id, layer.start_u, layer.end_u, layer.capacity_u, layer.usable_u]),
    [
      ["L01", 1, 12, 12, 10],
      ["L02", 13, 22, 10, 8],
      ["L03", 23, 32, 10, 8],
      ["L04", 33, 42, 10, 8],
    ],
  );
});

test("rejects divider layouts that move the fixed U12 divider", () => {
  const rack = { ...createDemoState().racks[0], dividers_u: [11, 22, 32] };

  assert.throws(
    () => deriveLayers(rack),
    (error) => error.code === "DIVIDER_LAYOUT_INVALID",
  );
});

test("packs larger devices below smaller devices", () => {
  const rack = createDemoState().racks[0];
  const packed = packDevices(rack, [
    { id: "SMALL", layer_id: "L02", u_size: 2 },
    { id: "LARGE", layer_id: "L02", u_size: 4 },
  ]);

  assert.deepEqual(
    packed.map((placement) => [placement.device_id, placement.start_u, placement.end_u]),
    [
      ["LARGE", 13, 16],
      ["SMALL", 17, 18],
    ],
  );
});

test("allows two 4U devices in an 8U usable layer and rejects a third", () => {
  const rack = createDemoState().racks[0];
  const twoDevices = [
    { id: "FOUR-A", layer_id: "L02", u_size: 4 },
    { id: "FOUR-B", layer_id: "L02", u_size: 4 },
  ];

  assert.equal(packDevices(rack, twoDevices).length, 2);
  assert.throws(
    () => packDevices(rack, [...twoDevices, { id: "FOUR-C", layer_id: "L02", u_size: 4 }]),
    (error) => error.code === "LAYER_U_EXCEEDED" && error.layer_id === "L02",
  );
});
