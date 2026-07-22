import { applyActions, evaluateActions } from "../domain/constraint-engine.js";
import { deriveLayers, freeIntervals } from "../domain/rack-layout.js";

function normalizeRequest(request = {}) {
  return {
    ...structuredClone(request),
    id: request.id || "SRV-RECOMMEND",
    count: Math.max(1, Number(request.count || 1)),
    u_size: Number(request.u_size || 0),
    rated_power_w: Number(request.rated_power_w ?? request.power_w ?? 0),
    real_power_w: request.real_power_w ?? null,
    weight_kg: Number(request.weight_kg || 0),
    network_ports: Number(request.network_ports || 0),
    preferred_rack_ids: Array.isArray(request.preferred_rack_ids) ? request.preferred_rack_ids : [],
  };
}

function deviceFor(request, index, startU) {
  const suffix = request.count > 1 ? `-${index + 1}` : "";
  return {
    ...structuredClone(request),
    id: `${request.id}${suffix}`,
    count: undefined,
    preferred_rack_ids: undefined,
    start_u: startU,
    status: "pending",
    data_source: "demo",
  };
}

function placementActions(state, request, rackId, layerId, prefixActions = []) {
  let projected = prefixActions.length ? applyActions(state, prefixActions) : structuredClone(state);
  const actions = [];
  for (let index = 0; index < request.count; index += 1) {
    const rack = projected.racks.find((item) => item.id === rackId);
    const devices = projected.devices.filter((device) => device.rack_id === rackId && device.status !== "cancelled");
    let interval = null;
    try {
      interval = freeIntervals(rack, devices)
        .find((item) => item.layer_id === layerId && item.size_u >= request.u_size) ?? null;
    } catch {
      interval = null;
    }
    const layer = deriveLayers(rack).find((item) => item.id === layerId);
    const startU = interval?.start_u ?? layer?.start_u ?? 1;
    const device = deviceFor(request, index, startU);
    const action = {
      type: "place_device",
      rack_id: rackId,
      layer_id: layerId,
      start_u: startU,
      device,
    };
    actions.push(action);
    projected = applyActions(projected, [action]);
  }
  return actions;
}

function remainingU(validation, rackId) {
  const snapshot = validation.after[rackId];
  return snapshot ? snapshot.usable_u - snapshot.used_u : 0;
}

function scoreCandidate(request, rackId, actions, validation) {
  const snapshot = validation.after[rackId];
  const preferred = request.preferred_rack_ids.includes(rackId) ? -1_000 : 0;
  const powerPressure = snapshot ? Math.round((snapshot.rated_power_used_w / snapshot.design_power_w) * 100) : 100;
  const spacePressure = Math.max(0, 40 - remainingU(validation, rackId));
  const dividerPenalty = actions.some((action) => action.type === "set_dividers") ? 30 : 0;
  const migrationPenalty = actions.filter((action) => action.type === "move_device").length * 100;
  return preferred + powerPressure + spacePressure + dividerPenalty + migrationPenalty + validation.warnings.length * 20;
}

function candidate({ id, state, request, rackId, layerId, actions, validator, reason }) {
  const validation = validator(state, actions);
  const hasMigration = actions.some((action) => action.type === "move_device");
  const hasDivider = actions.some((action) => action.type === "set_dividers");
  const reasons = [
    `输入参数：${request.u_size}U / ${request.rated_power_w}W / ${request.weight_kg}KG / ${request.network_ports}端口 × ${request.count}`,
    reason,
  ];
  if (request.preferred_rack_ids.includes(rackId)) reasons.push(`命中优选机柜 ${rackId}`);
  if (hasDivider) reasons.push("调整可移动隔板以满足每层一次2U预留");
  if (hasMigration) reasons.push("容量紧张，需要跨机柜迁移现有设备");

  return {
    id,
    rack_id: rackId,
    layer_id: layerId,
    score: scoreCandidate(request, rackId, actions, validation),
    risk: hasMigration || validation.warnings.length > 0 ? "warning" : "safe",
    reasons,
    actions,
    validation,
  };
}

function allowedLayers(rack, request) {
  const layers = deriveLayers(rack);
  return request.u_size === 10 ? layers.filter((layer) => layer.id === "L01") : layers;
}

function directCandidates(state, request, validator) {
  const candidates = [];
  for (const rack of state.racks.filter((item) => item.role === "server")) {
    for (const layer of allowedLayers(rack, request)) {
      const actions = placementActions(state, request, rack.id, layer.id);
      candidates.push(candidate({
        id: `DIRECT-${rack.id}-${layer.id}`,
        state,
        request,
        rackId: rack.id,
        layerId: layer.id,
        actions,
        validator,
        reason: `使用 ${rack.id} ${layer.id} 的现有分层`,
      }));
    }
  }
  return candidates;
}

