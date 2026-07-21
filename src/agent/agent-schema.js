function invalid(message, details = {}) {
  return Object.assign(new Error(message), { code: "AGENT_RESPONSE_INVALID", ...details });
}

function object(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw invalid(`${label} must be an object`);
  return value;
}

function positiveNumber(value, label, { integer = false, max = Number.POSITIVE_INFINITY } = {}) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0 || number > max || (integer && !Number.isInteger(number))) {
    throw invalid(`${label} is invalid`);
  }
  return number;
}

function stringArray(value, label) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) throw invalid(`${label} must be a string array`);
  return [...value];
}

export function validateDeviceRequest(value) {
  const input = object(value, "Device request");
  const id = typeof input.id === "string" && input.id.trim() ? input.id.trim() : "SRV-AGENT";
  return {
    id,
    count: positiveNumber(input.count ?? 1, "count", { integer: true, max: 100 }),
    u_size: positiveNumber(input.u_size, "u_size", { integer: true, max: 10 }),
    rated_power_w: positiveNumber(input.rated_power_w, "rated_power_w"),
    real_power_w: null,
    weight_kg: positiveNumber(input.weight_kg, "weight_kg"),
    network_ports: positiveNumber(input.network_ports, "network_ports", { integer: true }),
    preferred_rack_ids: stringArray(input.preferred_rack_ids, "preferred_rack_ids"),
    hostname: typeof input.hostname === "string" ? input.hostname : null,
    model: typeof input.model === "string" ? input.model : null,
    business: typeof input.business === "string" ? input.business : null,
    owner: typeof input.owner === "string" ? input.owner : null,
  };
}

function validateAction(value) {
  const action = object(value, "Plan action");
  if (action.type === "place_device") {
    if (typeof action.rack_id !== "string" || typeof action.layer_id !== "string") throw invalid("Placement target is invalid");
    return {
      type: "place_device",
      rack_id: action.rack_id,
      layer_id: action.layer_id,
      device: object(structuredClone(action.device), "Placement device"),
    };
  }
  if (action.type === "move_device") {
    if ([action.device_id, action.rack_id, action.layer_id].some((item) => typeof item !== "string")) throw invalid("Move action is invalid");
    return { type: "move_device", device_id: action.device_id, rack_id: action.rack_id, layer_id: action.layer_id };
  }
  if (action.type === "set_dividers") {
    if (
      typeof action.rack_id !== "string"
      || !Array.isArray(action.dividers_u)
      || action.dividers_u.length !== 3
      || action.dividers_u.some((item) => !Number.isInteger(item))
      || action.dividers_u[0] !== 12
    ) {
      throw invalid("Divider action is invalid");
    }
    return { type: "set_dividers", rack_id: action.rack_id, dividers_u: [...action.dividers_u] };
  }
  throw invalid(`Unsupported Agent action: ${action.type}`);
}

export function validatePlanAdjustment(value) {
  const input = object(value, "Plan adjustment");
  if (input.candidate_id !== null && input.candidate_id !== undefined && typeof input.candidate_id !== "string") {
    throw invalid("candidate_id must be a string or null");
  }
  if (typeof input.reason !== "string" || !input.reason.trim()) throw invalid("Adjustment reason is required");
  if (input.actions !== undefined && !Array.isArray(input.actions)) throw invalid("actions must be an array");
  return {
    candidate_id: input.candidate_id ?? null,
    reason: input.reason.trim(),
    actions: (input.actions ?? []).map(validateAction),
  };
}
