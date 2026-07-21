function issue(code, target_id, message, severity = "blocker") {
  return { code, target_id, message, severity };
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function candidateServers(request) {
  return asArray(request?.servers).map((server) => ({
    status: "pending",
    ...server,
  }));
}

function serversForCalculations(data, request) {
  return [
    ...asArray(data.servers).filter((server) => server.status !== "cancelled"),
    ...candidateServers(request),
  ];
}

function sum(items, selector) {
  return items.reduce((total, item) => total + Number(selector(item) || 0), 0);
}

function cabinetById(data) {
  return new Map(data.cabinets.map((cabinet) => [cabinet.id, cabinet]));
}

function accessById(data) {
  return new Map(data.topology.network.access_switches.map((access) => [access.id, access]));
}

function branchById(data) {
  return new Map(data.topology.power_branches.map((branch) => [branch.id, branch]));
}

function validatePlacement(data, request, blockers) {
  const cabinets = cabinetById(data);
  const allServers = serversForCalculations(data, request);

  for (const cabinet of data.cabinets.filter((item) => item.role !== "network")) {
    const layerTotal = sum(cabinet.layers, (layer) => layer.space_u);
    if (layerTotal !== cabinet.height_u) {
      blockers.push(issue("CABINET_HEIGHT_INVALID", cabinet.id, `${cabinet.id} layer space must equal ${cabinet.height_u}U`));
    }

    for (const layer of cabinet.layers) {
      if (!layer.bottom && (layer.space_u < 6 || layer.space_u > 12)) {
        blockers.push(issue("LAYER_SPACE_INVALID", layer.id, `${layer.id} must be between 6U and 12U`));
      }

      const layerServers = allServers.filter((server) => server.cabinet_id === cabinet.id && server.layer_id === layer.id);
      if (layer.bottom && layerServers.length > 0) {
        blockers.push(issue("BOTTOM_LAYER_SERVER_INVALID", layer.id, `${layer.id} is reserved and cannot host servers`));
      }

      const usedU = sum(layerServers, (server) => server.u_size);
      const usableU = Math.max(0, layer.space_u - 2);
      if (usedU > usableU) {
        blockers.push(issue("LAYER_U_EXCEEDED", layer.id, `${layer.id} uses ${usedU}U but only ${usableU}U is usable`));
      }
    }
  }

  for (const server of candidateServers(request)) {
    const cabinet = cabinets.get(server.cabinet_id);
    if (!cabinet) {
      blockers.push(issue("PLACEMENT_MISSING", server.id, `${server.id} references missing cabinet ${server.cabinet_id}`));
      continue;
    }
    if (!cabinet.layers.some((layer) => layer.id === server.layer_id)) {
      blockers.push(issue("PLACEMENT_MISSING", server.id, `${server.id} references missing layer ${server.layer_id}`));
    }
  }
}

function validatePowerAndWeight(data, request, blockers, warnings) {
  const cabinets = cabinetById(data);
  const allServers = serversForCalculations(data, request);

  for (const cabinet of data.cabinets.filter((item) => item.role !== "network")) {
    const cabinetServers = allServers.filter((server) => server.cabinet_id === cabinet.id);
    const powerW = sum(cabinetServers, (server) => server.power_w);
    const weightKg = sum(cabinetServers, (server) => server.weight_kg);

    if (powerW > cabinet.rated_power_w) {
      blockers.push(issue("CABINET_POWER_EXCEEDED", cabinet.id, `${cabinet.id} power ${powerW}W exceeds ${cabinet.rated_power_w}W`));
    } else if (powerW >= cabinet.rated_power_w * 0.8) {
      warnings.push(issue("CABINET_POWER_HIGH", cabinet.id, `${cabinet.id} power reached 80% of cabinet capacity`, "warning"));
    }

    if (powerW >= cabinet.pdu.warning_w) {
      warnings.push(issue("PDU_LOAD_HIGH", cabinet.id, `${cabinet.id} PDU estimated load reached ${cabinet.pdu.warning_w}W`, "warning"));
    }

    if (weightKg > cabinet.max_weight_kg) {
      blockers.push(issue("CABINET_WEIGHT_EXCEEDED", cabinet.id, `${cabinet.id} weight ${weightKg}KG exceeds ${cabinet.max_weight_kg}KG`));
    } else if (weightKg >= cabinet.max_weight_kg * 0.8) {
      warnings.push(issue("CABINET_WEIGHT_HIGH", cabinet.id, `${cabinet.id} weight reached 80% of cabinet capacity`, "warning"));
    }
  }

  const roomServerPowerW = sum(allServers, (server) => {
    const cabinet = cabinets.get(server.cabinet_id);
    return cabinet && cabinet.role !== "network" ? server.power_w : 0;
  });
  if (roomServerPowerW > data.topology.room.server_power_limit_w) {
    blockers.push(issue("ROOM_POWER_EXCEEDED", data.topology.room.id, `Room server power exceeds ${data.topology.room.server_power_limit_w}W`));
  } else if (roomServerPowerW >= data.topology.room.server_power_limit_w * 0.8) {
    warnings.push(issue("ROOM_POWER_HIGH", data.topology.room.id, "Room server power reached 80% of capacity", "warning"));
  }
}

function validateNetwork(data, _request, blockers, _warnings) {
  const accessSwitches = accessById(data);

  for (const access of accessSwitches.values()) {
    if (access.uplink !== "10Gx2") {
      blockers.push(issue("ACCESS_UPLINK_INVALID", access.id, `${access.id} must expose 10Gx2 uplink`));
    }
    if (access.downlink !== "1Gx48" || access.downlink_ports !== 48) {
      blockers.push(issue("ACCESS_DOWNLINK_INVALID", access.id, `${access.id} must expose 1Gx48 downlink`));
    }

  }
}

export function runPrecheck(data, request) {
  const blockers = [];
  const warnings = [];

  validatePlacement(data, request, blockers);
  validatePowerAndWeight(data, request, blockers, warnings);
  validateNetwork(data, request, blockers, warnings);

  return {
    allowed: blockers.length === 0,
    blockers,
    warnings,
  };
}
