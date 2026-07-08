/* ============================================
   机房管理系统 · Frontend App
   Lenovo DC-MGR · v2.0
   ============================================ */

import { initChatPanel } from "./chat-agent.js";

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
  loading: false,
  toastCount: 0,
  pollTimer: null,
  keyboardEnabled: true,
};

const titles = {
  dashboard: "总览 · 运维指挥台",
  power: "强电拓扑 · 配电链路",
  network: "弱电拓扑 · 网络架构",
  servers: "放置推荐 · Agent 引导",
  deploy: "批次部署 · 进度跟踪",
  alerts: "警示中心",
};

const app = document.querySelector("#app");
const title = document.querySelector("#view-title");
const statusStrip = document.querySelector("#status-strip");
const toastContainer = document.querySelector("#toast-container");

/* ========== Utilities ========== */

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
  const cabinetIds = new Set(
    state.cabinets.filter((cab) => cab.network_access_switch_id === accessId).map((cab) => cab.id)
  );
  return state.servers
    .filter((server) => cabinetIds.has(server.cabinet_id))
    .reduce((total, server) => total + Number(server.network_ports || 0), 0);
}

/* ========== Toast Notification ========== */

function toast(message, type = "info", duration = 3500) {
  const id = ++state.toastCount;
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.id = `toast-${id}`;
  el.textContent = message;
  toastContainer.appendChild(el);
  setTimeout(() => {
    el.classList.add("removing");
    setTimeout(() => el.remove(), 260);
  }, duration);
  return id;
}

/* ========== Loading State ========== */

function showLoading() {
  state.loading = true;
  const skeleton = document.querySelector("#skeleton-dashboard");
  if (skeleton && app) {
    app.innerHTML = skeleton.innerHTML;
  }
}

function hideLoading() {
  state.loading = false;
}

/* ========== Helpers ========== */

function metricBarFill(current, max) {
  if (!max || max === 0) return { pct: 0, cls: "ok" };
  const pct = Math.min((current / max) * 100, 100);
  let cls = "ok";
  if (pct > 90) cls = "danger";
  else if (pct > 75) cls = "amber";
  else if (pct > 50) cls = "copper";
  return { pct, cls };
}

function metric(label, value, detail, current, max) {
  const bar = current !== undefined && max !== undefined ? metricBarFill(current, max) : null;
  const barHtml = bar
    ? `<div class="metric-bar"><div class="metric-bar-fill ${bar.cls}" style="width:${bar.pct}%"></div></div>`
    : "";
  return `<article class="panel metric"><small>${label}</small><strong>${value}</strong><span>${detail}</span>${barHtml}</article>`;
}

function statusPills() {
  if (!state.topologyPower) return;
  const room = state.topologyPower.room;
  const serverPower = state.servers.reduce((t, s) => t + Number(s.power_w || 0), 0);
  const blockerCount = state.warnings.filter((w) => w.severity === "blocker").length;

  let stripClass = "status-strip";
  if (blockerCount > 0) stripClass += " has-blocker";

  statusStrip.innerHTML = [
    `<span class="pill">⚡ ${kw(serverPower)} / ${kw(room.server_power_limit_w)}</span>`,
    `<span class="pill">🗄 ${state.cabinets.length} 机柜</span>`,
    `<span class="pill">${blockerCount > 0 ? "🔴" : "🟢"} ${state.warnings.length} 警示</span>`,
    `<span class="pill">📦 ${state.batches.length} 批次</span>`,
  ].join("");
}

/* ========== Dashboard ========== */

function renderDashboard() {
  // Defensive checks — must validate all required data before rendering
  if (!state.topologyPower || !state.topologyPower.room) {
    app.innerHTML = `<div class="empty">⚡ 强电拓扑数据未加载，请稍候或刷新页面</div>`;
    return;
  }
  if (!state.topologyNetwork || !state.topologyNetwork.access_switches) {
    app.innerHTML = `<div class="empty">🌐 弱电拓扑数据未加载，请稍候或刷新页面</div>`;
    return;
  }
  if (!state.cabinets || !state.cabinets.length) {
    app.innerHTML = `<div class="empty">🗄 机柜数据未加载，请稍候或刷新页面</div>`;
    return;
  }

  const room = state.topologyPower.room;
  const serverPower = state.servers.reduce((t, s) => t + Number(s.power_w || 0), 0);
  const accessFull = state.topologyNetwork.access_switches.filter(
    (a) => networkPortsUsed(a.id) >= a.downlink_ports
  ).length;
  const leftBranch = state.topologyPower.power_branches.find((b) => b.id === "PBR-LEFT");
  const rightBranch = state.topologyPower.power_branches.find((b) => b.id === "PBR-RIGHT");
  const leftLoad = state.cabinets
    .filter((c) => c.power_branch_id === "PBR-LEFT")
    .reduce((t, c) => t + cabinetPowerUsed(c), 0);
  const rightLoad = state.cabinets
    .filter((c) => c.power_branch_id === "PBR-RIGHT")
    .reduce((t, c) => t + cabinetPowerUsed(c), 0);

  app.innerHTML = `
    <section class="grid">
      <div class="span-3">${metric("服务器功耗", kw(serverPower), `上限 ${kw(room.server_power_limit_w)}`, serverPower, room.server_power_limit_w)}</div>
      <div class="span-3">${metric("强电支路", `${state.topologyPower.power_branches.length} 条`, `左 ${kw(leftLoad)} / 右 ${kw(rightLoad)}`, leftLoad + rightLoad, leftBranch.capacity_w + rightBranch.capacity_w)}</div>
      <div class="span-3">${metric("接入交换机", `${state.topologyNetwork.access_switches.length} 台`, `${accessFull} 台端口满载`, accessFull, state.topologyNetwork.access_switches.length)}</div>
      <div class="span-3">${metric("部署批次", `${state.batches.length}`, `${state.batches.filter((b) => b.status === "running" || b.status === "pending").length} 进行中`)}</div>

      <!-- Topology Miniature -->
      <article class="panel span-8">
        <h2>机房拓扑微缩图 <small>实时负载</small></h2>
        <div style="display:flex;gap:12px;align-items:flex-start;min-height:180px;">
          ${renderTopologyMiniature(leftBranch, rightBranch, leftLoad, rightLoad)}
        </div>
      </article>

      <!-- Alert Summary -->
      <article class="panel span-4">
        <h2>当前警示 <small>${state.warnings.length}</small></h2>
        ${state.warnings.length > 0
          ? renderAlertList(state.warnings.slice(0, 5))
          : `<div class="empty">系统运行正常，无待处理警示</div>`}
      </article>
    </section>
  `;
}

