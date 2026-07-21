import {
  emptyState,
  formatPower,
  h,
  openDialog,
  panel,
  progressBar,
  showToast,
  sourceBadge,
  statusBadge,
} from "../components.js";
import { confirmPlan, createPlan } from "../state.js";

const actionLabels = {
  place_device: "上架设备",
  move_device: "迁移设备",
  set_dividers: "调整层间隔板",
  set_service_health: "恢复服务",
  clear_demo_condition: "清除演示故障条件",
};

function actionText(action) {
  if (action.type === "place_device") return `${actionLabels[action.type]} ${action.device.id} → ${action.rack_id} / ${action.layer_id}`;
  if (action.type === "move_device") return `${actionLabels[action.type]} ${action.device_id} → ${action.rack_id} / ${action.layer_id}`;
  if (action.type === "set_dividers") return `${actionLabels[action.type]} ${action.rack_id} → ${action.dividers_u.join(" / ")}U`;
  if (action.type === "set_service_health") return `${actionLabels[action.type]} ${action.service} → ${action.status}`;
  return actionLabels[action.type] ?? action.type;
}

function issueList(title, items, tone) {
  if (!items?.length) return null;
  return h("section", { className: `issue-list issue-${tone}` }, [
    h("h4", { text: `${title} · ${items.length}` }),
    ...items.map((item) => h("div", { className: "issue-row" }, [
      statusBadge(item.code, tone === "blocker" ? "danger" : "warning"),
      h("span", { text: item.message }),
    ])),
  ]);
}

function candidateCard(candidate, selected) {
  const after = candidate.validation.after[candidate.rack_id];
  return h("article", { className: `candidate-card ${selected ? "is-selected" : ""}` }, [
    h("div", { className: "candidate-head" }, [
      h("div", {}, [h("strong", { text: `${candidate.rack_id} / ${candidate.layer_id}` }), h("span", { text: candidate.id })]),
      statusBadge(candidate.risk === "safe" ? "可执行" : "有风险", candidate.risk === "safe" ? "ok" : "warning"),
    ]),
    after ? progressBar(after.rated_power_used_w, after.design_power_w, `执行后功率 ${formatPower(after.rated_power_used_w)}`) : null,
    h("p", { text: `动作 ${candidate.actions.length} 项 · 告警 ${candidate.validation.warnings.length} 项` }),
  ]);
}

function capacityComparison(plan) {
  const rackIds = [...new Set(plan.actions.map((action) => action.rack_id).filter(Boolean))];
  if (!rackIds.length) return null;
  return h("div", { className: "comparison-table" }, [
    h("div", { className: "comparison-row comparison-head" }, [h("span", { text: "对象" }), h("span", { text: "执行前" }), h("span", { text: "执行后" })]),
    ...rackIds.map((rackId) => {
      const before = plan.validation.before[rackId];
      const after = plan.validation.after[rackId];
      return h("div", { className: "comparison-row" }, [
        h("strong", { text: rackId }),
        h("span", { text: before ? `${formatPower(before.rated_power_used_w)} · ${before.used_u}U` : "—" }),
        h("span", { text: after ? `${formatPower(after.rated_power_used_w)} · ${after.used_u}U` : "—" }),
      ]);
    }),
  ]);
}

export function openPlanConfirmation(plan, onComplete) {
  const body = h("div", { className: "confirmation-content" }, [
    h("p", { className: "section-kicker", text: "ONE FINAL CONFIRMATION" }),
    h("h2", { text: "最终确认：模拟执行变更" }),
    h("p", { className: "confirmation-lead", text: "确认后方案将立即锁定并执行。该方案只有这一次最终确认，执行前会再次校验功率、U 位、重量、端口和分层硬约束。" }),
    h("div", { className: "confirmation-risk" }, [
      statusBadge(plan.risk === "safe" ? "低风险" : "需关注", plan.risk === "safe" ? "ok" : "warning"),
      sourceBadge("rule"),
      h("span", { text: `${plan.actions.length} 项动作 · ${plan.validation.warnings.length} 项提醒` }),
    ]),
    h("ol", { className: "action-list" }, plan.actions.map((action) => h("li", { text: actionText(action) }))),
    capacityComparison(plan),
    issueList("风险提醒", plan.validation.warnings, "warning"),
    h("p", { className: "immutable-note", text: "设备尺寸、额定功率和机柜设计容量属于基础事实，Agent 无权修改。" }),
    h("div", { className: "confirmation-actions" }, [
      h("button", { type: "button", className: "secondary-button", text: "返回检查", onClick: () => close() }),
      h("button", { type: "button", className: "primary-button", text: "确认并模拟执行", onClick: async (event) => {
        event.currentTarget.disabled = true;
        event.currentTarget.textContent = "正在执行…";
        try {
          const result = await confirmPlan(plan.id);
          close();
          showToast(result.plan.status === "succeeded" ? "执行完成，验证已通过" : "执行失败，状态已回滚", result.plan.status === "succeeded" ? "ok" : "danger");
          onComplete?.(result);
        } catch (error) {
          event.currentTarget.disabled = false;
          event.currentTarget.textContent = "确认并模拟执行";
          showToast(`${error.code ?? "EXECUTION_FAILED"} · ${error.message}`, "danger");
        }
      } }),
    ]),
  ]);
  const close = openDialog(body, { label: "最终确认变更方案" });
}

