const state = {
  view: "dashboard",
  topologyPower: null,
  topologyNetwork: null,
  cabinets: [],
  servers: [],
  warnings: [],
  batches: [],
  config: null,
  precheck: null,
  recommendation: null,
};

const titles = {
  dashboard: "总览",
  power: "强电拓扑",
  network: "弱电拓扑",
  servers: "放置推荐",
  deploy: "批次部署",
  alerts: "警示视图",
};

const app = document.querySelector("#app");
const title = document.querySelector("#view-title");
const statusStrip = document.querySelector("#status-strip");

async function api(path, options = {}) {
  const response = await fetch(path, {
    headers: { "content-type": "application/json", ...(options.headers ?? {}) },
    ...options,
  });
  const body = await response.json();
  if (!response.ok) {
    throw new Error(body.error || "REQUEST_FAILED");
  }
  return body;
}

function kw(value) {
  return `${Math.round(value / 1000)}KW`;
}

function cabinetPowerUsed(cabinet) {
  return state.servers
    .filter((server) => server.cabinet_id === cabinet.id)
    .reduce((total, server) => total + Number(server.power_w || 0), 0);
}

function networkPortsUsed(accessId) {
  const cabinetIds = new Set(state.cabinets.filter((cabinet) => cabinet.network_access_switch_id === accessId).map((cabinet) => cabinet.id));
  return state.servers
    .filter((server) => cabinetIds.has(server.cabinet_id))
    .reduce((total, server) => total + Number(server.network_ports || 0), 0);
}

function metric(label, value, detail) {
  return `<article class="panel metric"><small>${label}</small><strong>${value}</strong><span>${detail}</span></article>`;
}

function statusPills() {
  const room = state.topologyPower.room;
  const serverPower = state.servers.reduce((total, server) => total + Number(server.power_w || 0), 0);
  statusStrip.innerHTML = [
    `<span class="pill">服务器功耗 ${kw(serverPower)} / ${kw(room.server_power_limit_w)}</span>`,
    `<span class="pill">机柜 ${state.cabinets.length}</span>`,
    `<span class="pill">警示 ${state.warnings.length}</span>`,
    `<span class="pill">批次 ${state.batches.length}</span>`,
    `<span class="pill">外部 API ${state.config?.external_api_configured ? "已配置" : "未配置"}</span>`,
  ].join("");
}

function renderDashboard() {
  const room = state.topologyPower.room;
  const serverPower = state.servers.reduce((total, server) => total + Number(server.power_w || 0), 0);
  const accessFull = state.topologyNetwork.access_switches.filter((access) => networkPortsUsed(access.id) >= access.downlink_ports).length;

  app.innerHTML = `
    <section class="grid">
      <div class="span-3">${metric("机房服务器功耗", `${kw(serverPower)}`, `上限 ${kw(room.server_power_limit_w)}`)}</div>
      <div class="span-3">${metric("强电支路", `${state.topologyPower.power_branches.length}`, "左 100KW / 右 150KW")}</div>
      <div class="span-3">${metric("接入交换机", `${state.topologyNetwork.access_switches.length}`, `${accessFull} 台端口满载`)}</div>
      <div class="span-3">${metric("部署批次", `${state.batches.length}`, "模拟状态机")}</div>
      <article class="panel span-8 topology-line">
        <h2>约束调度台</h2>
        <div class="branch-row">
          ${state.topologyPower.power_branches.map((branch) => `<div class="node power"><strong>${branch.label}</strong><small>${branch.id} / ${kw(branch.capacity_w)}</small></div>`).join("")}
          ${state.topologyNetwork.access_switches.slice(0, 4).map((access) => `<div class="node fiber"><strong>${access.id}</strong><small>${networkPortsUsed(access.id)} / ${access.downlink_ports} ports</small></div>`).join("")}
        </div>
      </article>
      <article class="panel span-4">
        <h2>当前警示</h2>
        ${renderAlertList(state.warnings.slice(0, 5))}
      </article>
    </section>
  `;
}