function renderTopologyMiniature(leftBranch, rightBranch, leftLoad, rightLoad) {
  const leftPct = leftBranch.capacity_w > 0 ? Math.round((leftLoad / leftBranch.capacity_w) * 100) : 0;
  const rightPct = rightBranch.capacity_w > 0 ? Math.round((rightLoad / rightBranch.capacity_w) * 100) : 0;

  const leftCabinets = state.cabinets.filter((c) => c.power_branch_id === "PBR-LEFT");
  const rightCabinets = state.cabinets.filter((c) => c.power_branch_id === "PBR-RIGHT");

  function cabinetBlock(cab) {
    const used = cabinetPowerUsed(cab);
    const pct = cab.rated_power_w > 0 ? Math.round((used / cab.rated_power_w) * 100) : 0;
    const h = Math.max(16, Math.min(56, pct * 0.5 + 16));
    let fill = "#DBF0E8";
    let border = "var(--ok)";
    if (pct > 85) { fill = "#F5DFDB"; border = "var(--danger)"; }
    else if (pct > 65) { fill = "#F8EDD6"; border = "var(--amber)"; }
    return `<div class="cabinet-clickable" data-cabinet-id="${cab.id}" title="${cab.id}: ${pct}% 负载 · 点击查看详情" style="width:18px;height:${h}px;background:${fill};border:1px solid ${border};border-radius:2px;display:inline-block;vertical-align:bottom;"></div>`;
  }

  return `
    <div style="flex:1;text-align:center;">
      <div style="font-size:10px;font-weight:700;color:var(--copper);margin-bottom:6px;letter-spacing:0.04em;">左侧支路 · ${kw(leftBranch.capacity_w)}</div>
      <div style="display:flex;justify-content:center;gap:3px;align-items:flex-end;min-height:60px;padding:4px 0;">
        ${leftCabinets.map(cabinetBlock).join("")}
      </div>
      <div style="font-size:10px;color:var(--muted);margin-top:4px;font-family:var(--font-mono);">${leftPct}% 负载</div>
    </div>
    <div style="display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;padding:0 8px;">
      <div style="width:40px;height:32px;background:var(--fiber-light);border:1px solid var(--fiber);border-radius:4px;display:flex;align-items:center;justify-content:center;font-size:9px;color:var(--fiber);font-weight:700;">CORE</div>
      <div style="font-size:9px;color:var(--muted);font-weight:600;">核心交换</div>
      <div style="width:1px;height:12px;background:var(--line);"></div>
      <div style="display:flex;gap:2px;flex-wrap:wrap;justify-content:center;max-width:160px;">
        ${state.topologyNetwork.access_switches.slice(0, 6).map((asw) => {
          const used = networkPortsUsed(asw.id);
          const pct = Math.round((used / asw.downlink_ports) * 100);
          let color = "var(--ok)";
          if (pct >= 100) color = "var(--danger)";
          else if (pct > 80) color = "var(--amber)";
          return `<div title="${asw.id}: ${pct}% 端口占用" style="width:8px;height:8px;border-radius:2px;background:${color};"></div>`;
        }).join("")}
      </div>
    </div>
    <div style="flex:1;text-align:center;">
      <div style="font-size:10px;font-weight:700;color:var(--fiber);margin-bottom:6px;letter-spacing:0.04em;">右侧支路 · ${kw(rightBranch.capacity_w)}</div>
      <div style="display:flex;justify-content:center;gap:3px;align-items:flex-end;min-height:60px;padding:4px 0;">
        ${rightCabinets.map(cabinetBlock).join("")}
      </div>
      <div style="font-size:10px;color:var(--muted);margin-top:4px;font-family:var(--font-mono);">${rightPct}% 负载</div>
    </div>
  `;
}

/* ========== Power Topology ========== */

function renderPower() {
  // Defensive check in case topology data not yet loaded
  if (!state.topologyPower || !state.topologyPower.power_branches) {
    app.innerHTML = `<div class="empty">拓扑数据加载中，请稍候…</div>`;
    return;
  }
  const room = state.topologyPower.room;
  const leftBranch = state.topologyPower.power_branches.find((b) => b.id === "PBR-LEFT");
  const rightBranch = state.topologyPower.power_branches.find((b) => b.id === "PBR-RIGHT");

  app.innerHTML = `
    <section class="grid">
      <!-- SVG Power Distribution Overview -->
      <article class="panel span-12">
        <h2>配电链路总览 <small>机房进线 → 支路 → PDU → 机柜</small></h2>
        <div style="overflow-x:auto;">${renderPowerSvg(room, leftBranch, rightBranch)}</div>
      </article>

      <!-- Left Branch Detail -->
      <article class="panel span-6">
        <h2>左侧支路 PBR-LEFT <small>容量 ${kw(leftBranch.capacity_w)}</small></h2>
        ${renderBranchDetail(leftBranch, "left")}
      </article>

      <!-- Right Branch Detail -->
      <article class="panel span-6">
        <h2>右侧支路 PBR-RIGHT <small>容量 ${kw(rightBranch.capacity_w)}</small></h2>
        ${renderBranchDetail(rightBranch, "right")}
      </article>
    </section>
  `;
}

function renderPowerSvg(room, leftBranch, rightBranch) {
  const leftCabinets = state.cabinets.filter((c) => c.power_branch_id === "PBR-LEFT");
  const rightCabinets = state.cabinets.filter((c) => c.power_branch_id === "PBR-RIGHT");
  const leftLoad = leftCabinets.reduce((t, c) => t + cabinetPowerUsed(c), 0);
  const rightLoad = rightCabinets.reduce((t, c) => t + cabinetPowerUsed(c), 0);

  const totalLimit = (leftBranch.capacity_w + rightBranch.capacity_w) || 1;
  const leftW = Math.max(20, (leftBranch.capacity_w / totalLimit) * 200);
  const rightW = Math.max(20, (rightBranch.capacity_w / totalLimit) * 200);

  function cabToBar(cab, idx) {
    const used = cabinetPowerUsed(cab);
    const pct = cab.rated_power_w > 0 ? Math.min((used / cab.rated_power_w) * 100, 100) : 0;
    const h = Math.max(12, (pct / 100) * 60);
    let fill = "#26825C";
    if (pct > 85) fill = "#C13A2B";
    else if (pct > 65) fill = "#D68A22";
    const x = 8 + idx * 22;
    return `<rect x="${x}" y="${72 - h}" width="16" height="${h}" rx="2" fill="${fill}" opacity="0.85"><title>${cab.id}: ${Math.round(pct)}% 负载</title></rect><text x="${x + 8}" y="80" text-anchor="middle" font-size="7" fill="#6B7B84" font-family="JetBrains Mono,monospace">${cab.id.replace("CAB-","")}</text>`;
  }

  return `<svg viewBox="0 0 720 130" style="width:100%;max-width:720px;display:block;margin:0 auto;" xmlns="http://www.w3.org/2000/svg">
    <!-- Feed -->
    <rect x="330" y="4" width="60" height="24" rx="6" fill="#1A232E"/>
    <text x="360" y="20" text-anchor="middle" fill="#EDE9E2" font-size="10" font-weight="600">机房进线</text>
    <text x="360" y="34" text-anchor="middle" fill="#6B7B84" font-size="8" font-family="JetBrains Mono,monospace">${kw(room.server_power_limit_w)}</text>

    <!-- Feed to branches -->
    <line x1="360" y1="28" x2="360" y2="50" stroke="#B4533C" stroke-width="4" stroke-linecap="round"/>
    <line x1="170" y1="50" x2="550" y2="50" stroke="#B4533C" stroke-width="4" stroke-linecap="round"/>
    <line x1="170" y1="50" x2="170" y2="70" stroke="#B4533C" stroke-width="3"/>
    <line x1="550" y1="50" x2="550" y2="70" stroke="#0F7B8C" stroke-width="3"/>

    <!-- Left Branch node -->
    <rect x="118" y="54" width="104" height="16" rx="8" fill="#F1DCD6" stroke="#B4533C" stroke-width="1"/>
    <text x="170" y="65" text-anchor="middle" fill="#B4533C" font-size="9" font-weight="600">PBR-LEFT · ${kw(leftBranch.capacity_w)}</text>

    <!-- Right Branch node -->
    <rect x="498" y="54" width="104" height="16" rx="8" fill="#D6EEF2" stroke="#0F7B8C" stroke-width="1"/>
    <text x="550" y="65" text-anchor="middle" fill="#0F7B8C" font-size="9" font-weight="600">PBR-RIGHT · ${kw(rightBranch.capacity_w)}</text>

    <!-- Left branch to cabinets -->
    <line x1="170" y1="70" x2="170" y2="76" stroke="#B4533C" stroke-width="2"/>
    ${leftCabinets.map((cab, i) => cabToBar(cab, i)).join("")}
    <text x="8" y="96" fill="#6B7B84" font-size="8" font-family="JetBrains Mono,monospace">负载 ${kw(leftLoad)}</text>

    <!-- Right branch to cabinets -->
    <line x1="550" y1="70" x2="550" y2="76" stroke="#0F7B8C" stroke-width="2"/>
    ${rightCabinets.map((cab, i) => cabToBar(cab, i + leftCabinets.length)).join("")}
    <text x="410" y="96" fill="#6B7B84" font-size="8" font-family="JetBrains Mono,monospace">负载 ${kw(rightLoad)}</text>
  </svg>`;
}

