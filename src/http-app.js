import { createReadStream, existsSync } from "node:fs";
import { createServer } from "node:http";
import { extname, resolve, sep } from "node:path";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createPlanningEngine } from "./planning/planning-engine.js";
import { createSimulatedExecutionAdapter } from "./workflows/simulated-execution-adapter.js";
import { createPlanService } from "./workflows/plan-service.js";
import { createTopologyService } from "./topology/topology-service.js";
import { createAlarmEngine } from "./alarms/alarm-engine.js";
import { createDiagnosisEngine } from "./alarms/diagnosis-engine.js";
import { createRouter, sendJson } from "./http/router.js";
import { registerInventoryRoutes } from "./http/routes/inventory-routes.js";
import { registerTopologyRoutes } from "./http/routes/topology-routes.js";
import { registerPlanRoutes } from "./http/routes/plan-routes.js";
import { registerAuditRoutes } from "./http/routes/audit-routes.js";
import { registerAlarmRoutes } from "./http/routes/alarm-routes.js";
import { registerDemoRoutes } from "./http/routes/demo-routes.js";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const publicDir = resolve(root, "public");
const contentTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
};

function errorStatus(code) {
  if (["INVALID_JSON", "AGENT_INPUT_INVALID"].includes(code)) return 400;
  if (code === "REQUEST_TOO_LARGE") return 413;
  if (code === "LEGACY_BATCH_DISABLED") return 410;
  if (code?.endsWith("_NOT_FOUND") || code === "PLAN_NOT_FOUND") return 404;
  if (["STATE_VERSION_CONFLICT", "PLAN_STALE", "PLAN_ALREADY_CONFIRMED", "PLAN_NOT_CONFIRMABLE"].includes(code)) return 409;
  if (["PLAN_BLOCKED", "AGENT_RESPONSE_INVALID"].includes(code)) return 422;
  if (code === "AGENT_UNAVAILABLE") return 503;
  return 500;
}

function serveStatic(pathname, response) {
  const relative = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const fullPath = resolve(publicDir, relative);
  if (!(fullPath === publicDir || fullPath.startsWith(`${publicDir}${sep}`)) || !existsSync(fullPath)) return false;
  response.writeHead(200, { "content-type": contentTypes[extname(fullPath)] ?? "application/octet-stream" });
  createReadStream(fullPath).pipe(response);
  return true;
}

export function createServerApp({ repository, telemetryProvider, agentGateway = null, auth = null }) {
  const router = createRouter();
  const planner = createPlanningEngine();
  const planService = createPlanService({
    repository,
    planner,
    executor: createSimulatedExecutionAdapter(),
    agentGateway,
  });
  const topologyService = createTopologyService();
  const alarmEngine = createAlarmEngine({ repository });
  const diagnosisEngine = createDiagnosisEngine({
    repository,
    alarmEngine,
    planService,
    topologyService,
  });

  registerInventoryRoutes(router, { repository, telemetryProvider });
  registerTopologyRoutes(router, { repository, topologyService });
  registerPlanRoutes(router, { repository, planService, diagnosisEngine });
  registerAlarmRoutes(router, { repository, alarmEngine, diagnosisEngine });
  registerDemoRoutes(router, { repository, alarmEngine });
  registerAuditRoutes(router, { repository });

  return createServer(async (request, response) => {
    const url = new URL(request.url, "http://localhost");
    const context = auth
      ? await auth.context(request)
      : { actor: "demo-admin", role: "admin" };

    try {
      if (await router.dispatch(request, response, context)) return;
      if (request.method === "GET" && serveStatic(url.pathname, response)) return;
      sendJson(response, 404, { error: "NOT_FOUND", message: "Route does not exist" });
    } catch (error) {
      sendJson(response, errorStatus(error.code), {
        error: error.code ?? "INTERNAL_ERROR",
        message: errorStatus(error.code) === 500 ? "Internal server error" : error.message,
        details: errorStatus(error.code) === 500 ? undefined : {
          plan_id: error.plan_id,
          state_version: error.state_version,
          plan_version: error.plan_version,
          blockers: error.blockers,
        },
      });
    }
  });
}