function renderPlan(plan, state) {
  if (!plan) return emptyState("还没有待审方案", "输入自然语言或设备参数，Agent 将给出候选机柜、风险与容量影响。");
  if (plan.status === "input_required") {
    return h("div", { className: "fallback-card" }, [
      statusBadge("规则降级", "warning"),
      h("strong", { text: "自然语言暂不可用，请使用结构化参数" }),
      h("p", { text: `原因：${plan.error_code}。确定性规则引擎仍可完成容量判断和位置推荐。` }),
    ]);
  }
  const selected = plan.selected_candidate_id;
  return h("div", { className: "plan-result" }, [
    h("div", { className: "plan-status-row" }, [
      h("div", {}, [h("p", { className: "section-kicker", text: plan.id }), h("h3", { text: "方案已完成硬约束复核" })]),
      statusBadge(plan.status, plan.status === "succeeded" ? "ok" : plan.validation.allowed ? "warning" : "danger"),
    ]),
    h("div", { className: "candidate-grid" }, plan.original_candidates.slice(0, 4).map((candidate) => candidateCard(candidate, candidate.id === selected))),
    h("section", { className: "plan-section" }, [h("h4", { text: "拟执行动作" }), h("ol", { className: "action-list" }, plan.actions.map((action) => h("li", { text: actionText(action) })))]),
    capacityComparison(plan),
    issueList("硬阻断", plan.validation.blockers, "blocker"),
    issueList("风险提醒", plan.validation.warnings, "warning"),
    plan.agent_adjustment ? h("p", { className: "agent-note", text: `Agent 调整：${plan.agent_adjustment.accepted ? "已接受" : "未采用"} · ${plan.agent_adjustment.reason ?? plan.agent_adjustment.reason_code}` }) : null,
    plan.status === "awaiting_confirmation" && plan.validation.allowed && state.session.role === "admin"
      ? h("button", { type: "button", className: "primary-button", text: "进入最终确认", onClick: () => openPlanConfirmation(plan) })
      : null,
    state.session.role !== "admin" && plan.status === "awaiting_confirmation" ? h("p", { className: "readonly-note", text: "当前为只读账号，只有管理员可以确认执行。" }) : null,
    state.lastExecution ? h("div", { className: `execution-result ${state.lastExecution.ok ? "is-ok" : "is-failed"}` }, [
      h("strong", { text: state.lastExecution.ok ? "执行并验证成功" : "执行失败，回滚完成" }),
      h("p", { text: `${state.lastExecution.code} · 阶段：${state.lastExecution.stages.join(" → ")}` }),
    ]) : null,
  ]);
}

