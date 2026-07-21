import { randomUUID } from "node:crypto";
import { evaluateActions } from "../domain/constraint-engine.js";

const transitions = {
  draft: ["planned"],
  planned: ["validated"],
  validated: ["awaiting_confirmation"],
  awaiting_confirmation: ["locked"],
  locked: ["executing"],
  executing: ["succeeded", "failed"],
};

function workflowError(code, message, details = {}) {
  return Object.assign(new Error(message), { code, ...details });
}

function transition(plan, next, now) {
  if (!transitions[plan.status]?.includes(next)) {
    throw workflowError("PLAN_TRANSITION_INVALID", `Cannot move plan ${plan.id} from ${plan.status} to ${next}`);
  }
  plan.status = next;
  plan.timeline.push({ status: next, at: now() });
}

function clone(value) {
  return structuredClone(value);
}

function selectedCandidate(planning, candidateId) {
  if (!candidateId) return planning.candidates[0] ?? null;
  return planning.candidates.find((candidate) => candidate.id === candidateId) ?? null;
}

const immutableDeviceFields = ["id", "u_size", "rated_power_w", "real_power_w", "weight_kg", "network_ports"];

function expectedPlacedDevices(requestDevice) {
  const count = Math.max(1, Number(requestDevice.count || 1));
  return Array.from({ length: count }, (_, index) => ({
    ...requestDevice,
    id: count > 1 ? `${requestDevice.id}-${index + 1}` : requestDevice.id,
  }));
}

function preservesFacts(actions, requestDevice) {
  const expected = expectedPlacedDevices(requestDevice);
  const placements = actions.filter((action) => action.type === "place_device");
  if (placements.length !== expected.length) return false;

  return expected.every((device) => {
    const placement = placements.find((action) => action.device?.id === device.id);
    return placement && immutableDeviceFields.every((field) => {
      if (field === "real_power_w") return (placement.device[field] ?? null) === (device[field] ?? null);
      if (["u_size", "rated_power_w", "weight_kg", "network_ports"].includes(field)) {
        return Number(placement.device[field]) === Number(device[field]);
      }
      return placement.device[field] === device[field];
    });
  });
}

function agentContext(requestDevice, candidates) {
  return {
    request: clone(requestDevice),
    candidates: candidates.map((candidate) => ({
      id: candidate.id,
      rack_id: candidate.rack_id,
      layer_id: candidate.layer_id,
      risk: candidate.risk,
      reasons: clone(candidate.reasons),
      actions: clone(candidate.actions),
      warnings: clone(candidate.validation.warnings),
    })),
  };
}

async function applyAgentAdjustment({ state, requestDevice, planning, agentGateway }) {
  const original = planning.candidates[0] ?? null;
  if (!original || typeof agentGateway?.adjustPlan !== "function") {
    return { chosen: original, agent_status: agentGateway ? "available" : "not_configured", agent_adjustment: null };
  }

  let adjustment;
  try {
    adjustment = await agentGateway.adjustPlan(agentContext(requestDevice, planning.candidates));
  } catch (error) {
    return {
      chosen: original,
      agent_status: "degraded",
      agent_adjustment: { accepted: false, reason_code: error.code ?? "AGENT_UNAVAILABLE", reason: error.message },
    };
  }

  const selected = adjustment.candidate_id
    ? planning.candidates.find((candidate) => candidate.id === adjustment.candidate_id)
    : null;
  const actions = adjustment.actions.length > 0 ? adjustment.actions : selected?.actions;
  if (!actions) {
    return {
      chosen: original,
      agent_status: "healthy",
      agent_adjustment: { accepted: false, reason_code: "AGENT_CANDIDATE_NOT_FOUND", reason: adjustment.reason },
    };
  }
  if (!preservesFacts(actions, requestDevice)) {
    return {
      chosen: original,
      agent_status: "healthy",
      agent_adjustment: { accepted: false, reason_code: "AGENT_FACT_MUTATION", reason: adjustment.reason, proposed_actions: clone(actions) },
    };
  }

  const validation = evaluateActions(state, actions);
  if (!validation.allowed) {
    return {
      chosen: original,
      agent_status: "healthy",
      agent_adjustment: {
        accepted: false,
        reason_code: "AGENT_HARD_CONSTRAINT_BLOCKED",
        reason: adjustment.reason,
        blockers: clone(validation.blockers),
        proposed_actions: clone(actions),
      },
    };
  }

  const base = selected ?? original;
  return {
    chosen: {
      ...clone(base),
      id: adjustment.candidate_id ?? `AGENT-${base.id}`,
      actions: clone(actions),
      validation,
      reasons: [...clone(base.reasons), `Agent调整：${adjustment.reason}`],
      risk: actions.some((action) => action.type === "move_device") || validation.warnings.length > 0 ? "warning" : "safe",
    },
    agent_status: "healthy",
    agent_adjustment: { accepted: true, reason_code: null, reason: adjustment.reason, proposed_actions: clone(actions) },
  };
}

