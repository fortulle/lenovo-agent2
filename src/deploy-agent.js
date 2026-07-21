import { createDemoState } from "./demo-state.js";
import { evaluateActions } from "./domain/constraint-engine.js";

function canonicalLayerId(layerId) {
  if (typeof layerId !== "string") return layerId;
  const match = layerId.match(/(L0[1-4])$/);
  return match ? match[1] : layerId;
}

function canonicalDevice(server) {
  return {
    ...structuredClone(server),
    rack_id: server.rack_id ?? server.cabinet_id,
    layer_id: canonicalLayerId(server.layer_id),
    rated_power_w: Number(server.rated_power_w ?? server.power_w ?? 0),
    real_power_w: server.real_power_w ?? null,
    weight_kg: Number(server.weight_kg ?? 0),
    network_ports: Number(server.network_ports ?? 0),
    u_size: Number(server.u_size ?? 0),
    data_source: server.data_source ?? "demo",
  };
}

function canonicalState(data) {
  if (Array.isArray(data?.racks)) {
    return structuredClone(data);
  }

  const state = createDemoState();
  state.devices = Array.isArray(data?.servers) ? data.servers.map(canonicalDevice) : [];
  return state;
}

export function runPrecheck(data, request = {}) {
  const state = canonicalState(data);
  const actions = (Array.isArray(request.servers) ? request.servers : []).map((server) => {
    const device = canonicalDevice(server);
    return {
      type: "place_device",
      rack_id: device.rack_id,
      layer_id: device.layer_id,
      device,
    };
  });

  return evaluateActions(state, actions);
}