function structuredForm(state) {
  const form = h("form", { className: "agent-form" }, [
    h("div", { className: "form-grid" }, [
      h("label", { className: "form-field" }, ["设备编号", h("input", { name: "id", value: "SRV-LEADER-DEMO", required: true })]),
      h("label", { className: "form-field" }, ["数量", h("input", { name: "count", type: "number", min: 1, max: 10, value: 1, required: true })]),
      h("label", { className: "form-field" }, ["设备高度（U）", h("input", { name: "u_size", type: "number", min: 1, max: 10, value: 4, required: true })]),
      h("label", { className: "form-field" }, ["额定功率（W）", h("input", { name: "rated_power_w", type: "number", min: 1, value: 1800, required: true })]),
      h("label", { className: "form-field" }, ["重量（kg）", h("input", { name: "weight_kg", type: "number", min: 0, value: 42, required: true })]),
      h("label", { className: "form-field" }, ["网络端口", h("input", { name: "network_ports", type: "number", min: 0, value: 2, required: true })]),
      h("label", { className: "form-field" }, ["优选机柜", h("select", { name: "preferred_rack" }, [
        h("option", { value: "", text: "自动选择" }),
        ...state.racks.filter((rack) => rack.role === "server").map((rack) => h("option", { value: rack.id, text: `${rack.id} · ${formatPower(rack.design_power_w)}` })),
      ])]),
      h("label", { className: "form-field" }, ["执行演示", h("select", { name: "fail_at" }, [
        h("option", { value: "", text: "正常执行" }),
        h("option", { value: "written", text: "模拟执行中失败并回滚" }),
      ])]),
    ]),
    h("button", { type: "submit", className: "primary-button", text: "生成上架方案", disabled: state.session.role !== "admin" }),
  ]);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const preferred = data.get("preferred_rack");
    const submit = form.querySelector("button[type=submit]");
    submit.disabled = true;
    submit.textContent = "正在计算…";
    try {
      await createPlan({
        kind: "placement",
        fail_at: data.get("fail_at") || null,
        device: {
          id: data.get("id"), count: Number(data.get("count")), u_size: Number(data.get("u_size")),
          rated_power_w: Number(data.get("rated_power_w")), real_power_w: null,
          weight_kg: Number(data.get("weight_kg")), network_ports: Number(data.get("network_ports")),
          preferred_rack_ids: preferred ? [preferred] : [],
        },
      });
      showToast("方案已生成，等待最终确认");
    } catch (error) {
      showToast(`${error.code ?? "PLAN_FAILED"} · ${error.message}`, "danger");
    } finally {
      submit.disabled = state.session.role !== "admin";
      submit.textContent = "生成上架方案";
    }
  });
  return form;
}

function naturalLanguageForm(state) {
  const form = h("form", { className: "natural-form" }, [
    h("label", { className: "form-field" }, ["用自然语言描述任务", h("textarea", { name: "text", rows: 3, required: true, placeholder: "例如：将一台 10U、3500W、120kg、4 网口的 GPU 服务器上架，优先 CAB-10。" })]),
    h("button", { type: "submit", className: "secondary-button", text: "让 Agent 解析", disabled: state.session.role !== "admin" }),
  ]);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = form.querySelector("button");
    button.disabled = true;
    try { await createPlan({ kind: "natural_language", text: new FormData(form).get("text") }); }
    catch (error) { showToast(`${error.code ?? "AGENT_FAILED"} · ${error.message}`, "danger"); }
    finally { button.disabled = state.session.role !== "admin"; }
  });
  return form;
}

export function renderAgentConsole(container, state) {
  const modelOffline = state.alarms.some((alarm) => alarm.status !== "resolved" && alarm.scenario === "model_offline");
  const intro = h("section", { className: "view-intro" }, [
    h("div", {}, [h("p", { className: "section-kicker", text: "PLAN → VALIDATE → CONFIRM → EXECUTE → VERIFY" }), h("h2", { text: "约束优先的上架 Agent" }), h("p", { text: "Agent 可以调整机柜、层位、隔板和迁移路径，但不能改写设备功率、尺寸或机柜设计容量。" })]),
    h("div", { className: "intro-badges" }, [sourceBadge("rule"), statusBadge(modelOffline || !state.config?.agent_configured ? "规则引擎接管" : "模型可用", modelOffline || !state.config?.agent_configured ? "warning" : "ok")]),
  ]);
  const input = panel("描述上架需求", h("div", { className: "agent-input-stack" }, [
    modelOffline ? h("div", { className: "degraded-banner", text: "模型服务离线：自然语言入口已降级，结构化表单和全部硬约束仍然可用。" }) : naturalLanguageForm(state),
    h("div", { className: "or-divider", text: "结构化参数 / 可审计" }),
    structuredForm(state),
  ]), { kicker: "REQUEST" });
  const result = panel("候选方案与风险", renderPlan(state.currentPlan, state), { kicker: "DETERMINISTIC REVIEW" });
  container.replaceChildren(intro, h("section", { className: "agent-grid" }, [input, result]));
}