function renderBranchDetail(branch, side) {
  const cabinets = state.cabinets.filter((c) => c.power_branch_id === branch.id);
  const load = cabinets.reduce((t, c) => t + cabinetPowerUsed(c), 0);
  const rated = cabinets.reduce((t, c) => t + c.rated_power_w, 0);
  const pct = branch.capacity_w > 0 ? Math.round((load / branch.capacity_w) * 100) : 0;
  const variant = rated > branch.capacity_w ? "danger" : load > branch.capacity_w * 0.8 ? "warning" : "ok";

  return `
    <!-- Branch Load Meter -->
    <div style="margin-bottom:14px;">
      <div style="display:flex;align-items:center;gap:12px;margin-bottom:8px;">
        <div class="node ${variant}" style="display:flex;align-items:center;gap:12px;padding:8px 14px;min-height:auto;flex:1;">
          <strong style="font-size:20px;">${kw(load)}</strong>
          <div>
            <small style="margin:0;display:block;">容量 ${kw(branch.capacity_w)} · 额定 ${kw(rated)}</small>
            <small style="margin:0;display:block;font-size:10px;">${pct}% 负载 · ${cabinets.length} 机柜</small>
          </div>
        </div>
        <!-- SVG Mini Gauge -->
        <svg width="64" height="64" viewBox="0 0 64 64">
          <circle cx="32" cy="32" r="26" fill="none" stroke="#E8E5DE" stroke-width="6"/>
          <circle cx="32" cy="32" r="26" fill="none" stroke="${variant === "danger" ? "#C13A2B" : variant === "warning" ? "#D68A22" : "#26825C"}" stroke-width="6"
            stroke-dasharray="${(pct / 100) * 163} 163" stroke-linecap="round" transform="rotate(-90 32 32)"/>
          <text x="32" y="36" text-anchor="middle" fill="#1A232E" font-size="14" font-weight="700" font-family="JetBrains Mono,monospace">${pct}%</text>
        </svg>
      </div>
      <div style="height:5px;background:var(--line-light);border-radius:3px;overflow:hidden;">
        <div style="width:${Math.min((rated / branch.capacity_w) * 100, 100)}%;height:100%;background:${variant === "danger" ? "var(--danger)" : variant === "warning" ? "var(--amber)" : "var(--ok)"};border-radius:3px;transition:width 0.4s ease;"></div>
      </div>
    </div>

    <!-- Cabinet Grid with load bars -->
    <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(80px,1fr));gap:6px;">
      ${cabinets.map((cab) => {
        const used = cabinetPowerUsed(cab);
        const cpct = cab.rated_power_w > 0 ? Math.round((used / cab.rated_power_w) * 100) : 0;
        const cv = cpct > 85 ? "danger" : cpct > 65 ? "warning" : "ok";
        return `
          <div style="border:1px solid var(--line);border-radius:var(--r-md);padding:8px;text-align:center;border-left:3px solid ${cv === "danger" ? "var(--danger)" : cv === "warning" ? "var(--amber)" : "var(--ok)"};">
            <div style="font-size:11px;font-weight:600;">${cab.id}</div>
            <div style="font-size:9px;color:var(--muted);font-family:var(--font-mono);margin:2px 0 6px;">${cab.role}</div>
            <div style="height:32px;display:flex;align-items:flex-end;justify-content:center;gap:2px;">
              ${Array.from({length: Math.max(1, Math.round(cpct / 10))}, (_, i) =>
                `<div style="width:4px;height:${Math.min(4 + i * 2, 28)}px;border-radius:2px;background:${cv === "danger" ? "var(--danger)" : cv === "warning" ? "var(--amber)" : "var(--ok)"};opacity:${0.3 + (i / (Math.round(cpct / 10))) * 0.7};"></div>`
              ).join("")}
            </div>
            <div style="font-size:9px;color:var(--muted);font-family:var(--font-mono);">${kw(used)} / ${kw(cab.rated_power_w)}</div>
          </div>
        `;
      }).join("")}
    </div>
  `;
}

/* ========== Network Topology ========== */

function renderNetwork() {
  const core = state.topologyNetwork.core;
  const accessSwitches = state.topologyNetwork.access_switches;

  app.innerHTML = `
    <section class="grid">
      <!-- SVG Tree Topology -->
      <article class="panel span-12">
        <h2>网络拓扑架构 <small>核心交换机 → 接入交换机 → 机柜</small></h2>
        <div style="overflow-x:auto;">${renderNetworkSvg(core, accessSwitches)}</div>
      </article>

      ${accessSwitches.map((access) => {
        const used = networkPortsUsed(access.id);
        const pct = access.downlink_ports > 0 ? Math.round((used / access.downlink_ports) * 100) : 0;
        const v = pct >= 100 ? "danger" : pct > 80 ? "warning" : "fiber";
        return `
          <article class="panel span-6">
            <h3 style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;">
              <span><span style="display:inline-block;width:8px;height:8px;border-radius:2px;background:${v === "danger" ? "var(--danger)" : v === "warning" ? "var(--amber)" : "var(--fiber)"};margin-right:6px;"></span>${access.name}</span>
              <span style="font-size:11px;color:var(--muted);font-family:var(--font-mono);font-weight:400;">${access.id}</span>
            </h3>
            <div style="display:flex;gap:12px;align-items:flex-start;">
              <div style="flex:1;">
                <div class="node ${v}" style="margin-bottom:8px;min-height:auto;padding:8px 12px;">
                  <strong>${used} / ${access.downlink_ports} 端口占用</strong>
                  <small style="margin:0;">${pct}% · ${access.uplink} 上联</small>
                </div>
                ${renderPortGrid(used, access.downlink_ports)}
              </div>
              <div style="flex-shrink:0;">
                <div style="font-size:10px;font-weight:600;color:var(--muted);margin-bottom:4px;">下联机柜</div>
                ${access.connected_cabinet_ids.map((id) => {
                  const cab = state.cabinets.find((c) => c.id === id);
                  const cabUsed = cab ? cabinetPowerUsed(cab) : 0;
                  const cabPct = cab && cab.rated_power_w > 0 ? Math.round((cabUsed / cab.rated_power_w) * 100) : 0;
                  return `<div class="cabinet-clickable" data-cabinet-id="${id}" style="display:flex;align-items:center;gap:4px;padding:4px 8px;border:1px solid var(--line-light);border-radius:4px;margin-bottom:4px;font-size:11px;" title="点击查看 ${id} 详情">
                    <span style="font-weight:600;">${id}</span>
                    <span style="font-family:var(--font-mono);font-size:10px;color:var(--muted);">${cabPct}%</span>
                    <div style="width:4px;height:4px;border-radius:2px;background:${cabPct > 85 ? "var(--danger)" : cabPct > 65 ? "var(--amber)" : "var(--ok)"};"></div></div>`;
                }).join("")}
              </div>
            </div>
          </article>
        `;
      }).join("")}
    </section>
  `;
}

