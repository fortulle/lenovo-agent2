import { emptyState, h, panel, showToast, sourceBadge, statusBadge } from "../components.js";
import { loadTopology, setRoute } from "../state.js";

function pathNode(node, index, total) {
  return h("div", { className: "path-segment" }, [
    h("article", { className: `path-node node-${node.type}` }, [
      h("div", { className: "path-node-head" }, [h("span", { text: node.type }), sourceBadge(node.source)]),
      h("strong", { text: node.label ?? node.id ?? "未知节点" }),
      h("code", { text: node.id ?? "UNKNOWN" }),
      Object.keys(node.details ?? {}).length ? h("small", { text: Object.entries(node.details).map(([key, value]) => `${key}: ${value}`).join(" · ") }) : null,
    ]),
    index < total - 1 ? h("span", { className: "path-link", "aria-hidden": "true" }) : null,
  ]);
}

function pathPanel(title, nodes, tone) {
  return panel(title, nodes?.length
    ? h("div", { className: `topology-path path-${tone}` }, nodes.map((node, index) => pathNode(node, index, nodes.length)))
    : emptyState("链路信息未接入", "系统保留未知节点，不会推测或补造实际连接。"), { kicker: tone === "power" ? "POWER PATH" : "NETWORK PATH" });
}

function deviceTopology(result) {
  const path = result.device;
  return h("div", { className: "topology-results" }, [
    h("section", { className: "topology-subject" }, [
      h("div", {}, [h("p", { className: "section-kicker", text: path.device.id }), h("h2", { text: path.device.hostname || path.device.id }), h("p", { text: `${path.rack?.id ?? "未知机柜"} / ${path.device.layer_id}` })]),
      h("div", { className: "intro-badges" }, [sourceBadge(path.device.data_source), statusBadge("冗余未核实", "warning")]),
    ]),
    h("section", { className: "topology-columns" }, [pathPanel("强电路径", path.power, "power"), pathPanel("网络路径", path.network, "network")]),
    h("p", { className: "redundancy-callout", text: "图纸存在多条配电分支，但当前数据不足以证明设备级 A/B 冗余，本系统不作冗余承诺。" }),
  ]);
}

function matchAggregate(result) {
  const query = result.query.toUpperCase();
  const power = result.power;
  const network = result.network;
  const racks = query.startsWith("CAB-") ? power.cabinets.filter((rack) => rack.id === query)
    : query.startsWith("JG") || query === "KT1" ? power.cabinets.filter((rack) => rack.source_id === query)
    : power.cabinets;
  const sources = query.startsWith("JG") || query === "KT1" ? power.power_sources.filter((source) => source.id === query) : power.power_sources;
  const switches = query.startsWith("ASW-") ? network.access_switches.filter((item) => item.id === query)
    : query.startsWith("CAB-") ? network.access_switches.filter((item) => item.connected_rack_ids.includes(query))
    : network.access_switches;
  return { racks, sources, switches };
}

function aggregateTopology(result) {
  const { racks, sources, switches } = matchAggregate(result);
  const powerBody = h("div", { className: "aggregate-map" }, [
    ...sources.map((source) => h("article", { className: "aggregate-node power-source-node" }, [sourceBadge(source.data_source), h("strong", { text: source.id }), h("span", { text: source.name }), h("code", { text: source.calculated_load_w === null ? "计算负载：未接入" : `图纸计算负载 ${(source.calculated_load_w / 1000).toFixed(0)} kW` })])),
    ...racks.map((rack) => h("button", { type: "button", className: "aggregate-node", onClick: () => setRoute("rack", rack.id) }, [h("strong", { text: rack.id }), h("span", { text: `${rack.source_id} · ${(rack.design_power_w / 1000).toFixed(0)} kW` })])),
  ]);
  const networkBody = h("div", { className: "aggregate-map" }, [
    h("article", { className: "aggregate-node core-node" }, [sourceBadge(network.core.data_source), h("strong", { text: network.core.id }), h("span", { text: network.core.name })]),
    ...switches.map((item) => h("article", { className: "aggregate-node network-node" }, [sourceBadge(item.data_source), h("strong", { text: item.id }), h("span", { text: `${item.uplink} → ${item.connected_rack_ids.join(" / ")}` })])),
  ]);
  return h("section", { className: "topology-columns" }, [panel("强电对象", powerBody, { kicker: "POWER OBJECTS" }), panel("弱电对象", networkBody, { kicker: "NETWORK OBJECTS" })]);
}

export function renderTopology(container, state) {
  const form = h("form", { className: "topology-search" }, [
    h("label", { className: "form-field" }, ["设备、机柜、电源或交换机", h("input", { name: "query", value: state.topologyResult?.query || state.route.id || "SRV-DEMO-10U", placeholder: "SRV-DEMO-10U / CAB-09 / JG1 / ASW-05" })]),
    h("button", { type: "submit", className: "primary-button", text: "查询链路" }),
  ]);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const query = new FormData(form).get("query");
    try { await loadTopology(query); }
    catch (error) { showToast(`${error.code ?? "TOPOLOGY_FAILED"} · ${error.message}`, "danger"); }
  });

  const collectorOffline = state.alarms.some((alarm) => alarm.status !== "resolved" && alarm.scenario === "collector_offline");
  const intro = h("section", { className: "view-intro" }, [
    h("div", {}, [h("p", { className: "section-kicker", text: "KNOWN LINKS ONLY" }), h("h2", { text: "强弱电链路证据" }), h("p", { text: "分别展示配电与网络路径。未知连接保持未知，所有节点显示数据来源。" })]),
    statusBadge(collectorOffline ? "采集离线 · 使用设计数据" : "设计链路可查", collectorOffline ? "warning" : "ok"),
  ]);
  const searchPanel = panel("查询对象", form, { kicker: "TRACE" });
  const result = state.topologyResult
    ? state.topologyResult.kind === "device" ? deviceTopology(state.topologyResult) : aggregateTopology(state.topologyResult)
    : emptyState("输入对象开始查询", "默认示例 SRV-DEMO-10U 包含完整的 PDU 与交换机端口链路。");
  container.replaceChildren(intro, searchPanel, result);
}
