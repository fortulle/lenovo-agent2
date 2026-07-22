import { validateDeviceRequest, validatePlanAdjustment } from "./agent-schema.js";
import { validateAssistantResponse } from "../assistant/assistant-schema.js";

function agentError(code, message, details = {}) {
  return Object.assign(new Error(message), { code, ...details });
}

function parseJsonContent(content) {
  if (typeof content !== "string") throw agentError("AGENT_RESPONSE_INVALID", "Agent response content is missing");
  const cleaned = content.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try {
    return JSON.parse(cleaned);
  } catch {
    throw agentError("AGENT_RESPONSE_INVALID", "Agent response is not valid JSON");
  }
}

function extractionMessages(text) {
  return [
    {
      role: "system",
      content: "你是机房上架请求抽取器。只输出JSON对象，字段为id,count,u_size,rated_power_w,weight_kg,network_ports,preferred_rack_ids,hostname,model,business,owner。不得猜测缺失的测量值。",
    },
    { role: "user", content: text },
  ];
}

function adjustmentMessages(context) {
  return [
    {
      role: "system",
      content: "你是机房规划Agent。只输出JSON对象，字段为candidate_id,reason,actions。只允许place_device、move_device、set_dividers；不得修改设备测量值、机柜设计容量或规则校验结果。",
    },
    { role: "user", content: JSON.stringify(context) },
  ];
}

function assistantMessages({ message, context, history = [] }) {
  const safeHistory = history
    .filter((item) => ["user", "assistant"].includes(item?.role) && typeof item.content === "string")
    .slice(-40)
    .map((item) => ({ role: item.role, content: item.content.slice(0, 4_000) }));
  return [
    {
      role: "system",
      content: "你是机房全站助手。只输出JSON对象，字段为answer,evidence,intent。只能引用context.entity_index中的实体；只能使用answer、navigate、propose_placement、propose_remediation意图；不得执行计划、修改设备事实、修改机柜设计容量或改写规则结果。信息不足时用answer说明缺少字段。",
    },
    ...safeHistory,
    { role: "user", content: JSON.stringify({ message, context }) },
  ];
}

export function createAgentGateway({ baseUrl, apiKey, model, fetchImpl = fetch, timeoutMs = 8_000 }) {
  if (!baseUrl || !apiKey || !model) throw agentError("AGENT_CONFIG_INVALID", "Agent configuration is incomplete");

  async function complete(messages) {
    let response;
    try {
      response = await fetchImpl(`${baseUrl.replace(/\/$/, "")}/v1/chat/completions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({ model, temperature: 0, messages }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      if (error?.code === "AGENT_RESPONSE_INVALID") throw error;
      throw agentError("AGENT_UNAVAILABLE", "Agent service is unavailable", { cause: error });
    }

    if (!response.ok) {
      throw agentError("AGENT_UNAVAILABLE", `Agent service returned HTTP ${response.status}`, { http_status: response.status });
    }

    let payload;
    try {
      payload = await response.json();
    } catch {
      throw agentError("AGENT_RESPONSE_INVALID", "Agent service returned invalid JSON");
    }
    return parseJsonContent(payload?.choices?.[0]?.message?.content);
  }

  return {
    async extractRequest(text) {
      if (typeof text !== "string" || !text.trim()) throw agentError("AGENT_INPUT_INVALID", "Natural-language request is empty");
      return validateDeviceRequest(await complete(extractionMessages(text.trim())));
    },
    async adjustPlan(context) {
      return validatePlanAdjustment(await complete(adjustmentMessages(context)));
    },
    async answerAssistant(input) {
      const entityIndex = Array.isArray(input?.context?.entity_index)
        ? input.context.entity_index
        : [];
      const entityIds = new Set(entityIndex.map((item) => item.id));
      const entityTypes = new Map(entityIndex.map((item) => [item.id, item.type]));
      return validateAssistantResponse(
        await complete(assistantMessages(input)),
        { entityIds, entityTypes },
      );
    },
    async health() {
      try {
        await complete([{ role: "user", content: "只输出{\"ok\":true}" }]);
        return { status: "healthy" };
      } catch (error) {
        return { status: "degraded", error_code: error.code ?? "AGENT_UNAVAILABLE" };
      }
    },
  };
}