function renderNetworkSvg(core, accessSwitches) {
  const cols = 5;
  const rows = Math.ceil(accessSwitches.length / cols);
  const svgW = Math.max(600, cols * 130 + 40);
  const svgH = 70 + rows * 90;
  let nodes = [];

  // Core switch
  nodes.push(`<rect x="${svgW / 2 - 50}" y="12" width="100" height="28" rx="8" fill="#D6EEF2" stroke="#0F7B8C" stroke-width="1.5"/>
    <text x="${svgW / 2}" y="30" text-anchor="middle" fill="#0F7B8C" font-size="10" font-weight="600">${core.name}</text>`);

  accessSwitches.forEach((access, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const cx = 30 + col * (svgW / cols);
    const cy = 70 + row * 90;
    const coreY = 40;
    const coreX = svgW / 2;
    const midX = coreX + (cx - coreX) * 0.5;

    // Line from core to access switch
    nodes.push(`<path d="M ${coreX} ${coreY} L ${midX} ${coreY} L ${midX} ${cy - 18} L ${cx} ${cy - 18}" fill="none" stroke="#0F7B8C" stroke-width="1.5" opacity="0.4"/>`);

    // Access switch box
    const used = networkPortsUsed(access.id);
    const pct = access.downlink_ports > 0 ? Math.round((used / access.downlink_ports) * 100) : 0;
    const bx = cx - 48;
    const by = cy - 16;
    let fill = "#DBF0E8";
    let stroke = "#26825C";
    if (pct >= 100) { fill = "#F5DFDB"; stroke = "#C13A2B"; }
    else if (pct > 80) { fill = "#F8EDD6"; stroke = "#D68A22"; }

    nodes.push(`<rect x="${bx}" y="${by}" width="96" height="28" rx="6" fill="${fill}" stroke="${stroke}" stroke-width="1.5"/>
      <text x="${cx}" y="${by + 12}" text-anchor="middle" fill="${stroke}" font-size="8" font-weight="600">${access.id}</text>
      <text x="${cx}" y="${by + 22}" text-anchor="middle" fill="#6B7B84" font-size="7" font-family="JetBrains Mono,monospace">${used}/${access.downlink_ports} 端口</text>`);

    // Connected cabinets
    const cabinets = access.connected_cabinet_ids.slice(0, 4);
    cabinets.forEach((cabId, ci) => {
      const cabCx = cx + (ci - (cabinets.length - 1) / 2) * 40;
      const cabCy = cy + 38;
      const cab = state.cabinets.find((c) => c.id === cabId);
      const cabUsed = cab ? cabinetPowerUsed(cab) : 0;
      const cabPct = cab && cab.rated_power_w > 0 ? Math.round((cabUsed / cab.rated_power_w) * 100) : 0;
      let cbFill = "#DBF0E8";
      let cbStroke = "#26825C";
      if (cabPct > 85) { cbFill = "#F5DFDB"; cbStroke = "#C13A2B"; }
      else if (cabPct > 65) { cbFill = "#F8EDD6"; cbStroke = "#D68A22"; }

      nodes.push(`<line x1="${cx}" y1="${by + 28}" x2="${cabCx}" y2="${cabCy}" stroke="#D6D3CC" stroke-width="1" stroke-dasharray="3 2"/>
        <rect x="${cabCx - 16}" y="${cabCy}" width="32" height="18" rx="3" fill="${cbFill}" stroke="${cbStroke}" stroke-width="1"/>
        <text x="${cabCx}" y="${cabCy + 8}" text-anchor="middle" font-size="7" fill="#1A232E" font-weight="600">${cabId}</text>
        <text x="${cabCx}" y="${cabCy + 15}" text-anchor="middle" font-size="6" fill="#6B7B84" font-family="JetBrains Mono,monospace">${cabPct}%</text>`);
    });

    // Uplink label
    nodes.push(`<text x="${cx}" y="${by - 4}" text-anchor="middle" fill="#6B7B84" font-size="6" font-family="JetBrains Mono,monospace">${access.uplink}</text>`);
  });

  return `<svg viewBox="0 0 ${svgW} ${svgH}" style="width:100%;max-width:${svgW}px;display:block;margin:0 auto;" xmlns="http://www.w3.org/2000/svg">
    ${nodes.join("\n    ")}
  </svg>`;
}

function renderPortGrid(used, total) {
  const cols = 8;
  const rows = Math.ceil(total / cols);
  let html = "";
  for (let r = 0; r < rows; r++) {
    html += `<div style="display:flex;gap:2px;margin-bottom:2px;">`;
    for (let c = 0; c < cols; c++) {
      const idx = r * cols + c;
      if (idx >= total) break;
      const isUsed = idx < used;
      html += `<div style="width:10px;height:10px;border-radius:2px;${isUsed ? "background:var(--fiber);" : "background:var(--line-faint);border:1px solid var(--line-light);"};"></div>`;
    }
    html += `</div>`;
  }
  return html;
}

/* ========== Servers / Recommendation ========== */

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
  const serverCabinets = state.cabinets.filter((c) => c.role !== "network");
  const hasRecommendation = !!state.recommendation;
  const hasPrecheck = !!state.precheck;

  app.innerHTML = `
    <section class="grid">
      <!-- Step Indicator -->
      <article class="panel span-12" style="padding:12px 18px;">
        <div style="display:grid;grid-template-columns: 1fr auto 1fr auto 1fr;gap:8px;align-items:center;">
          <div style="text-align:center;">
            <div style="display:inline-flex;width:28px;height:28px;border-radius:50%;background:var(--ink);color:#fff;align-items:center;justify-content:center;font-size:13px;font-weight:700;">1</div>
            <div style="font-size:11px;font-weight:600;margin-top:4px;color:var(--ink);">参数输入</div>
          </div>
          <div style="height:2px;width:40px;background:${hasRecommendation ? "var(--ok)" : "var(--line)"};border-radius:1px;"></div>
          <div style="text-align:center;">
            <div style="display:inline-flex;width:28px;height:28px;border-radius:50%;background:${hasRecommendation ? "var(--ok)" : "var(--line)"};color:${hasRecommendation ? "#fff" : "var(--muted)"};align-items:center;justify-content:center;font-size:13px;font-weight:700;">2</div>
            <div style="font-size:11px;font-weight:600;margin-top:4px;color:${hasRecommendation ? "var(--ok)" : "var(--muted)"};">推荐位置</div>
          </div>
          <div style="height:2px;width:40px;background:${hasRecommendation ? "var(--ok)" : "var(--line)"};border-radius:1px;"></div>
          <div style="text-align:center;">
            <div style="display:inline-flex;width:28px;height:28px;border-radius:50%;background:${state.view === "deploy" ? "var(--fiber)" : "var(--line)"};color:${state.view === "deploy" ? "#fff" : "var(--muted)"};align-items:center;justify-content:center;font-size:13px;font-weight:700;">3</div>
            <div style="font-size:11px;font-weight:600;margin-top:4px;color:${state.view === "deploy" ? "var(--fiber)" : "var(--muted)"};">部署执行</div>
          </div>
        </div>
      </article>

      <!-- Step 1: Input -->
      <article class="panel span-12">
        <h2>📋 步骤 1 · 参数输入</h2>
        <form id="precheck-form">
          <div class="form-grid">
            <div class="form-section-title">基本信息</div>
            <div class="field"><label>服务器 ID</label><input name="id" value="SRV-NEW-01" placeholder="自定义标识"></div>
            <div class="field"><label>数量</label><input name="count" type="number" value="1" min="1"></div>

            <div class="form-section-title">放置目标（仅预检时使用）</div>
            <div class="field"><label>目标机柜</label><select name="cabinet_id" id="cabinet-select">${serverCabinets.map((cab) => `<option value="${cab.id}">${cab.id} (${cab.role})</option>`).join("")}</select></div>
            <div class="field"><label>目标层位</label><select name="layer_id" id="layer-select">${layerOptions(serverCabinets[0].id)}</select></div>

            <div class="form-section-title">规格参数</div>
            <div class="field"><label>U 位</label><input name="u_size" type="number" value="2" min="1" max="42"></div>
            <div class="field"><label>功耗 (W)</label><input name="power_w" type="number" value="600" min="0" step="100"></div>
            <div class="field"><label>重量 (KG)</label><input name="weight_kg" type="number" value="18" min="0" step="1"></div>
            <div class="field"><label>网口数</label><input name="network_ports" type="number" value="1" min="0" max="48"></div>
          </div>
          <div class="actions">
            <button class="button" type="submit" name="mode" value="recommend" id="btn-recommend">🤖 Agent 推荐位置</button>
            <button class="button secondary" type="submit" name="mode" value="precheck" id="btn-precheck">仅预检当前位置</button>
          </div>
        </form>
      </article>

      <!-- Step 2: Results (side by side) -->
      <article class="panel span-7">
        <h2>🎯 步骤 2 · 推荐位置</h2>
        <div class="result" id="recommendation-result">
          ${state.recommendation ? renderRecommendation(state.recommendation) : `<div class="empty">输入服务器参数后，点击「Agent 推荐位置」自动分析最佳机柜与层位</div>`}
        </div>
      </article>

      <article class="panel span-5">
        <h2>🔍 当前位置预检</h2>
        <div class="result" id="precheck-result">
          ${state.precheck ? renderPrecheck(state.precheck) : `<div class="empty">选择机柜和层位后，点击「仅预检当前位置」验证约束</div>`}
        </div>
      </article>
    </section>
  `;

  document.querySelector("#cabinet-select").addEventListener("change", (e) => {
    document.querySelector("#layer-select").innerHTML = layerOptions(e.target.value);
  });

  document.querySelector("#precheck-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const mode = e.submitter?.value || "recommend";
    const btn = mode === "recommend" ? document.querySelector("#btn-recommend") : document.querySelector("#btn-precheck");
    btn.classList.add("loading");

    try {
      if (mode === "recommend") {
        state.recommendation = await api("/api/agent/recommend-placement", {
          method: "POST",
          body: JSON.stringify(recommendationPayloadFromForm(e.target)),
        });
        toast("推荐位置已更新", "success");
      } else {
        state.precheck = await api("/api/deploy/precheck", {
          method: "POST",
          body: JSON.stringify({ servers: [serverPayloadFromForm(e.target)] }),
        });
        toast("预检完成", "info");
      }
      renderServers();
    } catch (err) {
      toast(`请求失败: ${err.message}`, "error", 5000);
    } finally {
      btn.classList.remove("loading");
    }
  });
}

