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
}

export function createPlanService({
  repository,
  planner,
  executor,
  idFactory = randomUUID,
  now = () => new Date().toISOString(),
}) {
  async function create(request, actor) {
    const state = repository.read();
    const planning = request.kind === "placement"
      ? planner.recommend(state, request.device ?? {}, { limit: request.limit ?? 8 })
      : { request, candidates: [], rejected_count: 1 };
    const chosen = selectedCandidate(planning, request.candidate_id);
    const createdAt = now();
    const plan = {
      id: `PLAN-${idFactory()}`,
      kind: request.kind,
      request: clone(request),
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
