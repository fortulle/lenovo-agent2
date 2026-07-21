import {
  detailList,
  formatPower,
  h,
  panel,
  progressBar,
  sourceBadge,
  statusBadge,
} from "../components.js";
import { loadDeviceTopology, setRoute } from "../state.js";

function deviceBlock(device) {
  return h("button", {
    type: "button",
    className: "device-block",
    style: { "--device-u": device.u_size },
    onClick: () => loadDeviceTopology(device.id),
    "aria-label": `查看服务器 ${device.hostname || device.id}`,
  }, [
    h("span", { className: "device-name", text: device.hostname || device.id }),
    h("span", { className: "device-meta", text: `${device.u_size}U · ${formatPower(device.rated_power_w)}` }),
  ]);
}

function rackLayer(layer) {
  const emptyU = Math.max(0, layer.usable_u - layer.used_u);
  return h("section", { className: "rack-layer", "data-layer-id": layer.id }, [
    h("div", { className: "u-axis" }, [
      h("strong", { text: `U${String(layer.end_u).padStart(2, "0")}` }),
      h("span", { text: layer.id }),
      h("strong", { text: `U${String(layer.start_u).padStart(2, "0")}` }),
    ]),
    h("div", { className: "layer-body" }, [
      h("div", { className: "layer-title" }, [
        h("span", { text: `${layer.id} · ${layer.capacity_u}U` }),
        h("span", { text: `可用余量 ${emptyU}U` }),
      ]),
      h("div", { className: "device-stack" }, [
        ...layer.devices.map(deviceBlock),
        emptyU ? h("div", { className: "u-empty", style: { "--empty-u": emptyU }, text: `空闲 ${emptyU}U` }) : null,
        h("div", { className: "u-reserve", style: { "--reserve-u": layer.reserve_u }, text: `预留 ${layer.reserve_u}U / 本层一次` }),
      ]),
    ]),
  ]);
}

function deviceDrawer(topology) {
  if (!topology) {
    return h("aside", { className: "device-drawer is-empty" }, [
      h("p", { className: "section-kicker", text: "SERVER DETAIL" }),
      h("h3", { text: "选择一台服务器" }),
      h("p", { text: "服务器信息、PDU 出线、交换机端口和业务归属将在这里显示。" }),
    ]);
  }
  const device = topology.device;
  const pdu = topology.power.find((node) => node.type === "pdu");
  const access = topology.network.find((node) => node.type === "access_switch");
  return h("aside", { className: "device-drawer" }, [
    h("div", { className: "drawer-head" }, [
      h("div", {}, [h("p", { className: "section-kicker", text: device.id }), h("h3", { text: device.hostname || device.id })]),
      sourceBadge(device.data_source),
    ]),
    detailList([
      ["资产编号", device.asset_id], ["设备型号", device.model], ["序列号", device.serial],
      ["机柜 / 层", `${device.rack_id} / ${device.layer_id}`], ["设备高度", device.u_size, "demo"],
      ["额定功率", formatPower(device.rated_power_w), "demo"], ["实时功率", device.real_power_w === null ? "未接入" : formatPower(device.real_power_w), device.real_power_w === null ? "unknown" : "telemetry"],
      ["重量", `${device.weight_kg} kg`], ["网络端口", device.network_ports], ["IP / VLAN", `${device.ip} / ${device.vlan}`],
      ["PDU 出线", pdu?.label], ["交换机端口", access ? `${access.id} / ${access.details.switch_port}` : null],
      ["承载业务", device.business], ["责任人", device.owner], ["运行状态", device.status],
    ]),
    h("div", { className: "drawer-actions" }, [
      h("button", { type: "button", className: "secondary-button", text: "查看链路", onClick: () => setRoute("topology", device.id) }),
      h("button", { type: "button", className: "secondary-button", text: "相关审计", onClick: () => setRoute("audit", device.id) }),
    ]),
    h("p", { className: "redundancy-note", text: `冗余状态：${topology.redundancy === "unverified" ? "未核实，不声明 A/B 冗余" : topology.redundancy}` }),
  ]);
}

export function renderRackDetail(container, state) {
  const rack = state.selectedRack;
  if (!rack) return;
  const capacity = rack.capacity;
  const header = h("section", { className: "rack-detail-head" }, [
    h("button", { type: "button", className: "back-button", text: "← 返回机房总览", onClick: () => setRoute("overview") }),
    h("div", { className: "rack-title-row" }, [
      h("div", {}, [
        h("p", { className: "section-kicker", text: `${rack.source_id} / ${rack.role.toUpperCase()} RACK` }),
        h("h2", { text: `${rack.id} · ${rack.name}` }),
        h("p", { text: `${rack.height_u}U · 分层线 ${rack.dividers_u.join(" / ")}U · 每层仅预留一次 2U` }),
      ]),
      h("div", { className: "rack-head-badges" }, [sourceBadge(rack.data_source), statusBadge(rack.role === "network" ? "网络机柜" : "服务器机柜", "neutral")]),
    ]),
  ]);

  const capacityPanel = panel("容量边界", h("div", { className: "capacity-stack" }, [
    progressBar(capacity.rated_power_used_w, capacity.design_power_w, `额定功率 ${formatPower(capacity.rated_power_used_w)} / ${formatPower(capacity.design_power_w)}`),
    progressBar(capacity.used_u, capacity.usable_u, `U 位 ${capacity.used_u}U / ${capacity.usable_u}U`),
    progressBar(capacity.used_weight_kg, capacity.max_weight_kg, `重量 ${capacity.used_weight_kg} / ${capacity.max_weight_kg} kg`),
    progressBar(capacity.used_ports, capacity.port_limit, `网口 ${capacity.used_ports} / ${capacity.port_limit}`),
    h("div", { className: "telemetry-note" }, [sourceBadge(capacity.real_power_source), h("span", { text: `实时功率：${formatPower(capacity.real_power_w)}` })]),
  ]), { kicker: "HARD LIMITS" });

  const rackVisual = panel("42U 四层视图", h("div", { className: "rack-frame" }, [...rack.layers].reverse().map(rackLayer)), {
    kicker: "PHYSICAL RACK",
    className: "rack-visual-panel",
  });

  container.replaceChildren(header, h("section", { className: "rack-detail-grid" }, [
    h("div", { className: "rack-left-column" }, [capacityPanel, rackVisual]),
    deviceDrawer(state.selectedDeviceTopology),
  ]));
}