function renderPrecheck(result) {
  return `
    <div class="node ${result.allowed ? "ok" : "danger"}" style="min-height:auto;padding:10px 14px;">
      <strong>${result.allowed ? "✅ 允许部署" : "🚫 阻断部署"}</strong>
      <small style="margin:0;">${result.blockers.length} 项阻断 · ${result.warnings.length} 项警示</small>
    </div>
    ${renderAlertList([...result.blockers, ...result.warnings])}
  `;
}

function renderRecommendation(result) {
  if (!result.items.length) {
    return `<div class="alert blocker"><strong>NO_POSITION</strong><div>当前输入参数下没有可用层位。建议降低 U 位、功耗或重量后重试。</div></div>`;
  }

  const itemsHtml = result.items.map((item, index) => {
    const isTop = index === 0;
    return `
      <div class="rec-card ${isTop ? "top" : ""}">
        <span class="rec-rank">#${index + 1}</span>
        <div class="rec-meta">
          <strong>${item.cabinet_id}</strong>
          <small>${item.layer_id} · ${item.cabinet_role}</small>
        </div>
        <div class="rec-specs">
          剩余 ${item.remaining_u_after}U · ${item.power_margin_w}W · ${item.weight_margin_kg}KG
        </div>
        <div class="rec-tags" style="display:flex;flex-direction:column;align-items:flex-end;gap:4px;">
          ${isTop ? `<span class="rec-tag ok">优先推荐</span>` : ""}
          ${item.warnings.length ? `<span class="rec-tag warning">⚠ ${item.warnings.length}</span>` : ""}
          <button class="button secondary" data-adopt-index="${index}" style="min-height:30px;font-size:12px;padding:0 10px;">采用</button>
        </div>
      </div>
    `;
  }).join("");

  return `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
      <span style="font-size:13px;font-weight:600;">共 ${result.items.length} 个推荐</span>
      <span style="font-size:11px;color:var(--muted);font-family:var(--font-mono);">忽略: ${result.ignored_constraints.join(" · ")}</span>
    </div>
    <div style="display:grid;gap:6px;">
      ${itemsHtml}
    </div>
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
      placement: { cabinet_id: item.cabinet_id, layer_id: item.layer_id },
    }),
  });
  toast(`已采纳 #${index + 1} · 批次已创建`, "success");
  await refresh();
  state.view = "deploy";
  document.querySelectorAll(".nav-item").forEach((entry) => {
    entry.classList.toggle("active", entry.dataset.view === "deploy");
  });
  render();
}

/* ========== Deploy / Batches ========== */

const batchViewState = { mode: "table" };

function renderDeploy() {
  app.innerHTML = `
    <section class="grid">
      <article class="panel span-5">
        <h2>创建部署批次</h2>
        <form id="batch-form">
          <div class="form-grid">
            <div class="form-section-title">批次信息</div>
            <div class="field"><label>批次名称</label><input name="name" value="前端批次" placeholder="可辨识的名称"></div>
            <div class="field"><label>批大小</label><input name="batch_size" type="number" value="1" min="1"></div>
            <div class="field"><label>确认警示</label><select name="confirm_warnings"><option value="true">是，继续部署</option><option value="false">否，遇警阻断</option></select></div>

            <div class="form-section-title">目标服务器</div>
            <div class="field"><label>服务器 ID</label><input name="id" value="SRV-UI-01"></div>
            <div class="field"><label>目标机柜</label><input name="cabinet_id" value="CAB-14" placeholder="如 CAB-14"></div>
            <div class="field"><label>目标层位</label><input name="layer_id" value="CAB-14-L02" placeholder="如 CAB-14-L02"></div>

            <div class="form-section-title">规格</div>
            <div class="field"><label>U 位</label><input name="u_size" type="number" value="2"></div>
            <div class="field"><label>功耗 (W)</label><input name="power_w" type="number" value="500"></div>
            <div class="field"><label>重量 (KG)</label><input name="weight_kg" type="number" value="10"></div>
            <div class="field"><label>网口数</label><input name="network_ports" type="number" value="1"></div>
          </div>
          <div class="actions">
            <button class="button" type="submit" id="btn-create-batch">创建批次</button>
          </div>
        </form>
      </article>

      <article class="panel span-7">
        <h2 style="display:flex;align-items:center;justify-content:space-between;">
          <span>批次队列</span>
          <span style="display:flex;gap:4px;font-weight:400;">
            <button class="button secondary" data-batch-view="table" style="min-height:28px;font-size:11px;padding:0 10px;${batchViewState.mode === "table" ? "background:var(--ink);color:#fff;border-color:var(--ink);" : ""}">📋 表格</button>
            <button class="button secondary" data-batch-view="timeline" style="min-height:28px;font-size:11px;padding:0 10px;${batchViewState.mode === "timeline" ? "background:var(--fiber);color:#fff;border-color:var(--fiber);" : ""}">📅 时间线</button>
          </span>
        </h2>
        ${batchViewState.mode === "timeline" ? renderBatchesTimeline() : renderBatches()}
      </article>
    </section>
  `;

  document.querySelector("#batch-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.target;
    const data = new FormData(form);
    const btn = document.querySelector("#btn-create-batch");
    btn.classList.add("loading");

    try {
      await api("/api/deploy/batch", {
        method: "POST",
        body: JSON.stringify({
          name: data.get("name"),
          batch_size: Number(data.get("batch_size")),
          confirm_warnings: data.get("confirm_warnings") === "true",
          servers: [serverPayloadFromForm(form)],
        }),
      });
      toast("批次已创建", "success");
      await refresh();
      renderDeploy();
    } catch (err) {
      toast(`创建失败: ${err.message}`, "error", 5000);
    } finally {
      btn.classList.remove("loading");
    }
  });

  document.querySelectorAll("[data-batch-action]").forEach((button) => {
    button.addEventListener("click", async () => {
      const id = button.dataset.batchId;
      const action = button.dataset.batchAction;
      const path = action === "poll" ? `/api/deploy/batches/${id}/poll` : `/api/deploy/batches/${id}/action`;
      const body = action === "poll" ? undefined : JSON.stringify({ action });
      button.classList.add("loading");
      try {
        await api(path, { method: "POST", body });
        toast(`批次 ${action === "resume" ? "已继续" : action === "cancel" ? "已终止" : "已轮询"}`, "info");
        await refresh();
        renderDeploy();
      } catch (err) {
        toast(`操作失败: ${err.message}`, "error", 5000);
      } finally {
        button.classList.remove("loading");
      }
    });
  });

  document.querySelectorAll("[data-batch-view]").forEach((button) => {
    button.addEventListener("click", () => {
      batchViewState.mode = button.dataset.batchView;
      renderDeploy();
    });
  });
}