function renderPower() {
  app.innerHTML = `
    <section class="grid">
      ${state.topologyPower.power_branches.map((branch) => {
        const cabinets = state.cabinets.filter((cabinet) => cabinet.power_branch_id === branch.id);
        const rated = cabinets.reduce((total, cabinet) => total + cabinet.rated_power_w, 0);
        const variant = rated > branch.capacity_w ? "warning" : "ok";
        return `
          <article class="panel span-6">
            <h2>${branch.label}</h2>
            <div class="node ${variant}">
              <strong>${kw(rated)} / ${kw(branch.capacity_w)}</strong>
              <small>${branch.id}</small>
            </div>
            <div class="cabinet-row">
              ${cabinets.map((cabinet) => `<div class="node ${cabinet.role === "gpu" ? "warning" : "power"}"><strong>${cabinet.id}</strong><small>${cabinet.role} / ${kw(cabinet.rated_power_w)}</small></div>`).join("")}
            </div>
          </article>
        `;
      }).join("")}
    </section>
  `;
}

function renderNetwork() {
  app.innerHTML = `
    <section class="grid">
      <article class="panel span-12">
        <h2>${state.topologyNetwork.core.name}</h2>
        <div class="node fiber"><strong>${state.topologyNetwork.external_uplink}</strong><small>${state.topologyNetwork.core.id} / ${state.topologyNetwork.core.uplink} ${state.topologyNetwork.core.ports}</small></div>
      </article>
      ${state.topologyNetwork.access_switches.map((access) => `
        <article class="panel span-6">
          <h3>${access.name}</h3>
          <div class="node fiber"><strong>${networkPortsUsed(access.id)} / ${access.downlink_ports}</strong><small>${access.id} / ${access.uplink} / ${access.downlink}</small></div>
          <div class="cabinet-row">
            ${access.connected_cabinet_ids.map((id) => `<div class="node"><strong>${id}</strong><small>1Gx24</small></div>`).join("")}
          </div>
        </article>
      `).join("")}
    </section>
  `;
}

function serverPayloadFromForm(form) {
  const data = new FormData(form);
  return {
    id: data.get("id"),
    cabinet_id: data.get("cabinet_id"),
    layer_id: data.get("layer_id"),
    u_size: Number(data.get("u_size")),
    power_w: Number(data.get("power_w")),
    weight_kg: Number(data.get("weight_kg")),
    network_ports: Number(data.get("network_ports")),
  };
}

function recommendationPayloadFromForm(form) {
  const data = new FormData(form);
  return {
    ...serverPayloadFromForm(form),
    count: Number(data.get("count")),
    limit: 8,
  };
}

function layerOptions(cabinetId) {
  const cabinet = state.cabinets.find((item) => item.id === cabinetId) ?? state.cabinets.find((item) => item.role !== "network");
  return (cabinet?.layers ?? []).map((layer) => `<option value="${layer.id}">${layer.id}</option>`).join("");
}

function renderServers() {
  const serverCabinets = state.cabinets.filter((cabinet) => cabinet.role !== "network");
  app.innerHTML = `
    <section class="grid">
      <article class="panel span-12">
        <h2>输入参数</h2>
        <form id="precheck-form">
          <div class="form-grid">
            <div class="field"><label>服务器 ID</label><input name="id" value="SRV-NEW-01"></div>
            <div class="field"><label>数量</label><input name="count" type="number" value="1"></div>
            <div class="field"><label>机柜</label><select name="cabinet_id" id="cabinet-select">${serverCabinets.map((cabinet) => `<option value="${cabinet.id}">${cabinet.id}</option>`).join("")}</select></div>
            <div class="field"><label>层位</label><select name="layer_id" id="layer-select">${layerOptions(serverCabinets[0].id)}</select></div>
            <div class="field"><label>U 位</label><input name="u_size" type="number" value="2"></div>
            <div class="field"><label>功耗 W</label><input name="power_w" type="number" value="600"></div>
            <div class="field"><label>重量 KG</label><input name="weight_kg" type="number" value="18"></div>
            <div class="field"><label>网口</label><input name="network_ports" type="number" value="1"></div>
          </div>
          <div class="actions">
            <button class="button" type="submit" name="mode" value="recommend">Agent 推荐位置</button>
            <button class="button secondary" type="submit" name="mode" value="precheck">仅预检当前位置</button>
          </div>
        </form>
      </article>
      <article class="panel span-7">
        <h2>推荐位置</h2>
        <div class="result" id="recommendation-result">${state.recommendation ? renderRecommendation(state.recommendation) : `<div class="empty">输入服务器参数后由 Agent 推荐机柜与层位</div>`}</div>
      </article>
      <article class="panel span-5">
        <h2>当前位置预检</h2>
        <div class="result" id="precheck-result">${state.precheck ? renderPrecheck(state.precheck) : `<div class="empty">选择机柜和层位后可做单点预检</div>`}</div>
      </article>
    </section>
  `;

  document.querySelector("#cabinet-select").addEventListener("change", (event) => {
    document.querySelector("#layer-select").innerHTML = layerOptions(event.target.value);
  });
  document.querySelector("#precheck-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const mode = event.submitter?.value || "recommend";
    if (mode === "recommend") {
      state.recommendation = await api("/api/agent/recommend-placement", {
        method: "POST",
        body: JSON.stringify(recommendationPayloadFromForm(event.target)),
      });
    } else {
      state.precheck = await api("/api/deploy/precheck", {
        method: "POST",
        body: JSON.stringify({ servers: [serverPayloadFromForm(event.target)] }),
      });
    }
    renderServers();
  });
}

