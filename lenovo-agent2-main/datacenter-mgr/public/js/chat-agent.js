/* ============================================
   Agent Chat Panel · Logic
   Lenovo DC-MGR · v2.0
   ============================================ */

/* global api, toast, state, kw, cabinetPowerUsed, networkPortsUsed */

/* ---- Function Definitions (Kimi Tool Calling) ---- */

const TOOLS = [
  {
    type: "function",
    function: {
      name: "get_power_topology",
      description: "获取机房强电拓扑信息，包括所有配电支路的负载、容量、机柜功耗数据。用于回答关于强电、配电、功耗、PDU、支路负载等问题。",
      parameters: { type: "object", properties: {}, required: [] }
    }
  },
  {
    type: "function",
    function: {
      name: "get_network_topology",
      description: "获取机房弱电网络拓扑信息，包括核心交换机、接入交换机、端口占用、机柜网络连接。用于回答关于网络、交换机、端口、光纤等问题。",
      parameters: { type: "object", properties: {}, required: [] }
    }
  },
  {
    type: "function",
    function: {
      name: "get_cabinets",
      description: "获取所有机柜信息，包括机柜ID、类型、功耗、承重、U位占用、所属支路等。用于回答关于机柜状态、空位、负载等问题。",
      parameters: { type: "object", properties: {}, required: [] }
    }
  },
  {
    type: "function",
    function: {
      name: "get_servers",
      description: "获取所有已部署服务器信息，包括服务器ID、所在机柜、层位、功耗、重量、网口数等。",
      parameters: { type: "object", properties: {}, required: [] }
    }
  },
  {
    type: "function",
    function: {
      name: "get_warnings",
      description: "获取当前所有警示和阻断信息，包括级别、对象类型、对象ID、原因等。用于回答关于系统告警、异常、风险等问题。",
      parameters: { type: "object", properties: {}, required: [] }
    }
  },
  {
    type: "function",
    function: {
      name: "get_batches",
      description: "获取所有部署批次的当前状态，包括批次名称、进度、状态、服务器列表等。",
      parameters: { type: "object", properties: {}, required: [] }
    }
  },
  {
    type: "function",
    function: {
      name: "get_cabinet_detail",
      description: "获取指定机柜的详细信息，包括功耗、承重、U位占用、层位明细、网络接入。",
      parameters: {
        type: "object",
        properties: {
          cabinet_id: { type: "string", description: "机柜ID，如 CAB-01, CAB-14" }
        },
        required: ["cabinet_id"]
      }
    }
  }
];

const FUNCTION_MAP = {
  get_power_topology: async () => await api("/api/topology/power"),
  get_network_topology: async () => await api("/api/topology/network"),
  get_cabinets: async () => await api("/api/cabinets"),
  get_servers: async () => await api("/api/servers"),
  get_warnings: async () => await api("/api/warnings"),
  get_batches: async () => await api("/api/deploy/batches"),
  get_cabinet_detail: async (args) => {
    const [cabRes, srvRes] = await Promise.all([
      api("/api/cabinets"),
      api("/api/servers")
    ]);
    const cab = cabRes.items.find(c => c.id === args.cabinet_id);
    if (!cab) return { error: `未找到机柜 ${args.cabinet_id}` };

    const allServers = srvRes.items;
    const servers = allServers.filter(s => s.cabinet_id === cab.id);
    const usedPower = servers.reduce((t, s) => t + Number(s.power_w || 0), 0);
    const usedWeight = servers.reduce((t, s) => t + Number(s.weight_kg || 0), 0);
    const usedU = servers.reduce((t, s) => t + Number(s.u_size || 0), 0);

    const powerTopo = await api("/api/topology/power");
    const branch = powerTopo.power_branches.find(b => b.id === cab.power_branch_id);
    let branchLoad = 0;
    if (branch) {
      // Pre-compute cabinet → branch map once (no await inside .filter)
      const cabBranchMap = new Map(cabRes.items.map(c => [c.id, c.power_branch_id]));
      branchLoad = allServers
        .filter(s => cabBranchMap.get(s.cabinet_id) === branch.id)
        .reduce((t, s) => t + Number(s.power_w || 0), 0);
    }

    return {
      cabinet: cab,
      servers: servers.map(s => ({ id: s.id, u_size: s.u_size, power_w: s.power_w, weight_kg: s.weight_kg, network_ports: s.network_ports, layer_id: s.layer_id })),
      summary: {
        used_power_w: usedPower,
        rated_power_w: cab.rated_power_w,
        power_pct: cab.rated_power_w > 0 ? Math.round((usedPower / cab.rated_power_w) * 100) : 0,
        used_weight_kg: usedWeight,
        max_weight_kg: 420,
        weight_pct: Math.round((usedWeight / 420) * 100),
        used_u: usedU,
        available_u: 42 - usedU,
        branch: branch ? { id: branch.id, label: branch.label, load_w: branchLoad, capacity_w: branch.capacity_w, load_pct: Math.round((branchLoad / branch.capacity_w) * 100) } : null
      }
    };
  }
};