function renderBatchesTimeline() {
  if (!state.batches.length) {
    return `<div class="empty">暂无部署批次</div>`;
  }

  return `
    <div style="position:relative;padding-left:28px;">
      <!-- Vertical timeline line -->
      <div style="position:absolute;left:12px;top:8px;bottom:8px;width:2px;background:var(--line-light);border-radius:1px;"></div>
      ${state.batches.map((batch) => {
        const items = batch.items || [];
        const done = items.filter((i) => i.status === "completed" || i.status === "done").length;
        const failed = items.filter((i) => i.status === "failed").length;
        const pct = items.length > 0 ? Math.round((done / items.length) * 100) : 0;

        let dotColor = "var(--line)";
        let statusBg = "var(--paper-warm)";
        let statusColor = "var(--muted)";
        if (batch.status === "completed") { dotColor = "var(--ok)"; statusBg = "var(--ok-light)"; statusColor = "var(--ok)"; }
        else if (batch.status === "running") { dotColor = "var(--fiber)"; statusBg = "var(--fiber-light)"; statusColor = "var(--fiber)"; }
        else if (batch.status === "failed") { dotColor = "var(--danger)"; statusBg = "var(--danger-light)"; statusColor = "var(--danger)"; }
        else if (batch.status === "paused") { dotColor = "var(--amber)"; statusBg = "var(--amber-light)"; statusColor = "var(--amber)"; }

        return `
          <div style="position:relative;padding-bottom:16px;">
            <!-- Timeline dot -->
            <div style="position:absolute;left:-22px;top:6px;width:12px;height:12px;border-radius:50%;background:${dotColor};border:2px solid var(--panel);"></div>
            <!-- Card -->
            <div style="border:1px solid var(--line);border-radius:var(--r-lg);padding:14px;background:var(--panel);">
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
                <div>
                  <strong style="font-size:14px;">${batch.name}</strong>
                  <span style="display:inline-block;margin-left:8px;padding:1px 8px;border-radius:4px;font-size:11px;font-weight:600;background:${statusBg};color:${statusColor};">${batch.status}</span>
                </div>
                <span class="caption">${batch.id}</span>
              </div>
              <!-- Progress -->
              <div class="batch-progress" style="margin-bottom:6px;">
                <div class="batch-progress-track">
                  <div class="batch-progress-fill ${failed > 0 ? "failed" : batch.status === "running" ? "running" : ""}" style="width:${pct}%"></div>
                </div>
                <span style="font-family:var(--font-mono);font-size:12px;white-space:nowrap;">${done}/${items.length}</span>
              </div>
              <!-- Status dots mini -->
              <div style="display:flex;justify-content:space-between;align-items:center;">
                <div class="batch-status-dots">
                  ${items.map((item) => {
                    const cls = item.status === "completed" || item.status === "done" ? "done"
                      : item.status === "failed" ? "failed"
                      : item.status === "running" ? "running" : "pending";
                    return `<div class="batch-dot ${cls}"></div>`;
                  }).join("")}
                </div>
                <div style="display:flex;gap:4px;">
                  <button class="button secondary" data-batch-id="${batch.id}" data-batch-action="poll" style="min-height:28px;font-size:11px;padding:0 10px;">轮询</button>
                  <button class="button secondary" data-batch-id="${batch.id}" data-batch-action="${batch.status === "paused" ? "resume" : "cancel"}" style="min-height:28px;font-size:11px;padding:0 10px;">
                    ${batch.status === "paused" ? "继续" : "终止"}
                  </button>
                </div>
              </div>
              ${failed > 0 ? `<div style="margin-top:6px;font-size:11px;color:var(--danger);">⚠ ${failed} 个条目失败</div>` : ""}
            </div>
          </div>
        `;
      }).join("")}
    </div>
  `;
}

function renderBatches() {
  if (!state.batches.length) {
    return `<div class="empty">暂无部署批次 · 在推荐页面采用推荐位置即可生成批次</div>`;
  }

  return `
    <table class="table">
      <thead><tr><th>批次</th><th>状态</th><th>条目</th><th>进度</th><th>操作</th></tr></thead>
      <tbody>
        ${state.batches.map((batch) => {
          const items = batch.items || [];
          const done = items.filter((i) => i.status === "completed" || i.status === "done").length;
          const failed = items.filter((i) => i.status === "failed").length;
          const pct = items.length > 0 ? Math.round((done / items.length) * 100) : 0;
          const progressCls = failed > 0 ? "failed" : batch.status === "running" ? "running" : "";

          return `
            <tr>
              <td>
                <strong style="font-size:13px;">${batch.name}</strong>
                <br><span class="caption">${batch.id}</span>
              </td>
              <td>
                <span style="display:inline-flex;align-items:center;gap:4px;padding:2px 8px;border-radius:4px;font-size:12px;font-weight:600;
                  ${batch.status === "completed" ? "background:var(--ok-light);color:var(--ok);" : ""}
                  ${batch.status === "running" ? "background:var(--fiber-light);color:var(--fiber);" : ""}
                  ${batch.status === "failed" ? "background:var(--danger-light);color:var(--danger);" : ""}
                  ${batch.status === "pending" ? "background:var(--paper-warm);color:var(--muted);" : ""}
                  ${batch.status === "paused" ? "background:var(--amber-light);color:var(--amber);" : ""}
                ">${batch.status}</span>
              </td>
              <td style="font-family:var(--font-mono);font-size:12px;">
                ${items.map((item) => `${item.id}:${item.status}`).join("<br>")}
              </td>
              <td style="min-width:120px;">
                <div class="batch-progress">
                  <div class="batch-progress-track">
                    <div class="batch-progress-fill ${progressCls}" style="width:${pct}%"></div>
                  </div>
                  <span style="font-family:var(--font-mono);font-size:12px;white-space:nowrap;">${done}/${items.length}</span>
                </div>
                <div class="batch-status-dots" style="margin-top:4px;">
                  ${items.map((item) => {
                    const cls = item.status === "completed" || item.status === "done" ? "done"
                      : item.status === "failed" ? "failed"
                      : item.status === "running" ? "running" : "pending";
                    return `<div class="batch-dot ${cls}"></div>`;
                  }).join("")}
                </div>
              </td>
              <td>
                <div class="actions" style="margin:0;">
                  <button class="button secondary" data-batch-id="${batch.id}" data-batch-action="poll" style="min-height:30px;font-size:12px;padding:0 10px;">轮询</button>
                  <button class="button secondary" data-batch-id="${batch.id}" data-batch-action="${batch.status === "paused" ? "resume" : "cancel"}" style="min-height:30px;font-size:12px;padding:0 10px;">
                    ${batch.status === "paused" ? "继续" : "终止"}
                  </button>
                </div>
              </td>
            </tr>
          `;
        }).join("")}
      </tbody>
    </table>
  `;
}