function renderPrecheck(result) {
  return `
    <div class="node ${result.allowed ? "ok" : "warning"}"><strong>${result.allowed ? "允许部署" : "阻断部署"}</strong><small>${result.blockers.length} blockers / ${result.warnings.length} warnings</small></div>
    ${renderAlertList([...result.blockers, ...result.warnings])}
  `;
}

function renderRecommendation(result) {
  if (!result.items.length) {
    return `<div class="alert blocker"><strong>NO_POSITION</strong><div>当前输入参数没有可用层位。可降低 U 位、功耗或重量后重试。</div></div>`;
  }

  return `
    <div class="node ok">
      <strong>${result.items.length} 个推荐位置</strong>
      <small>已忽略 ${result.ignored_constraints.join(" / ")}</small>
    </div>
    <table class="table">
      <thead><tr><th>排名</th><th>机柜 / 层位</th><th>余量</th><th>说明</th></tr></thead>
      <tbody>
        ${result.items.map((item, index) => `
          <tr>
            <td>${index + 1}</td>
            <td><strong>${item.cabinet_id}</strong><br><span class="caption">${item.layer_id} / ${item.cabinet_role}</span></td>
            <td>${item.remaining_u_after}U<br>${item.power_margin_w}W<br>${item.weight_margin_kg}KG</td>
            <td>
              ${item.reasons.map((reason) => `<div>${reason}</div>`).join("")}
              ${item.warnings.length ? `<div class="caption">${item.warnings.map((warning) => warning.code).join(", ")}</div>` : ""}
              <div class="actions">
                <button class="button secondary" data-adopt-index="${index}">采用并创建批次</button>
              </div>
            </td>
          </tr>
        `).join("")}
      </tbody>
    </table>
  `;
}

async function adoptRecommendation(index) {
  const item = state.recommendation.items[index];
  await api("/api/agent/adopt-placement", {
    method: "POST",
    body: JSON.stringify({
      name: `推荐部署 ${state.recommendation.input.id}`,
      batch_size: state.recommendation.input.count,
      confirm_warnings: true,
      server: state.recommendation.input,
      placement: {
        cabinet_id: item.cabinet_id,
        layer_id: item.layer_id,
      },
    }),
  });
  await refresh();
  state.view = "deploy";
  document.querySelectorAll(".nav-item").forEach((entry) => {
    entry.classList.toggle("active", entry.dataset.view === "deploy");
  });
  render();
}

function renderDeploy() {
  app.innerHTML = `
    <section class="grid">
      <article class="panel span-5">
        <h2>创建批次</h2>
        <form id="batch-form">
          <div class="form-grid">
            <div class="field"><label>批次名称</label><input name="name" value="前端批次"></div>
            <div class="field"><label>批大小</label><input name="batch_size" type="number" value="1"></div>
            <div class="field"><label>确认警示</label><select name="confirm_warnings"><option value="true">是</option><option value="false">否</option></select></div>
            <div class="field"><label>服务器 ID</label><input name="id" value="SRV-UI-01"></div>
            <div class="field"><label>机柜</label><input name="cabinet_id" value="CAB-14"></div>
            <div class="field"><label>层位</label><input name="layer_id" value="CAB-14-L02"></div>
            <div class="field"><label>U 位</label><input name="u_size" type="number" value="2"></div>
            <div class="field"><label>功耗 W</label><input name="power_w" type="number" value="500"></div>
            <div class="field"><label>重量 KG</label><input name="weight_kg" type="number" value="10"></div>
            <div class="field"><label>网口</label><input name="network_ports" type="number" value="1"></div>
          </div>
          <div class="actions">
            <button class="button" type="submit">创建批次</button>
          </div>
        </form>
      </article>
      <article class="panel span-7">
        <h2>批次队列</h2>
        ${renderBatches()}
      </article>
    </section>
  `;

  document.querySelector("#batch-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.target;
    const data = new FormData(form);
    await api("/api/deploy/batch", {
      method: "POST",
      body: JSON.stringify({
        name: data.get("name"),
        batch_size: Number(data.get("batch_size")),
        confirm_warnings: data.get("confirm_warnings") === "true",
        servers: [serverPayloadFromForm(form)],
      }),
    });
    await refresh();
    renderDeploy();
  });

  document.querySelectorAll("[data-batch-action]").forEach((button) => {
    button.addEventListener("click", async () => {
      const id = button.dataset.batchId;
      const action = button.dataset.batchAction;
      const path = action === "poll" ? `/api/deploy/batches/${id}/poll` : `/api/deploy/batches/${id}/action`;
      const body = action === "poll" ? undefined : JSON.stringify({ action });
      await api(path, { method: "POST", body });
      await refresh();
      renderDeploy();
    });
  });
}

