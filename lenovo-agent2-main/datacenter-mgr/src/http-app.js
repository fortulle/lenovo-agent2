import { createReadStream, existsSync } from "node:fs";
import { createServer, request as httpRequest } from "node:http";
import { extname, join, normalize } from "node:path";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { adoptPlacement } from "./adopt-placement.js";
import { createBatch, advanceBatch, controlBatch } from "./batch-engine.js";
import { getRuntimeConfig } from "./config.js";
import { runPrecheck } from "./deploy-agent.js";
import { recommendPlacement } from "./placement-recommender.js";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const publicDir = join(root, "public");

const contentTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
};

function sendJson(response, status, body) {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

function sendNotFound(response) {
  sendJson(response, 404, { error: "NOT_FOUND" });
}

function readBody(request) {
  return new Promise((resolve, reject) => {
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk) => {
      body += chunk;
      if (body.length > 1_000_000) {
        reject(new Error("REQUEST_TOO_LARGE"));
        request.destroy();
      }
    });
    request.on("end", () => {
      if (!body) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(body));
      } catch {
        reject(new Error("INVALID_JSON"));
      }
    });
    request.on("error", reject);
  });
}

function routeBatch(pathname) {
  const match = pathname.match(/^\/api\/deploy\/batches\/([^/]+)(?:\/([^/]+))?$/);
  return match ? { id: decodeURIComponent(match[1]), action: match[2] } : null;
}

function serveStatic(pathname, response) {
  const filePath = pathname === "/" ? "/index.html" : pathname;
  const normalized = normalize(filePath).replace(/^(\.\.[/\\])+/, "");
  const fullPath = join(publicDir, normalized);

  if (!fullPath.startsWith(publicDir) || !existsSync(fullPath)) {
    return false;
  }

  response.writeHead(200, {
    "content-type": contentTypes[extname(fullPath)] ?? "application/octet-stream",
    "cache-control": "no-cache, no-store, must-revalidate",
  });
  createReadStream(fullPath).pipe(response);
  return true;
}

function forwardToAgent(apiUrl, apiKey, body) {
  return new Promise((resolve, reject) => {
    const url = new URL(apiUrl.includes("://") ? apiUrl : `http://${apiUrl}`);
    const postData = JSON.stringify(body);
    const options = {
      hostname: url.hostname,
      port: url.port || 80,
      path: "/v1/chat/completions",
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${apiKey}`,
        "Content-Length": Buffer.byteLength(postData)
      },
      timeout: 60000
    };

    const req = httpRequest(options, (res) => {
      let data = "";
      res.on("data", (chunk) => { data += chunk; });
      res.on("end", () => {
        resolve({ status: res.statusCode, body: data });
      });
    });

    req.on("error", reject);
    req.on("timeout", () => { req.destroy(); reject(new Error("AGENT_TIMEOUT")); });
    req.write(postData);
    req.end();
  });
}

export function createServerApp(data) {
  return createServer(async (request, response) => {
    const url = new URL(request.url, "http://localhost");
    const { pathname } = url;

    try {
      if (request.method === "GET" && pathname === "/api/topology/power") {
        sendJson(response, 200, {
          room: data.topology.room,
          power_branches: data.topology.power_branches,
          cabinets: data.cabinets.map((cabinet) => ({
            id: cabinet.id,
            role: cabinet.role,
            rated_power_w: cabinet.rated_power_w,
            power_branch_id: cabinet.power_branch_id,
          })),
        });
        return;
      }

      if (request.method === "GET" && pathname === "/api/topology/network") {
        sendJson(response, 200, data.topology.network);
        return;
      }

      if (request.method === "GET" && pathname === "/api/cabinets") {
        sendJson(response, 200, { items: data.cabinets });
        return;
      }

      if (request.method === "GET" && pathname === "/api/servers") {
        sendJson(response, 200, { items: data.servers });
        return;
      }

      if (request.method === "GET" && pathname === "/api/config/status") {
        sendJson(response, 200, getRuntimeConfig());
        return;
      }

      if (request.method === "GET" && pathname === "/api/warnings") {
        const result = runPrecheck(data, { servers: [] });
        sendJson(response, 200, { items: result.warnings });
        return;
      }

      if (request.method === "POST" && pathname === "/api/deploy/precheck") {
        const body = await readBody(request);
        sendJson(response, 200, runPrecheck(data, body));
        return;
      }

      if (request.method === "POST" && pathname === "/api/agent/recommend-placement") {
        const body = await readBody(request);
        sendJson(response, 200, recommendPlacement(data, body));
        return;
      }

      if (request.method === "POST" && pathname === "/api/agent/adopt-placement") {
        const body = await readBody(request);
        sendJson(response, 201, adoptPlacement(data, body));
        return;
      }

      if (request.method === "POST" && pathname === "/api/deploy/batch") {
        const body = await readBody(request);
        const batch = createBatch(data, body);
        data.batches.push(batch);
        sendJson(response, 201, batch);
        return;
      }

      if (request.method === "GET" && pathname === "/api/deploy/batches") {
        sendJson(response, 200, { items: data.batches });
        return;
      }

      const batchRoute = routeBatch(pathname);
      if (batchRoute) {
        const batch = data.batches.find((item) => item.id === batchRoute.id);
        if (!batch) {
          sendNotFound(response);
          return;
        }

        if (request.method === "GET" && !batchRoute.action) {
          sendJson(response, 200, batch);
          return;
        }

        if (request.method === "POST" && batchRoute.action === "poll") {
          sendJson(response, 200, advanceBatch(data, batch));
          return;
        }

        if (request.method === "POST" && batchRoute.action === "action") {
          const body = await readBody(request);
          sendJson(response, 200, controlBatch(batch, body.action));
          return;
        }
      }

      if (request.method === "POST" && pathname === "/api/agent/proxy") {
        const body = await readBody(request);
        const apiKey = process.env.DATACENTER_API_KEY || process.env.OPENAI_API_KEY || "";
        const apiUrl = process.env.AGENT_API_URL || "http://10.245.100.107:4000";

        if (!apiKey) {
          sendJson(response, 503, { error: "API_KEY_NOT_CONFIGURED" });
          return;
        }

        try {
          const fetch = (await import("node:http")).request || null;
          const agentResp = await forwardToAgent(apiUrl, apiKey, body);
          response.writeHead(agentResp.status, { "content-type": "application/json; charset=utf-8" });
          response.end(agentResp.body);
        } catch (err) {
          sendJson(response, 502, { error: `AGENT_PROXY_ERROR: ${err.message}` });
        }
        return;
      }

      if (request.method === "GET" && serveStatic(pathname, response)) {
        return;
      }

      sendNotFound(response);
    } catch (error) {
      const status = error.message === "INVALID_JSON" ? 400 : 500;
      sendJson(response, status, { error: error.message });
    }
  });
}