function dividerLayoutFor(layerId, requiredU) {
  if (layerId === "L01" || requiredU <= 10 || requiredU > 26) return null;
  const targetIndex = Number(layerId.slice(-1)) - 2;
  const sizes = [0, 0, 0];
  sizes[targetIndex] = requiredU;
  const remaining = 30 - requiredU;
  const otherIndexes = [0, 1, 2].filter((index) => index !== targetIndex);
  sizes[otherIndexes[0]] = Math.floor(remaining / 2);
  sizes[otherIndexes[1]] = Math.ceil(remaining / 2);
  if (sizes.some((size) => size < 2)) return null;
  return [12, 12 + sizes[0], 12 + sizes[0] + sizes[1]];
}

function dividerCandidates(state, request, validator) {
  if (request.u_size === 10) return [];
  const requiredU = request.u_size * request.count + 2;
  const candidates = [];

  for (const rack of state.racks.filter((item) => item.role === "server")) {
    for (const layerId of ["L02", "L03", "L04"]) {
      const dividersU = dividerLayoutFor(layerId, requiredU);
      if (!dividersU || dividersU.every((value, index) => value === rack.dividers_u[index])) continue;
      const actions = [
        { type: "set_dividers", rack_id: rack.id, dividers_u: dividersU },
        ...placementActions(state, request, rack.id, layerId, [
          { type: "set_dividers", rack_id: rack.id, dividers_u: dividersU },
        ]),
      ];
      candidates.push(candidate({
        id: `DIVIDER-${rack.id}-${layerId}-${dividersU.join("-")}`,
        state,
        request,
        rackId: rack.id,
        layerId,
        actions,
        validator,
        reason: `将 ${rack.id} 隔板调整为 ${dividersU.join(" / ")}U`,
      }));
    }
  }
  return candidates;
}

function migrationCandidates(state, request, validator) {
  const candidates = [];
  const serverRacks = state.racks.filter((rack) => rack.role === "server");

  for (const targetRack of serverRacks) {
    const targetLayers = allowedLayers(targetRack, request);
    for (const targetLayer of targetLayers) {
      const movableDevices = state.devices.filter((device) => device.rack_id === targetRack.id && device.layer_id === targetLayer.id && device.status !== "cancelled");
      for (const movable of movableDevices) {
        for (const destinationRack of serverRacks.filter((rack) => rack.id !== targetRack.id)) {
          for (const destinationLayer of allowedLayers(destinationRack, { ...request, u_size: movable.u_size, count: 1 })) {
            let destinationInterval;
            try {
              destinationInterval = freeIntervals(
                destinationRack,
                state.devices.filter((device) => device.rack_id === destinationRack.id && device.status !== "cancelled"),
              ).find((item) => item.layer_id === destinationLayer.id && item.size_u >= movable.u_size);
            } catch {
              destinationInterval = null;
            }
            if (!destinationInterval) continue;
            const moveAction = {
              type: "move_device",
              device_id: movable.id,
              rack_id: destinationRack.id,
              layer_id: destinationLayer.id,
              start_u: destinationInterval.start_u,
            };
            const movedState = applyActions(state, [moveAction]);
            const actions = [
              moveAction,
              ...placementActions(movedState, request, targetRack.id, targetLayer.id),
            ];
            const planned = candidate({
              id: `MIGRATE-${movable.id}-${destinationRack.id}-${destinationLayer.id}`,
              state,
              request,
              rackId: targetRack.id,
              layerId: targetLayer.id,
              actions,
              validator,
              reason: `将 ${movable.id} 迁移到 ${destinationRack.id} ${destinationLayer.id}`,
            });
            candidates.push(planned);
            if (planned.validation.allowed && candidates.filter((item) => item.validation.allowed).length >= 32) return candidates;
          }
        }
      }
    }
  }
  return candidates;
}

export function createPlanningEngine({ validator = evaluateActions } = {}) {
  return {
    recommend(state, rawRequest, { limit = 8 } = {}) {
      const request = normalizeRequest(rawRequest);
      if (!Number.isInteger(request.u_size) || request.u_size <= 0 || request.u_size > 10) {
        return { request, candidates: [], rejected_count: 1 };
      }

      const direct = directCandidates(state, request, validator);
      const divider = dividerCandidates(state, request, validator);
      const firstPass = [...direct, ...divider];
      const migration = firstPass.some((item) => item.validation.allowed)
        ? []
        : migrationCandidates(state, request, validator);
      const generated = [...firstPass, ...migration];
      const accepted = generated.filter((item) => item.validation.allowed);
      const candidates = accepted
        .sort((left, right) => left.score - right.score || left.id.localeCompare(right.id))
        .slice(0, Math.max(1, Number(limit) || 8));

      return {
        request,
        candidates,
        rejected_count: generated.length - accepted.length,
      };
    },
  };
}