/* ---- Chat State ---- */

const chatState = {
  messages: [],
  isOpen: false,
  isProcessing: false,
  dom: null
};

/* ---- Proxy Call to Kimi ---- */

async function callKimi(messages) {
  const resp = await fetch("/api/agent/proxy", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model: "kimi-k26-256k",
      messages,
      tools: TOOLS,
      tool_choice: "auto",
      temperature: 0.3
    })
  });

  if (!resp.ok) {
    const err = await resp.json().catch(() => ({}));
    throw new Error(err.error || `API 请求失败 (${resp.status})`);
  }

  return await resp.json();
}

/* ---- Function Calling Loop ---- */

async function processMessage(userContent) {
  chatState.isProcessing = true;
  updateSendButton();

  // Add user message
  const userMsg = { role: "user", content: userContent };
  chatState.messages.push(userMsg);
  renderMessages();

  // Build messages array with system prompt
  const systemMsg = {
    role: "system",
    content: `你是机房管理系统的 AI 助手。你拥有以下能力：
1. 回答关于机房运维、配电、网络、服务器部署等问题
2. 通过 Function Calling 查询实时机房数据
3. 提供专业的运维建议

机房基本信息：
- 机房名称：ROOM-01
- 总功耗上限：200KW
- 20 个服务器机柜 (CAB-01 ~ CAB-20) + 2 个网络机柜 (NET-01, NET-02)
- 强电：左支路 PBR-LEFT (100KW) + 右支路 PBR-RIGHT (150KW)
- 弱电：核心交换机 CORE-01 + 10 台接入交换机 (ASW-01 ~ ASW-10)
- 单机柜：42U，承重上限 420KG
- 部署约束：功耗/承重/U位/端口

请用中文回答，简洁专业。需要具体数据时使用 Function Calling 查询。`
  };

  let currentMessages = [systemMsg, ...chatState.messages];

  try {
    // Function calling loop — max 5 iterations
    for (let iteration = 0; iteration < 5; iteration++) {
      const result = await callKimi(currentMessages);
      const choice = result.choices?.[0];
      const msg = choice?.message;

      if (!msg) throw new Error("Kimi 返回异常：无有效消息");

      // Check for tool calls
      if (msg.tool_calls && msg.tool_calls.length > 0) {
        // Add assistant tool call message
        currentMessages.push(msg);

        // Show function call status
        const fnNames = msg.tool_calls.map(tc => tc.function.name).join(", ");
        const statusEl = showFnStatus(`正在查询：${fnNames}...`);

        // Execute all tool calls
        const toolResults = [];
        for (const toolCall of msg.tool_calls) {
          const fnName = toolCall.function.name;
          const fnArgs = JSON.parse(toolCall.function.arguments || "{}");
          const fnImpl = FUNCTION_MAP[fnName];

          try {
            let fnResult;
            if (fnImpl) {
              fnResult = await fnImpl(fnArgs);
            } else {
              fnResult = { error: `未知函数: ${fnName}` };
            }
            toolResults.push({
              role: "tool",
              tool_call_id: toolCall.id,
              content: JSON.stringify(fnResult)
            });
          } catch (err) {
            toolResults.push({
              role: "tool",
              tool_call_id: toolCall.id,
              content: JSON.stringify({ error: err.message })
            });
          }
        }

        // Remove status indicator
        statusEl.remove();

        // Add tool results and continue loop
        currentMessages.push(...toolResults);
        continue;
      }

      // No tool calls — final response
      const assistantMsg = { role: "assistant", content: msg.content || "" };
      chatState.messages.push(assistantMsg);
      break;
    }

    // If loop ended without assistant message (too many tool calls)
    if (chatState.messages[chatState.messages.length - 1]?.role !== "assistant") {
      chatState.messages.push({
        role: "assistant",
        content: "抱歉，查询过程比较长，请尝试更具体的问题。"
      });
    }
  } catch (err) {
    chatState.messages.push({
      role: "assistant",
      content: `抱歉，处理请求时出错：${err.message}`
    });
    toast(`AI 请求失败: ${err.message}`, "error", 5000);
  } finally {
    chatState.isProcessing = false;
    updateSendButton();
    renderMessages();
  }
}

