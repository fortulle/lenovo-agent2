export function getAgentConfig(env = process.env) {
  return {
    baseUrl: env.AGENT_BASE_URL?.trim() ?? "",
    apiKey: env.AGENT_API_KEY?.trim() ?? "",
    model: env.AGENT_MODEL?.trim() ?? "",
    timeoutMs: Number(env.AGENT_TIMEOUT_MS || 8_000),
  };
}

export function getRuntimeConfig(env = process.env) {
  const agent = getAgentConfig(env);
  return {
    agent_configured: Boolean(agent.baseUrl && agent.apiKey && agent.model),
    agent_model: agent.model || null,
    telemetry_status: "not_connected",
  };
}