/* ========== Alerts ========== */

const alertFilters = { severity: "all", type: "all" };

function renderAlerts() {
  const fromPrecheck = state.precheck ? [...state.precheck.blockers, ...state.precheck.warnings] : [];
  const allItems = [...fromPrecheck, ...state.warnings];

  // Apply filters
  let filtered = allItems;
  if (alertFilters.severity !== "all") {
    filtered = filtered.filter((a) => a.severity === alertFilters.severity);
  }
  if (alertFilters.type !== "all") {
    filtered = filtered.filter((a) => {
      const id = (a.target_id || "").toLowerCase();
      if (alertFilters.type === "cabinet") return id.startsWith("cab-");
      if (alertFilters.type === "switch") return id.startsWith("asw-") || id.startsWith("core-");
      if (alertFilters.type === "branch") return id.startsWith("pbr-");
      if (alertFilters.type === "server") return id.startsWith("srv-");
      return true;
    });
  }

  const blockers = filtered.filter((a) => a.severity === "blocker");
  const warnings = filtered.filter((a) => a.severity !== "blocker");

  app.innerHTML = `
    <section class="grid">
      <article class="panel span-12">
        <h2>
          <span>警示与阻断</span>
          <small style="display:flex;gap:12px;font-weight:400;font-size:12px;">
            <span>总数 <strong>${allItems.length}</strong></span>
            <span style="color:var(--danger);font-weight:700;">${allItems.filter((a) => a.severity === "blocker").length} 阻断</span>
            <span style="color:var(--amber);font-weight:700;">${allItems.filter((a) => a.severity !== "blocker").length} 警示</span>
          </small>
        </h2>

        <!-- Filter Bar -->
        <div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:14px;padding:10px 0;border-bottom:1px solid var(--line-faint);">
          <div style="display:flex;align-items:center;gap:6px;">
            <span style="font-size:11px;font-weight:600;color:var(--muted);">级别</span>
            <select id="filter-severity" style="min-height:30px;border:1px solid var(--line);border-radius:var(--r-md);padding:0 8px;font-size:12px;background:var(--panel);">
              <option value="all" ${alertFilters.severity === "all" ? "selected" : ""}>全部</option>
              <option value="blocker" ${alertFilters.severity === "blocker" ? "selected" : ""}>阻断</option>
              <option value="warning" ${alertFilters.severity === "warning" ? "selected" : ""}>警示</option>
            </select>
          </div>
          <div style="display:flex;align-items:center;gap:6px;">
            <span style="font-size:11px;font-weight:600;color:var(--muted);">对象</span>
            <select id="filter-type" style="min-height:30px;border:1px solid var(--line);border-radius:var(--r-md);padding:0 8px;font-size:12px;background:var(--panel);">
              <option value="all" ${alertFilters.type === "all" ? "selected" : ""}>全部</option>
              <option value="cabinet" ${alertFilters.type === "cabinet" ? "selected" : ""}>机柜</option>
              <option value="switch" ${alertFilters.type === "switch" ? "selected" : ""}>交换机</option>
              <option value="branch" ${alertFilters.type === "branch" ? "selected" : ""}>支路</option>
              <option value="server" ${alertFilters.type === "server" ? "selected" : ""}>服务器</option>
            </select>
          </div>
          <span style="flex:1;"></span>
          <span style="font-size:11px;color:var(--muted);font-family:var(--font-mono);">显示 ${filtered.length} / ${allItems.length} 条</span>
        </div>

        ${filtered.length === 0
          ? `<div class="empty">🎉 无匹配的警示与阻断</div>`
          : `
            ${blockers.length > 0 ? `
              <div style="margin-bottom:12px;">
                <div style="font-size:11px;font-weight:700;color:var(--danger);text-transform:uppercase;letter-spacing:0.04em;margin-bottom:6px;">🔴 阻断项 (${blockers.length})</div>
                ${renderAlertList(blockers)}
              </div>
            ` : ""}
            ${warnings.length > 0 ? `
              <div>
                <div style="font-size:11px;font-weight:700;color:var(--amber);text-transform:uppercase;letter-spacing:0.04em;margin-bottom:6px;">🟡 警示项 (${warnings.length})</div>
                ${renderAlertList(warnings)}
              </div>
            ` : ""}
          `}
      </article>
    </section>
  `;

  // Bind filter change events
  document.querySelector("#filter-severity").addEventListener("change", (e) => {
    alertFilters.severity = e.target.value;
    renderAlerts();
  });
  document.querySelector("#filter-type").addEventListener("change", (e) => {
    alertFilters.type = e.target.value;
    renderAlerts();
  });
}

/* ========== Shared Components ========== */

function renderAlertList(items) {
  if (!items.length) return `<div class="empty">无警示</div>`;
  return items
    .map(
      (item) => `
    <div class="alert ${item.severity === "blocker" ? "blocker" : ""}">
      <strong>${item.code}</strong>
      <div>${item.message}</div>
      <small>${item.target_id}</small>
    </div>
  `
    )
    .join("");
}

/* ========== Cabinet Detail Modal ========== */

function closeModal() {
  const overlay = document.querySelector(".modal-overlay");
  if (overlay) overlay.remove();
}