/* ---- UI Rendering ---- */

function showFnStatus(text) {
  const container = chatState.dom.messages;
  const el = document.createElement("div");
  el.className = "chat-fn-status";
  el.innerHTML = `<div class="chat-fn-status-dot"></div><span>${text}</span>`;
  container.appendChild(el);
  container.scrollTop = container.scrollHeight;
  return el;
}

function renderMessages() {
  const container = chatState.dom.messages;
  const msgs = chatState.messages.filter(m => m.role === "user" || m.role === "assistant");

  if (msgs.length === 0) {
    container.innerHTML = `
      <div class="chat-empty">
        <div class="chat-empty-icon">🤖</div>
        <div class="chat-empty-title">AI 机房助手</div>
        <div class="chat-empty-hint">
          你可以问我机房相关问题，例如：<br>
          <span>CAB-03 还有多少空位？</span><br>
          <span>左支路当前负载是多少？</span><br>
          <span>有哪些机柜功耗超过 80%？</span>
        </div>
      </div>`;
    return;
  }

  container.innerHTML = msgs.map((msg, idx) => {
    const role = msg.role;
    const time = new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
    return `
      <div class="chat-msg ${role}">
        <div class="chat-msg-bubble">${formatContent(msg.content)}</div>
        <div class="chat-msg-time">${time}</div>
      </div>`;
  }).join("");

  container.scrollTop = container.scrollHeight;
}

function formatContent(text) {
  if (!text) return "";
  // Escape HTML
  let html = text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  // Code blocks ```
  html = html.replace(/```(\w*)\n([\s\S]*?)```/g, '<pre><code>$2</code></pre>');
  // Inline code `code`
  html = html.replace(/`([^`]+)`/g, '<code>$1</code>');
  // Bold **text**
  html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  // Line breaks
  html = html.replace(/\n/g, "<br>");
  return html;
}

function updateSendButton() {
  const btn = chatState.dom.sendBtn;
  if (chatState.isProcessing) {
    btn.innerHTML = '<div class="chat-send-spinner"></div>';
    btn.disabled = true;
    chatState.dom.input.disabled = true;
  } else {
    btn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>`;
    btn.disabled = false;
    chatState.dom.input.disabled = false;
  }
}

/* ---- Actions ---- */

function sendMessage() {
  const input = chatState.dom.input;
  const text = input.value.trim();
  if (!text || chatState.isProcessing) return;
  input.value = "";
  input.style.height = "auto";
  processMessage(text);
}

function clearChat() {
  chatState.dom.confirm.classList.add("show");
}

function confirmClear() {
  chatState.messages = [];
  chatState.dom.confirm.classList.remove("show");
  renderMessages();
}

function cancelClear() {
  chatState.dom.confirm.classList.remove("show");
}

function togglePanel() {
  if (chatState.isOpen) closePanel();
  else openPanel();
}

function openPanel() {
  chatState.isOpen = true;
  chatState.dom.panel.classList.add("open");
  chatState.dom.overlay.classList.add("open");
  chatState.dom.fab.classList.add("has-unread");
  document.body.style.overflow = "hidden";
  setTimeout(() => chatState.dom.input.focus(), 350);
}

function closePanel() {
  chatState.isOpen = false;
  chatState.dom.panel.classList.remove("open");
  chatState.dom.overlay.classList.remove("open");
  chatState.dom.fab.classList.remove("has-unread");
  document.body.style.overflow = "";
}