function blockedValidation(message) {
  return {
    allowed: false,
    blockers: [{
      code: "NO_VALID_PLAN",
      target_id: "request",
      message,
      severity: "blocker",
      evidence: {},
    }],
    warnings: [],
    before: {},
    after: {},
  };
}

function replaceInventory(draft, executedState) {
  draft.racks = clone(executedState.racks);
  draft.devices = clone(executedState.devices);
  draft.power_connections = clone(executedState.power_connections);
  draft.network_connections = clone(executedState.network_connections);
  draft.demo_conditions = clone(executedState.demo_conditions);
  draft.service_health = clone(executedState.service_health);
}

export function createPlanService({
  repository,
  planner,
  executor,
  agentGateway = null,
  idFactory = randomUUID,
  now = () => new Date().toISOString(),
}) {
  async function create(request, actor) {
    let effectiveRequest = clone(request);
    let extractionStatus = null;
    if (request.kind === "natural_language") {
      if (typeof agentGateway?.extractRequest !== "function") {
        return { status: "input_required", fallback: "structured_form", agent_status: "not_configured", error_code: "AGENT_NOT_CONFIGURED" };
      }
      try {
        const device = await agentGateway.extractRequest(request.text);
        effectiveRequest = { kind: "placement", device, natural_language: request.text };
        extractionStatus = "healthy";
      } catch (error) {
        return {
          status: "input_required",
          fallback: "structured_form",
          agent_status: "degraded",
          error_code: error.code ?? "AGENT_UNAVAILABLE",
        };
      }
    }

    const state = repository.read();
    let planning;
    if (effectiveRequest.kind === "placement") {
      planning = planner.recommend(state, effectiveRequest.device ?? {}, { limit: effectiveRequest.limit ?? 8 });
    } else if (["alarm_remediation", "change"].includes(effectiveRequest.kind) && Array.isArray(effectiveRequest.actions)) {
      const validation = evaluateActions(state, effectiveRequest.actions);
      planning = {
        request: effectiveRequest,
        candidates: [{
          id: `${effectiveRequest.kind.toUpperCase()}-ACTIONS`,
          rack_id: effectiveRequest.actions.find((action) => action.rack_id)?.rack_id ?? null,
          layer_id: effectiveRequest.actions.find((action) => action.layer_id)?.layer_id ?? null,
          score: 0,
          risk: effectiveRequest.risk ?? (validation.warnings.length ? "warning" : "safe"),
          reasons: clone(effectiveRequest.reasons ?? []),
          actions: clone(effectiveRequest.actions),
          validation,
        }],
        rejected_count: validation.allowed ? 0 : 1,
      };
    } else {
      planning = { request: effectiveRequest, candidates: [], rejected_count: 1 };
    }
    const preferred = selectedCandidate(planning, effectiveRequest.candidate_id);
    if (preferred && effectiveRequest.candidate_id) {
      planning.candidates = [preferred, ...planning.candidates.filter((candidate) => candidate.id !== preferred.id)];
    }
    const agentResult = effectiveRequest.kind === "placement"
      ? await applyAgentAdjustment({ state, requestDevice: effectiveRequest.device ?? {}, planning, agentGateway })
      : { chosen: planning.candidates[0] ?? null, agent_status: "not_used", agent_adjustment: null };
    const chosen = agentResult.chosen;
    const createdAt = now();
    const plan = {
      id: `PLAN-${idFactory()}`,
      kind: effectiveRequest.kind,
      request: clone(effectiveRequest),
      status: "draft",
      timeline: [{ status: "draft", at: createdAt }],
      created_at: createdAt,
      created_by: actor,
      base_version: state.version + 1,
      original_candidates: clone(planning.candidates),
      selected_candidate_id: chosen?.id ?? null,
      actions: clone(chosen?.actions ?? []),
      reasons: clone(chosen?.reasons ?? []),
      risk: chosen?.risk ?? "blocked",
      validation: clone(chosen?.validation ?? blockedValidation("No candidate satisfies every hard constraint")),
      confirmation_count: 0,
      confirmed_at: null,
      confirmed_by: null,
      execution: null,
      agent_status: extractionStatus ?? agentResult.agent_status,
      agent_adjustment: clone(agentResult.agent_adjustment),
    };

    transition(plan, "planned", now);
    transition(plan, "validated", now);
    if (plan.validation.allowed) transition(plan, "awaiting_confirmation", now);

    const saved = repository.mutate(state.version, (draft) => {
      draft.plans.push(clone(plan));
      draft.audit.push({
        id: `AUDIT-${idFactory()}`,
        entity_type: "plan",
        entity_id: plan.id,
        action: "plan_created",
        actor,
        at: now(),
        details: { status: plan.status, risk: plan.risk },
      });
    });

    return clone(saved.plans.find((item) => item.id === plan.id));
  }

  function get(id) {
    const plan = repository.read().plans.find((item) => item.id === id);
    if (!plan) throw workflowError("PLAN_NOT_FOUND", `Plan does not exist: ${id}`, { plan_id: id });
    return clone(plan);
  }

  async function confirm(id, actor) {
    const state = repository.read();
    const plan = state.plans.find((item) => item.id === id);
    if (!plan) throw workflowError("PLAN_NOT_FOUND", `Plan does not exist: ${id}`, { plan_id: id });
    if (plan.confirmation_count > 0 || ["locked", "executing", "succeeded", "failed"].includes(plan.status)) {
      throw workflowError("PLAN_ALREADY_CONFIRMED", `Plan ${id} has already used its final confirmation`, { plan_id: id });
    }
    if (plan.status !== "awaiting_confirmation") {
      throw workflowError("PLAN_NOT_CONFIRMABLE", `Plan ${id} is not confirmable`, { plan_id: id, status: plan.status });
    }
    if (state.version !== plan.base_version) {
      throw workflowError("PLAN_STALE", `Plan ${id} was calculated from an older state`, {
        plan_id: id,
        plan_version: plan.base_version,
        state_version: state.version,
      });
    }

    const latestValidation = evaluateActions(state, plan.actions);
    if (!latestValidation.allowed) {
      throw workflowError("PLAN_BLOCKED", `Plan ${id} no longer satisfies hard constraints`, {
        plan_id: id,
        blockers: latestValidation.blockers,
      });
    }

    const execution = await executor.execute(state, plan.actions, { failAt: plan.request.fail_at ?? null });
    const confirmedAt = now();
    const changed = repository.mutate(state.version, (draft) => {
      const storedPlan = draft.plans.find((item) => item.id === id);
      storedPlan.confirmation_count = 1;
      storedPlan.confirmed_at = confirmedAt;
      storedPlan.confirmed_by = actor;
      storedPlan.validation = clone(latestValidation);
      transition(storedPlan, "locked", now);
      transition(storedPlan, "executing", now);

      if (execution.ok) {
        replaceInventory(draft, execution.state);
        transition(storedPlan, "succeeded", now);
      } else {
        transition(storedPlan, "failed", now);
        draft.alarms.push({
          id: `ALARM-${idFactory()}`,
          source: "demo",
          severity: "critical",
          object_type: "plan",
          object_id: id,
          trigger_code: execution.code,
          evidence: { stages: execution.stages, rolled_back: execution.rolled_back },
          status: "open",
          opened_at: now(),
          acknowledged_at: null,
          resolved_at: null,
        });
      }

      storedPlan.execution = {
        ok: execution.ok,
        code: execution.code,
        message: execution.message,
        stages: [...execution.stages, "audited"],
        rolled_back: execution.rolled_back,
      };
      draft.changes.push({
        id: `CHANGE-${idFactory()}`,
        plan_id: id,
        status: storedPlan.status,
        actor,
        confirmed_at: confirmedAt,
        actions: clone(storedPlan.actions),
        rolled_back: execution.rolled_back,
      });
      draft.audit.push({
        id: `AUDIT-${idFactory()}`,
        entity_type: "plan",
        entity_id: id,
        action: execution.ok ? "plan_succeeded" : "plan_failed",
        actor,
        at: now(),
        details: { stages: storedPlan.execution.stages, rolled_back: execution.rolled_back },
      });
    });

    return {
      plan: clone(changed.plans.find((item) => item.id === id)),
      execution: clone(changed.plans.find((item) => item.id === id).execution),
      state_version: changed.version,
    };
  }

  return { create, get, confirm };
}