function showCabinetModal(cabinetId) {
  const cab = state.cabinets.find((c) => c.id === cabinetId);
  if (!cab) return;

  const serversInCab = state.servers.filter((s) => s.cabinet_id === cabinetId);
  const powerUsed = serversInCab.reduce((t, s) => t + Number(s.power_w || 0), 0);
  const weightUsed = serversInCab.reduce((t, s) => t + Number(s.weight_kg || 0), 0);
  const portsUsed = serversInCab.reduce((t, s) => t + Number(s.network_ports || 0), 0);
  const uUsed = serversInCab.reduce((t, s) => t + Number(s.u_size || 0), 0);
  const totalU = cab.total_u || 42;

  // Layer occupancy
  const layers = cab.layers || [];
  const layerHtml = layers.map((layer) => {
    const serverOnLayer = serversInCab.find((s) => s.layer_id === layer.id);
    const isOccupied = !!serverOnLayer;
    const pct = totalU > 0 ? (1 / totalU) * 100 : 2;
    return `
      <div class="modal-layer-bar">
        <span style="font-weight:600;width:80px;font-size:11px;">${layer.id}</span>
        <div class="modal-layer-track">
          <div class="modal-layer-fill ${isOccupied ? "occupied" : ""}" style="width:${pct}%"></div>
        </div>
        ${isOccupied
          ? `<span class="modal-layer-occupied" style="color:var(--copper);">${serverOnLayer.id}</span>`
          : `<span class="modal-layer-empty">空闲</span>`
        }
      </div>
    `;
  }).join("");

  const powerPct = cab.rated_power_w > 0 ? Math.round((powerUsed / cab.rated_power_w) * 100) : 0;
  const weightPct = cab.rated_weight_kg > 0 ? Math.round((weightUsed / cab.rated_weight_kg) * 100) : 0;

  const overlay = document.createElement("div");
  overlay.className = "modal-overlay";
  overlay.innerHTML = `
    <div class="modal-content">
      <div class="modal-header">
        <h2>${cab.id} · ${cab.role} 机柜</h2>
        <button class="modal-close" id="modal-close-btn">✕</button>
      </div>
      <div class="modal-body">
        <div class="modal-section">
          <div class="modal-section-title">概览</div>
          <div class="modal-row"><span class="label">类型</span><span class="value">${cab.role}</span></div>
          <div class="modal-row"><span class="label">所属支路</span><span class="value" style="font-family:var(--font-mono);">${cab.power_branch_id}</span></div>
          <div class="modal-row"><span class="label">服务器数量</span><span class="value">${serversInCab.length} 台</span></div>
        </div>

        <div class="modal-section">
          <div class="modal-section-title">功耗</div>
          <div class="modal-row"><span class="label">当前功耗</span><span class="value">${kw(powerUsed)} / ${kw(cab.rated_power_w)}</span></div>
          <div class="modal-row"><span class="label">负载率</span><span class="value">${powerPct}%</span></div>
        </div>

        <div class="modal-section">
          <div class="modal-section-title">承重</div>
          <div class="modal-row"><span class="label">当前重量</span><span class="value">${weightUsed}KG / ${cab.rated_weight_kg || "—"}KG</span></div>
          ${cab.rated_weight_kg ? `<div class="modal-row"><span class="label">负载率</span><span class="value">${weightPct}%</span></div>` : ""}
        </div>

        <div class="modal-section">
          <div class="modal-section-title">U 位占用</div>
          <div class="modal-row"><span class="label">使用 / 总量</span><span class="value">${uUsed}U / ${totalU}U</span></div>
          <div class="modal-row"><span class="label">剩余 U 位</span><span class="value">${totalU - uUsed}U</span></div>
        </div>

        <div class="modal-section">
          <div class="modal-section-title">层位详情</div>
          ${layerHtml}
        </div>

        ${cab.network_access_switch_id ? `
        <div class="modal-section">
          <div class="modal-section-title">网络</div>
          <div class="modal-row"><span class="label">接入交换机</span><span class="value" style="font-family:var(--font-mono);">${cab.network_access_switch_id}</span></div>
          <div class="modal-row"><span class="label">端口占用</span><span class="value">${portsUsed}</span></div>
        </div>
        ` : ""}
      </div>
    </div>
  `;

  overlay.addEventListener("click", closeModal);
  document.body.appendChild(overlay);

  // Fix: add event listeners instead of onclick attributes (module scope issue)
  const content = overlay.querySelector(".modal-content");
  if (content) content.addEventListener("click", (e) => e.stopPropagation());
  const closeBtn = overlay.querySelector("#modal-close-btn");
  if (closeBtn) closeBtn.addEventListener("click", closeModal);
}

/* ========== Render ========== */

function render(skipAnimation = false) {
  title.textContent = titles[state.view];
  statusPills();

  // Re-trigger page-enter animation by removing and re-adding the workspace
  if (!skipAnimation) {
    app.style.animation = "none";
    void app.offsetHeight; // Force reflow
    app.style.animation = "";
  }

  try {
    if (state.view === "dashboard") renderDashboard();
    else if (state.view === "power") renderPower();
    else if (state.view === "network") renderNetwork();
    else if (state.view === "servers") renderServers();
    else if (state.view === "deploy") renderDeploy();
    else if (state.view === "alerts") renderAlerts();
    else {
      app.innerHTML = `<div class="empty">未知视图: ${state.view}</div>`;
      return;
    }
  } catch (err) {
    console.error(`[render] ${state.view} crashed:`, err);
    app.innerHTML = `<div class="alert blocker"><strong>RENDER_ERROR</strong><div>${state.view} 视图渲染异常: ${err.message}<br><small>请打开浏览器控制台查看详细错误 (F12)</small></div></div>`;
    return;
  }

  // Manage auto-poll lifecycle
  const hasActive = state.batches.some((b) => b.status === "running" || b.status === "pending" || b.status === "paused");
  if (state.view === "deploy" || state.view === "dashboard" || hasActive) {
    startAutoPoll();
  } else {
    stopAutoPoll();
  }
}

/* ========== Data Refresh ========== */

async function refresh() {
  showLoading();
  try {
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
  } catch (error) {
    hideLoading();
    app.innerHTML = `<div class="alert blocker"><strong>LOAD_FAILED</strong><div>${error.message} · 请确认后端服务已启动</div></div>`;
    toast(`数据加载失败: ${error.message}`, "error", 5000);
    throw error; // Re-throw so boot .catch handles it
  }
}

/* ========== Auto Poll ========== */

function startAutoPoll() {
  stopAutoPoll();
  state.pollTimer = setInterval(async () => {
    // Only auto-poll if on deploy view or if there are active batches
    const hasActive = state.batches.some((b) => b.status === "running" || b.status === "pending" || b.status === "paused");
    if (!hasActive && state.view !== "deploy") {
      // If no active batches, stop polling
      stopAutoPoll();
      return;
    }
    try {
      const [batches, warnings] = await Promise.all([
        api("/api/deploy/batches"),
        api("/api/warnings"),
      ]);
      state.batches = batches.items;
      state.warnings = warnings.items;
      // Re-render current view without full page animation
      render(true);
    } catch (_) {
      // Silently fail on poll
    }
  }, 5000);
}

function stopAutoPoll() {
  if (state.pollTimer) {
    clearInterval(state.pollTimer);
    state.pollTimer = null;
  }
}

/* ========== Keyboard Shortcuts ========== */

const keyViewMap = {
  "1": "dashboard", "2": "power", "3": "network",
  "4": "servers", "5": "deploy", "6": "alerts",
};

document.addEventListener("keydown", (event) => {
  if (!state.keyboardEnabled) return;
  // Don't trigger if user is typing in an input
  if (event.target.tagName === "INPUT" || event.target.tagName === "SELECT" || event.target.tagName === "TEXTAREA") return;

  const view = keyViewMap[event.key];
  if (view && view !== state.view) {
    event.preventDefault();
    document.querySelectorAll(".nav-item").forEach((item) => item.classList.remove("active"));
    const target = document.querySelector(`.nav-item[data-view="${view}"]`);
    if (target) {
      target.classList.add("active");
      state.view = view;
      render();
      toast(`切换到「${titles[view]}」`, "info", 1200);
    }
  }
});

/* ========== Navigation ========== */

document.querySelectorAll(".nav-item").forEach((button) => {
  button.addEventListener("click", () => {
    document.querySelectorAll(".nav-item").forEach((item) => item.classList.remove("active"));
    button.classList.add("active");
    state.view = button.dataset.view;
    render();
  });
});

document.addEventListener("click", async (event) => {
  // Batch adopt
  const adoptBtn = event.target.closest("[data-adopt-index]");
  if (adoptBtn) {
    const idx = Number(adoptBtn.dataset.adoptIndex);
    adoptBtn.classList.add("loading");
    try {
      await adoptRecommendation(idx);
    } catch (err) {
      toast(`采纳失败: ${err.message}`, "error", 5000);
      adoptBtn.classList.remove("loading");
    }
    return;
  }

  // Cabinet detail modal
  const cabinetEl = event.target.closest("[data-cabinet-id]");
  if (cabinetEl) {
    showCabinetModal(cabinetEl.dataset.cabinetId);
    return;
  }
});

/* ========== Boot ========== */

refresh()
  .then(() => {
    render();
    initChatPanel();
  })
  .catch((error) => {
    hideLoading();
    app.innerHTML = `<div class="alert blocker"><strong>LOAD_FAILED</strong><div>${error.message} · 请确认后端服务已启动</div></div>`;
    toast("无法连接到后端服务", "error", 6000);
  });