/* ---- Init ---- */

function initChatPanel() {
  // Insert HTML into body
  const container = document.createElement("div");
  container.innerHTML = `
    <!-- Overlay -->
    <div class="chat-overlay" data-chat="overlay"></div>

    <!-- FAB -->
    <button class="chat-fab" data-chat="fab" title="AI 助手 (Ctrl+K)">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>
        <line x1="9" y1="10" x2="15" y2="10"/>
        <line x1="12" y1="7" x2="12" y2="13"/>
      </svg>
      <div class="fab-dot"></div>
    </button>

    <!-- Panel -->
    <div class="chat-panel" data-chat="panel">
      <!-- Header -->
      <div class="chat-header">
        <div class="chat-header-left">
          <div class="chat-header-icon">🤖</div>
          <div>
            <div class="chat-header-title">AI 机房助手</div>
            <div class="chat-header-subtitle">kimi-k26-256k</div>
          </div>
        </div>
        <div class="chat-header-actions">
          <button class="chat-header-btn" data-chat="clear" title="清空对话">🗑</button>
          <button class="chat-header-btn" data-chat="close" title="关闭 (Esc)">✕</button>
        </div>
      </div>

      <!-- Messages -->
      <div class="chat-messages" data-chat="messages"></div>

      <!-- Confirm dialog -->
      <div class="chat-confirm" data-chat="confirm">
        <p>确定要清空所有对话记录吗？</p>
        <div class="chat-confirm-actions">
          <button class="chat-confirm-btn danger" data-chat="confirm-yes">清空</button>
          <button class="chat-confirm-btn cancel" data-chat="confirm-no">取消</button>
        </div>
      </div>

      <!-- Input -->
      <div class="chat-input-area">
        <div class="chat-input-row">
          <textarea
            class="chat-input"
            data-chat="input"
            placeholder="输入问题，按 Enter 发送..."
            rows="1"
          ></textarea>
          <button class="chat-send-btn" data-chat="send" title="发送">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <line x1="22" y1="2" x2="11" y2="13"/>
              <polygon points="22 2 15 22 11 13 2 9 22 2"/>
            </svg>
          </button>
        </div>
        <div class="chat-hint">
          按 <kbd>Enter</kbd> 发送 · <kbd>Shift</kbd>+<kbd>Enter</kbd> 换行 · <kbd>Ctrl</kbd>+<kbd>K</kbd> 唤起
        </div>
      </div>
    </div>
  `;

  document.body.appendChild(container);

  // Cache DOM refs
  chatState.dom = {
    panel: document.querySelector("[data-chat='panel']"),
    overlay: document.querySelector("[data-chat='overlay']"),
    fab: document.querySelector("[data-chat='fab']"),
    messages: document.querySelector("[data-chat='messages']"),
    input: document.querySelector("[data-chat='input']"),
    sendBtn: document.querySelector("[data-chat='send']"),
    confirm: document.querySelector("[data-chat='confirm']")
  };

  // Events
  chatState.dom.fab.addEventListener("click", togglePanel);
  chatState.dom.overlay.addEventListener("click", closePanel);
  document.querySelector("[data-chat='close']").addEventListener("click", closePanel);
  document.querySelector("[data-chat='clear']").addEventListener("click", clearChat);
  document.querySelector("[data-chat='confirm-yes']").addEventListener("click", confirmClear);
  document.querySelector("[data-chat='confirm-no']").addEventListener("click", cancelClear);
  chatState.dom.sendBtn.addEventListener("click", sendMessage);

  // Input events
  chatState.dom.input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  });

  // Auto-resize textarea
  chatState.dom.input.addEventListener("input", () => {
    const el = chatState.dom.input;
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, 120) + "px";
  });

  // Keyboard shortcut: Ctrl+K
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "k") {
      // Don't trigger if user is typing in an input (except chat input)
      const tag = document.activeElement?.tagName;
      const isChat = document.activeElement === chatState.dom.input;
      if ((tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") && !isChat) return;
      e.preventDefault();
      togglePanel();
    }
    if (e.key === "Escape" && chatState.isOpen) {
      closePanel();
    }
  });

  // Initial render
  renderMessages();
}

export { initChatPanel, togglePanel, openPanel, closePanel };