function renderBatches() {
  if (!state.batches.length) {
    return `<div class="empty">暂无批次</div>`;
  }
  return `
    <table class="table">
      <thead><tr><th>批次</th><th>状态</th><th>条目</th><th>操作</th></tr></thead>
      <tbody>
        ${state.batches.map((batch) => `
          <tr>
            <td>${batch.name}<br><span class="caption">${batch.id}</span></td>
            <td>${batch.status}</td>
            <td>${batch.items.map((item) => `${item.id}:${item.status}`).join("<br>")}</td>
            <td>
              <div class="actions">
                <button class="button secondary" data-batch-id="${batch.id}" data-batch-action="poll">轮询</button>
                <button class="button secondary" data-batch-id="${batch.id}" data-batch-action="resume">继续</button>
                <button class="button secondary" data-batch-id="${batch.id}" data-batch-action="cancel">终止</button>
              </div>
            </td>
          </tr>
        `).join("")}
      </tbody>
    </table>
  `;
}

function renderAlerts() {
  const fromPrecheck = state.precheck ? [...state.precheck.blockers, ...state.precheck.warnings] : [];
  app.innerHTML = `
    <section class="grid">
      <article class="panel span-12">
        <h2>警示与阻断</h2>
        ${renderAlertList([...fromPrecheck, ...state.warnings])}
      </article>
    </section>
  `;
}

function renderAlertList(items) {
  if (!items.length) {
    return `<div class="empty">无警示</div>`;
  }
  return items.map((item) => `
    <div class="alert ${item.severity === "blocker" ? "blocker" : ""}">
      <strong>${item.code}</strong>
      <div>${item.message}</div>
      <small>${item.target_id}</small>
    </div>
  `).join("");
}

function render() {
  title.textContent = titles[state.view];
  statusPills();
  if (state.view === "dashboard") renderDashboard();
  if (state.view === "power") renderPower();
  if (state.view === "network") renderNetwork();
  if (state.view === "servers") renderServers();
  if (state.view === "deploy") renderDeploy();
  if (state.view === "alerts") renderAlerts();
}

async function refresh() {
  const [power, network, cabinets, servers, warnings, batches, config] = await Promise.all([
    api("/api/topology/power"),
    api("/api/topology/network"),
    api("/api/cabinets"),
    api("/api/servers"),
    api("/api/warnings"),
    api("/api/deploy/batches"),
    api("/api/config/status"),
  ]);
  state.topologyPower = power;
  state.topologyNetwork = network;
  state.cabinets = cabinets.items;
  state.servers = servers.items;
  state.warnings = warnings.items;
  state.batches = batches.items;
  state.config = config;
}

document.querySelectorAll(".nav-item").forEach((button) => {
  button.addEventListener("click", () => {
    document.querySelectorAll(".nav-item").forEach((item) => item.classList.remove("active"));
    button.classList.add("active");
    state.view = button.dataset.view;
    render();
  });
});

document.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-adopt-index]");
  if (!button) {
    return;
  }
  await adoptRecommendation(Number(button.dataset.adoptIndex));
});

refresh()
  .then(render)
  .catch((error) => {
    app.innerHTML = `<div class="alert blocker"><strong>LOAD_FAILED</strong><div>${error.message}</div></div>`;
  });
