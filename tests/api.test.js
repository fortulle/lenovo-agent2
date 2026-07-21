import test from "node:test";
import assert from "node:assert/strict";
import { createServerApp } from "../src/http-app.js";
import { loadData } from "../src/data-store.js";

async function withServer(assertions) {
  const server = createServerApp(loadData());
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await assertions(baseUrl);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function request(baseUrl, path, options = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    headers: { "content-type": "application/json", ...(options.headers ?? {}) },
    ...options,
  });
  const body = await response.json();
  return { response, body };
}

test("API exposes power topology, network topology, and cabinets", async () => {
  await withServer(async (baseUrl) => {
    const power = await request(baseUrl, "/api/topology/power");
    const network = await request(baseUrl, "/api/topology/network");
    const cabinets = await request(baseUrl, "/api/cabinets");

    assert.equal(power.response.status, 200);
    assert.equal(power.body.room.id, "ROOM-01");
    assert.equal(power.body.power_branches.length, 2);
    assert.equal(network.body.access_switches.length, 10);
    assert.equal(cabinets.body.items.length, 22);
  });
});

test("API reports Agent status without exposing key or private base URL", async () => {
  const previous = {
    baseUrl: process.env.AGENT_BASE_URL,
    apiKey: process.env.AGENT_API_KEY,
    model: process.env.AGENT_MODEL,
  };
  process.env.AGENT_BASE_URL = "http://private-model.test";
  process.env.AGENT_API_KEY = "test-secret-value";
  process.env.AGENT_MODEL = "test-model";

  try {
    await withServer(async (baseUrl) => {
      const status = await request(baseUrl, "/api/config/status");

      assert.equal(status.response.status, 200);
      assert.equal(status.body.agent_configured, true);
      assert.equal(status.body.agent_model, "test-model");
      assert.equal(JSON.stringify(status.body).includes("test-secret-value"), false);
      assert.equal(JSON.stringify(status.body).includes("private-model.test"), false);
    });
  } finally {
    for (const [name, value] of [["AGENT_BASE_URL", previous.baseUrl], ["AGENT_API_KEY", previous.apiKey], ["AGENT_MODEL", previous.model]]) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});

test("API precheck returns warnings and blockers in stable JSON", async () => {
  await withServer(async (baseUrl) => {
    const warning = await request(baseUrl, "/api/deploy/precheck", {
      method: "POST",
      body: JSON.stringify({
        servers: [
          {
            id: "SRV-API-WARN",
            cabinet_id: "CAB-12",
            layer_id: "CAB-12-L02",
            u_size: 4,
            power_w: 16000,
            weight_kg: 50,
            network_ports: 2,
          },
        ],
      }),
    });

    assert.equal(warning.response.status, 200);
    assert.equal(warning.body.allowed, true);
    assert.ok(warning.body.warnings.some((item) => item.code === "RACK_POWER_HIGH"));

    const blocked = await request(baseUrl, "/api/deploy/precheck", {
      method: "POST",
      body: JSON.stringify({
        servers: [
          {
            id: "SRV-API-BLOCK",
            cabinet_id: "CAB-09",
            layer_id: "CAB-09-L02",
            u_size: 4,
            power_w: 25000,
            weight_kg: 80,
            network_ports: 2,
          },
        ],
      }),
    });

    assert.equal(blocked.body.allowed, false);
    assert.ok(blocked.body.blockers.some((item) => item.code === "RACK_POWER_EXCEEDED"));
  });
});

test("API recommends server placement from input parameters", async () => {
  await withServer(async (baseUrl) => {
    const recommended = await request(baseUrl, "/api/agent/recommend-placement", {
      method: "POST",
      body: JSON.stringify({
        id: "SRV-API-REC",
        u_size: 4,
        power_w: 1800,
        weight_kg: 32,
        network_ports: 2,
        count: 1,
      }),
    });

    assert.equal(recommended.response.status, 200);
    assert.ok(recommended.body.items.length > 0);
    assert.equal(recommended.body.items[0].allowed, true);
    assert.deepEqual(recommended.body.ignored_constraints, []);
    assert.equal(recommended.body.unavailable_constraints.includes("REAL_POWER_TELEMETRY"), true);
  });
});

test("API adopts a recommended placement into a deployment batch", async () => {
  await withServer(async (baseUrl) => {
    const serverSpec = {
      id: "SRV-API-ADOPT",
      u_size: 4,
      power_w: 1800,
      weight_kg: 32,
      network_ports: 2,
      count: 1,
    };
    const recommended = await request(baseUrl, "/api/agent/recommend-placement", {
      method: "POST",
      body: JSON.stringify(serverSpec),
    });
    const placement = recommended.body.items[0];

    const adopted = await request(baseUrl, "/api/agent/adopt-placement", {
      method: "POST",
      body: JSON.stringify({
        name: "adopted recommendation",
        batch_size: 1,
        confirm_warnings: true,
        server: serverSpec,
        placement: {
          cabinet_id: placement.cabinet_id,
          layer_id: placement.layer_id,
        },
      }),
    });

    assert.equal(adopted.response.status, 201);
    assert.equal(adopted.body.status, "pending");
    assert.equal(adopted.body.items.length, 1);
    assert.equal(adopted.body.items[0].servers[0].cabinet_id, placement.cabinet_id);
    assert.equal(adopted.body.items[0].servers[0].layer_id, placement.layer_id);

    const completed = await request(baseUrl, `/api/deploy/batches/${adopted.body.id}/poll`, { method: "POST" });
    assert.equal(completed.body.status, "completed");
  });
});

test("API creates, polls, resumes, and terminates deployment batches", async () => {
  await withServer(async (baseUrl) => {
    const created = await request(baseUrl, "/api/deploy/batch", {
      method: "POST",
      body: JSON.stringify({
        name: "api warning batch",
        batch_size: 1,
        confirm_warnings: false,
        servers: [
          {
            id: "SRV-API-BATCH-WARN",
            cabinet_id: "CAB-16",
            layer_id: "CAB-16-L02",
            u_size: 4,
            power_w: 8200,
            weight_kg: 50,
            network_ports: 2,
          },
        ],
      }),
    });

    assert.equal(created.response.status, 201);
    assert.equal(created.body.status, "pending");

    const paused = await request(baseUrl, `/api/deploy/batches/${created.body.id}/poll`, { method: "POST" });
    assert.equal(paused.body.status, "paused");

    const resumed = await request(baseUrl, `/api/deploy/batches/${created.body.id}/action`, {
      method: "POST",
      body: JSON.stringify({ action: "resume" }),
    });
    assert.equal(resumed.body.status, "running");

    const completed = await request(baseUrl, `/api/deploy/batches/${created.body.id}/poll`, { method: "POST" });
    assert.equal(completed.body.status, "completed");

    const second = await request(baseUrl, "/api/deploy/batch", {
      method: "POST",
      body: JSON.stringify({ name: "api cancel batch", servers: [] }),
    });
    const cancelled = await request(baseUrl, `/api/deploy/batches/${second.body.id}/action`, {
      method: "POST",
      body: JSON.stringify({ action: "cancel" }),
    });
    assert.equal(cancelled.body.status, "cancelled");
  });
});
