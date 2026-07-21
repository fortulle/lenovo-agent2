export function getRuntimeConfig(env = process.env) {
  const apiKey = env.DATACENTER_API_KEY || env.OPENAI_API_KEY || "";
  return {
    external_api_configured: apiKey.trim().length > 0,
    external_api_source: env.DATACENTER_API_KEY ? "DATACENTER_API_KEY" : env.OPENAI_API_KEY ? "OPENAI_API_KEY" : null,
  };
}
