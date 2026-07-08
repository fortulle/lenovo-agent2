import { runPrecheck } from "./deploy-agent.js";

const IGNORED_CONSTRAINTS = ["POWER_BRANCH_CAPACITY", "ACCESS_SWITCH_PORT_FULLNESS"];

function sum(items, selector) {
  return items.reduce((total, item) => total + Number(selector(item) || 0), 0);
}

function normalizeSpec(spec) {
  return {
    id: spec.id || "SRV-RECOMMEND",
    u_size: Number(spec.u_size || 0),
    power_w: Number(spec.power_w || 0),
    weight_kg: Number(spec.weight_kg || 0),
    network_ports: Number(spec.network_ports || 0),
    count: Math.max(1, Number(spec.count || 1)),
    preferred_cabinet_ids: Array.isArray(spec.preferred_cabinet_ids) ? spec.preferred_cabinet_ids : [],
  };
}

function layerUsage(data, cabinetId, layerId) {
  return sum(
    data.servers.filter((server) => server.cabinet_id === cabinetId && server.layer_id === layerId),
    (server) => server.u_size,
  );
}

function cabinetUsage(data, cabinetId) {
  const servers = data.servers.filter((server) => server.cabinet_id === cabinetId);
  return {
    power_w: sum(servers, (server) => server.power_w),
    weight_kg: sum(servers, (server) => server.weight_kg),
  };
}

function scoreCandidate({ cabinet, layer, spec, remainingUAfter, powerMarginW, weightMarginKg, warnings }) {
  const roleFit = spec.power_w >= 8000 && cabinet.role === "gpu" ? -25 : 0;
  const preferred = spec.preferred_cabinet_ids.includes(cabinet.id) ? -100 : 0;
  const warningPenalty = warnings.length * 20;
  const powerPressure = Math.round((1 - powerMarginW / cabinet.rated_power_w) * 50);
  const weightPressure = Math.round((1 - weightMarginKg / cabinet.max_weight_kg) * 30);
  const uPressure = Math.max(0, 20 - remainingUAfter);
  const lowerLayerBonus = layer.id.endsWith("L02") ? -5 : 0;
  return preferred + roleFit + warningPenalty + powerPressure + weightPressure + uPressure + lowerLayerBonus;
}

export function recommendPlacement(data, rawSpec, options = {}) {
  const spec = normalizeSpec(rawSpec);
  const limit = Math.max(1, Number(options.limit || rawSpec.limit || 8));
  const items = [];
  let rejectedCount = 0;

  for (const cabinet of data.cabinets.filter((item) => item.role !== "network")) {
    for (const layer of cabinet.layers.filter((item) => item.server_allowed)) {
      const candidateServers = Array.from({ length: spec.count }, (_, index) => ({
        id: `${spec.id}-${index + 1}`,
        cabinet_id: cabinet.id,
        layer_id: layer.id,
        u_size: spec.u_size,
        power_w: spec.power_w,
        weight_kg: spec.weight_kg,
        network_ports: spec.network_ports,
      }));

      const result = runPrecheck(data, { servers: candidateServers });
      if (!result.allowed) {
        rejectedCount += 1;
        continue;
      }

      const usedU = layerUsage(data, cabinet.id, layer.id);
      const totalCandidateU = spec.u_size * spec.count;
      const usableU = Math.max(0, layer.space_u - 2);
      const remainingUAfter = usableU - usedU - totalCandidateU;
      const usage = cabinetUsage(data, cabinet.id);
      const powerMarginW = cabinet.rated_power_w - usage.power_w - spec.power_w * spec.count;
      const weightMarginKg = cabinet.max_weight_kg - usage.weight_kg - spec.weight_kg * spec.count;

      items.push({
        cabinet_id: cabinet.id,
        layer_id: layer.id,
        cabinet_role: cabinet.role,
        allowed: true,
        score: scoreCandidate({
          cabinet,
          layer,
          spec,
          remainingUAfter,
          powerMarginW,
          weightMarginKg,
          warnings: result.warnings,
        }),
        remaining_u_after: remainingUAfter,
        power_margin_w: powerMarginW,
        weight_margin_kg: weightMarginKg,
        blockers: result.blockers,
        warnings: result.warnings,
        reasons: [
          `输入参数: ${spec.u_size}U / ${spec.power_w}W / ${spec.weight_kg}KG / ${spec.network_ports} ports`,
          `层位 ${layer.id} 部署后剩余 ${remainingUAfter}U`,
          `机柜 ${cabinet.id} 部署后剩余功耗 ${powerMarginW}W`,
        ],
      });
    }
  }

  items.sort((left, right) => left.score - right.score || left.cabinet_id.localeCompare(right.cabinet_id) || left.layer_id.localeCompare(right.layer_id));

  return {
    input: spec,
    ignored_constraints: IGNORED_CONSTRAINTS,
    items: items.slice(0, limit),
    rejected_count: rejectedCount,
  };
}
