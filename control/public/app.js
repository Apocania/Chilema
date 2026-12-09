const $ = (s) => document.querySelector(s);
const esc = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const time = (v) =>
  v ? new Date(v).toLocaleString("zh-CN", { hour12: false }) : "—";
const number = (v) => Number(v ?? 0).toLocaleString("zh-CN");
const money = (v) => "¥" + (Number(v ?? 0) / 100).toFixed(2);
const statusNames = {
  HEALTHY: "运行中",
  PREPARING: "准备中",
  READY: "条件就绪",
  ACTIVE: "条件已启用",
  WAITING: "等待操作",
  RUNNING: "执行中",
  STARTING: "启动中",
  STOPPED: "已停止",
  PASSED: "通过",
  FAILED: "失败",
  CANCELLED: "已取消",
  INTERRUPTED: "已中断",
};
const pill = (s) =>
  `<span class="pill ${["FAILED", "INTERRUPTED"].includes(s) ? "bad" : ["RUNNING", "STARTING", "PREPARING", "ACTIVE", "WAITING"].includes(s) ? "wait" : ["STOPPED", "CANCELLED"].includes(s) ? "neutral" : ""}">${esc(statusNames[s] ?? s)}</span>`;
const icons = {
  overview: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  data: "M4 6c0-4 16-4 16 0s-16 4-16 0v12c0 4 16 4 16 0V6M4 12c0 4 16 4 16 0",
  requests: "M4 6h12m-4-4 4 4-4 4M20 18H8m4-4-4 4 4 4",
  scenarios: "M9 3h6m-5 0v6L4 19q-1 2 2 2h12q3 0 2-2L14 9V3M7 15h10",
  load: "M3 19h18M5 15l4-5 4 3 6-9",
  reports: "M6 3h9l4 4v14H6zM14 3v5h5M9 12h7M9 16h7",
  settings:
    "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2",
};
const names = {
  overview: "环境总览",
  data: "业务数据",
  requests: "请求追踪",
  scenarios: "场景实验",
  load: "性能压测",
  reports: "验收报告",
  settings: "模型 Settings",
};
const state = {
  user: null,
  csrf: null,
  page: "overview",
  env: null,
  runs: [],
  cases: [],
  target: "lab",
  table: "orders",
  tablePage: 0,
  tableData: null,
  requests: [],
  proxy: [],
  dialog: null,
  dialogData: null,
  loading: false,
  load: { scenario: "menu", vus: 5, seconds: 15 },
  error: null,
  modelSettings: null,
  modelTesting: false,
};
let noticeTimer,
  tickBusy = false;
function notice(message) {
  $("#notice").textContent = message;
  $("#notice").style.display = "block";
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => ($("#notice").style.display = "none"), 5000);
}
async function api(path, { method = "GET", body } = {}) {
  if (method !== "GET" && !state.csrf) {
    const s = await api("/session");
    state.csrf = s.csrfToken;
  }
  const r = await fetch("/admin-api" + path, {
    method,
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(state.csrf ? { "X-Control-CSRF": state.csrf } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(45000),
  });
  const data = await r.json();
  if (!r.ok) {
    if (r.status === 401) {
      state.user = null;
      render();
    }
    if (r.status === 403) state.csrf = null;
    throw new Error(data.message ?? "请求失败");
  }
  return data;
}
function loginView() {
  return `<div class="login-page"><div class="login-box"><div class="brand"><div class="brand-mark">吃</div><div>吃了吗.<small>LOCAL OPERATIONS</small></div></div><span class="eyebrow">A CLEAR VIEW OF EVERY ACTION</span><h1>管理与验收，清楚可见。</h1><p>查看真实业务状态，构造边界场景，<br>验证每一次请求与恢复。</p><form id="login-form"><label>管理员账号<input name="username" autocomplete="username" value="admin" required></label><label>密码<input name="password" type="password" autocomplete="current-password" required></label>${state.error ? `<div class="error-text">${esc(state.error)}</div>` : ""}<button class="primary" type="submit">登录管理面板 →</button></form><div class="login-hint">本地演示账号：admin / chilema-admin123<br>首次启动可通过 LAB_ADMIN_PASSWORD 指定管理员密码。</div></div></div>`;
}
function head(english, title, subtitle, actions = "") {
  return `<div class="page-head"><div><span class="eyebrow">${english}</span><h1>${title}</h1><p>${subtitle}</p></div><div class="actions">${actions}</div></div>`;
}
const stat = (label, value, note) =>
  `<div class="stat"><div class="label">${label}</div><strong>${value}</strong><small>${note}</small></div>`;
const panel = (title, content, extra = "") =>
  `<section class="panel"><div class="panel-head"><h2>${title}</h2>${extra}</div><div class="panel-body">${content}</div></section>`;
function runRows(runs) {
  return runs.length
    ? runs
        .map(
          (r) =>
            `<div class="run-row"><div class="run-title"><strong>${esc(r.title)}</strong><small>${time(r.createdAt)} · ${esc(r.id.slice(0, 8))}</small></div>${pill(r.status)}<button data-action="run" data-id="${r.id}">查看</button></div>`,
        )
        .join("")
    : '<div class="empty">尚未运行验收任务</div>';
}
function overview() {
  const e = state.env ?? {},
    s = e.states?.lab?.data,
    c = s?.counts ?? {},
    re = s?.reconciliation ?? {};
  return (
    head(
      "WORKSPACE OVERVIEW",
      "每个状态，都有依据。",
      "日常开发与独立验收并行，数据与会话分别保留。",
      `<button data-action="start">启动应用</button><button data-action="reload">重新编译</button><button class="danger" data-action="stop">停止应用</button>`,
    ) +
    `<div class="stats">${stat("验收订单", number(c.orders), "来自独立验收数据库")}${stat("测试任务", number(state.runs.length), "按最近运行时间排列")}${stat("一致性差异", s ? number(re.walletMismatch + re.inventoryMismatch) : "—", "钱包流水 / 库存预占")}${stat("Java 重载", number(e.manager?.generation), "编译成功后触发重启")}</div>` +
    `<div class="two-col">${panel("服务运行状态", `<div class="service-grid">${(e.services ?? []).map((x) => `<div class="service"><div><b>${esc(x.name)}</b><small>127.0.0.1:${x.port}</small></div><span class="pill ${x.reachable ? "" : "bad"}">${x.reachable ? "可连接" : "未连接"}</span></div>`).join("")}</div>`, `<span class="muted">${time(e.at)}</span>`)}${panel("最近的验收任务", runRows(state.runs.slice(0, 5)))}</div>` +
    `<div class="two-col">${panel("独立验收环境", `<div class="note">场景构造、停机故障与压测仅作用于 chilema-lab。日常开发数据保持独立。</div><p>用户端 <a href="http://127.0.0.1:5174" target="_blank">127.0.0.1:5174 ↗</a><br>数据库 ${esc(s?.database ?? "尚未连接")}<br>Java 编译 ${pill(e.manager?.lastCompile?.status ?? "WAITING")}<br>数据读取 ${e.states?.lab?.stale ? "暂不可用，保留最近快照" : "正常"} · ${time(e.states?.lab?.at)}</p><div class="actions"><button data-action="lab-api-stop">停止验收 API</button><button data-action="lab-api-start">恢复验收 API</button></div>${e.manager?.error ? `<pre class="json">${esc(e.manager.error)}</pre>` : ""}`)}${panel("消息队列", e.queues?.length ? `<table><thead><tr><th>队列</th><th>待消费</th><th>未确认</th></tr></thead><tbody>${e.queues.map((q) => `<tr><td>${esc(q.name)}</td><td>${q.ready}</td><td>${q.unacked}</td></tr>`).join("")}</tbody></table>` : "<p>连接后显示实时队列状态</p>")}</div>` +
    panel(
      "启动与编译日志",
      `<pre class="json" id="manager-log">${esc(state.logs?.slice(-15).join("\n") ?? "正在读取…")}</pre>`,
    )
  );
}
const targetSelect = (settings = false) =>
  `<label>数据环境<select id="target"><option value="lab" ${state.target === "lab" ? "selected" : ""}>独立验收</option><option value="dev" ${state.target === "dev" ? "selected" : ""}>日常开发${settings ? "" : "（只读）"}</option></select></label>`;
const short = (v) => {
  const text = typeof v === "object" ? JSON.stringify(v) : String(v ?? "NULL");
  return text.length > 65 ? text.slice(0, 65) + "…" : text;
};
function dataView() {
  const tables = state.env?.states?.[state.target]?.data?.tables ?? ["orders"],
    d = state.tableData,
    rows = d?.rows ?? [],
    columns = rows[0] ? Object.keys(rows[0]) : [];
  return (
    head(
      "BUSINESS DATA",
      "从订单到每一笔流水。",
      "分页查看真实业务表，点击一行展开完整记录。",
    ) +
    `<section class="panel"><div class="toolbar">${targetSelect()}<label>数据表<select id="table">${tables.map((t) => `<option ${t === state.table ? "selected" : ""}>${esc(t)}</option>`).join("")}</select></label><button data-action="refresh-data">刷新数据</button></div>${state.dataError ? `<div class="note error">${esc(state.dataError)} · 最近成功读取 ${time(state.dataAt)}</div>` : ""}<div class="table-wrap"><table><thead><tr>${columns.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead><tbody>${rows.map((r, i) => `<tr data-row="${i}">${columns.map((c) => `<td title="${esc(short(r[c]))}">${esc(short(r[c]))}</td>`).join("")}</tr>`).join("")}</tbody></table>${!rows.length ? '<div class="empty">当前页没有记录</div>' : ""}</div><div class="table-foot"><span>共 ${number(d?.total)} 条 · 第 ${state.tablePage + 1} 页 · 每页 30 条</span><div class="actions"><button data-action="prev-page" ${state.tablePage === 0 ? "disabled" : ""}>上一页</button><button data-action="next-page" ${!d || 30 * (state.tablePage + 1) >= d.total ? "disabled" : ""}>下一页</button></div></div></section>`
  );
}
function requestsView() {
  return (
    head(
      "REQUEST JOURNAL",
      "每次点击，沿途可查。",
      "业务服务实际记录请求与响应，认证内容和会话凭据已隐藏。",
    ) +
    `<section class="panel"><div class="toolbar">${targetSelect()}<button data-action="refresh-requests">刷新请求</button><span class="muted">最近 ${state.requests.length} 条 · 点击查看参数与响应</span></div>${state.requestError ? `<div class="note error">${esc(state.requestError)}</div>` : ""}<div class="table-wrap"><table><thead><tr><th>时间</th><th>方法</th><th>接口</th><th>状态</th><th>耗时</th><th>请求 ID</th><th>场景</th></tr></thead><tbody>${state.requests.map((r, i) => `<tr data-req="${i}"><td>${time(r.at)}</td><td><code class="http-method" data-method="${esc(r.method)}">${esc(r.method)}</code></td><td class="request-path">${esc(r.path)}</td><td><span class="pill ${r.status >= 400 ? "bad" : ""}">${r.status}</span></td><td>${r.durationMs} ms</td><td class="mono">${esc(r.requestId.slice(0, 13))}</td><td>${esc(r.runId?.slice(0, 8) ?? "")}</td></tr>`).join("")}</tbody></table>${!state.requests.length ? '<div class="empty">在用户端操作后，这里会出现实际请求</div>' : ""}</div></section>`
  );
}
function scenariosView() {
  return (
    head(
      "SCENARIO LAB",
      "把边界条件，放到眼前。",
      "构造真实环境，亲自操作用户端，随后核对数据库与请求证据。",
    ) +
    `<div class="note">每个场景拥有独立账号、餐品、库存和账本。依赖停机影响整个验收环境；故障启用后最长 120 秒自动恢复。</div><div class="case-grid">${state.cases.map((c, i) => `<article class="case-card"><span class="tag">${esc(c.group)}<span class="case-number">${String(i + 1).padStart(2, "0")}</span></span><h2>${esc(c.title)}</h2><p>${esc(c.description)}</p><div class="actions"><button class="primary" data-action="prepare" data-case="${c.id}">构造场景</button><button data-action="auto-case" data-case="${c.id}">自动验收 ↗</button></div></article>`).join("")}</div>`
  );
}
function chart(points, key, color = "#ed642c") {
  if (!points?.length) return '<div class="empty">运行后显示实时曲线</div>';
  const max = Math.max(1, ...points.map((p) => p[key] ?? 0)),
    coords = points
      .map(
        (p, i) =>
          `${45 + (i / Math.max(1, points.length - 1)) * 630},${155 - ((p[key] ?? 0) / max) * 125}`,
      )
      .join(" ");
  return `<svg class="chart" viewBox="0 0 720 190" aria-label="${key} 实时曲线"><defs><linearGradient id="area-${esc(key)}" x1="0%" x2="0%" y1="0%" y2="100%"><stop offset="0%" stop-color="${color}" stop-opacity=".36"/><stop offset="100%" stop-color="${color}" stop-opacity=".03"/></linearGradient></defs><path class="chart-grid" d="M45 30H685M45 90H685M45 155H685"/><text x="5" y="34">${Math.round(max)}</text><text x="13" y="159">0</text><polygon points="45,155 ${coords} ${points.length > 1 ? 675 : 45},155" fill="url(#area-${esc(key)})"/><polyline fill="none" stroke="${color}" stroke-width="2.5" points="${coords}"/><text x="45" y="181">${time(points[0].at).split(" ").pop()}</text><text x="620" y="181">${time(points.at(-1).at).split(" ").pop()}</text></svg>`;
}
function loadView() {
  const run = state.runs.find((r) => r.type === "load"),
    m = run?.metricsSummary ?? run?.metrics ?? {};
  return (
    head(
      "PERFORMANCE",
      "负载增加，变化可见。",
      "k6 实际请求独立验收服务，同时核对交易一致性。",
    ) +
    panel(
      "创建压测",
      `<form class="load-form" id="load-form"><label>测试场景<select name="scenario" id="load-scenario">${[
        ["menu", "菜单读取"],
        ["checkout", "下单 / 支付 / 退款"],
        ["duplicate-payment", "同单并发付款"],
      ]
        .map(
          ([id, title]) =>
            `<option value="${id}" ${state.load.scenario === id ? "selected" : ""}>${title}</option>`,
        )
        .join(
          "",
        )}</select></label><label>并发用户<input name="vus" type="number" min="1" max="50" value="${state.load.vus}" required></label><label>持续时间（秒）<input name="seconds" type="number" min="5" max="120" value="${state.load.seconds}" required></label><button type="submit" class="primary">开始压测 →</button></form><p>每个并发用户使用独立会话和钱包。交易压测包含接单前退款；运行期间暂停 Java 自动编译。</p>${!state.env?.k6Available ? '<div class="note error">尚未安装 k6：请运行 scripts/install-k6.ps1。</div>' : ""}`,
    ) +
    `<div class="stats">${stat("累计请求", number(m.requests), "k6 HTTP 请求数")}${stat("当前吞吐", Number(m.rps ?? 0).toFixed(1), "请求 / 秒")}${stat("P95 响应", Number(m.p95 ?? 0).toFixed(1) + "<small> ms</small>", "基于已采集样本")}${stat("HTTP 失败率", (100 * (m.failureRate ?? 0)).toFixed(2) + "%", "业务检查另行展示")}</div>` +
    `<div class="two-col">${panel("吞吐变化", chart(m.timeline, "rps"), run ? pill(run.status) : "")}${panel("P95 响应时间", chart(m.timeline, "p95", "#d98b22"))}</div>` +
    panel(
      "最近压测",
      run
        ? `${runRows([run])}<div class="actions">${run.status === "RUNNING" ? `<button class="danger" data-action="cancel-load" data-id="${run.id}">停止本次压测</button>` : ""}<a class="link-button" href="/admin-api/reports/${run.id}/html" target="_blank">详细验收报告 ↗</a><a class="link-button" href="/admin-api/reports/${run.id}/dashboard" target="_blank">k6 图表报告 ↗</a></div>`
        : '<div class="empty">尚无压测结果</div>',
    )
  );
}
function reportsView() {
  return (
    head(
      "VERIFICATION RECORDS",
      "每一次验证，都能回看。",
      "保留场景、构建标识、预期与实际值，以及原始数据证据。",
      `<button data-action="checks" data-kind="quick">客户端测试与构建</button><button data-action="checks" data-kind="backend">Java 容器回归</button><button data-action="checks" data-kind="browser">桌面 / 手机回归</button>`,
    ) +
    panel(
      "历史任务",
      state.runs.length
        ? `<div class="table-wrap"><table><thead><tr><th>任务</th><th>状态</th><th>开始时间</th><th>构建</th><th>报告</th></tr></thead><tbody>${state.runs.map((r) => `<tr><td><button data-action="run" data-id="${r.id}">${esc(r.title)}</button></td><td>${pill(r.status)}</td><td>${time(r.createdAt)}</td><td class="mono">${esc(r.buildId)}</td><td><a href="/admin-api/reports/${r.id}/html" target="_blank">HTML ↗</a> · <a href="/admin-api/reports/${r.id}/json" target="_blank">JSON ↗</a>${r.browserReport ? ` · <a href="/admin-api/reports/${r.id}/browser/index.html" target="_blank">浏览器报告 ↗</a>` : ""}</td></tr>`).join("")}</tbody></table></div>`
        : '<div class="empty">运行场景或压测后生成报告</div>',
    )
  );
}
function modelSettingsView() {
  const m = state.modelSettings;
  const input = (name, label, type = "text", min = "", max = "") =>
    `<label>${label}<input name="${name}" type="${type}" value="${esc(m?.[name] ?? "")}" ${min ? `min="${min}"` : ""} ${max ? `max="${max}"` : ""} required></label>`;
  return `<div class="page-title"><h1>模型与 Agent</h1><p>配置对话选餐使用的模型，验证完整工具调用能力。</p></div><section class="panel"><div class="toolbar">${targetSelect(true)}<button data-action="model-reload">读取配置</button></div>${m ? `<form id="model-form" autocomplete="off"><div class="two-col"><label>API 协议<select name="protocol"><option value="chat_completions" ${m.protocol === "chat_completions" ? "selected" : ""}>Chat Completions 兼容</option><option value="responses" ${m.protocol === "responses" ? "selected" : ""}>Responses</option></select></label>${input("baseUrl", "API Base URL", "url")}${input("model", "模型名称")}<label>API Key<input name="apiKey" type="password" autocomplete="off" placeholder="${m.hasKey ? "本次运行已配置，留空保留" : "仅本次运行有效，停止或重启后需重新输入"}"></label>${input("requestTimeout", "单次请求超时（秒）", "number", 5, 120)}${input("maxOutputTokens", "最大输出 Token", "number", 256, 16384)}${input("maxTurns", "单任务模型轮数上限", "number", 1, 20)}${input("maxTools", "单任务工具次数上限", "number", 1, 40)}${input("taskTimeout", "单任务总时长（秒）", "number", 15, 300)}</div><p><label><input name="enabled" type="checkbox" ${m.enabled ? "checked" : ""}> 启用用户 Agent</label></p><p><label><input name="clearApiKey" type="checkbox"> 立即清除本次运行的 Key</label></p><div class="actions"><button type="submit" class="primary">保存配置</button><button type="button" data-action="model-test" ${!m.revision || state.modelTesting ? "disabled" : ""}>${state.modelTesting ? "正在验证工具调用…" : "测试已保存配置"}</button></div></form><p class="note">配置版本 ${m.revision} · Key ${m.hasKey ? "本次运行已配置" : "本次运行未配置"}。Key 仅保存在 Agent 内存，停止或重启后必须重新输入；地址和模型名保留。测试使用无业务副作用的工具，会产生少量模型用量。</p>${m.testSummary ? `<p class="note ${m.testOk ? "" : "error"}">${esc(m.testSummary)} · ${time(m.testedAt)}</p>` : ""}` : "<p>请启动业务服务后读取配置。</p>"}</section>`;
}
async function loadModelSettings() {
  state.modelSettings = await api(`/model-settings?target=${state.target}`);
}
function render() {
  if (!state.user) {
    $("#app").innerHTML = loginView();
    return;
  }
  const views = {
    overview,
    data: dataView,
    requests: requestsView,
    scenarios: scenariosView,
    load: loadView,
    reports: reportsView,
    settings: modelSettingsView,
  };
  $("#app").innerHTML =
    `<div class="layout"><aside class="sidebar"><div class="brand"><div class="brand-mark">吃</div><div>吃了吗.<small>OPERATIONS & LAB</small></div></div><nav>${Object.entries(
      names,
    )
      .map(
        ([id, title]) =>
          `<button data-action="nav" data-page="${id}" class="${state.page === id ? "active" : ""}"><svg viewBox="0 0 24 24"><path d="${icons[id]}"/></svg>${title}</button>`,
      )
      .join(
        "",
      )}</nav><div class="sidebar-foot"><b>LOCAL WORKSPACE</b><br>业务开发 · 独立验收<br>中间件由 Docker 承载</div></aside><main class="main"><header class="topbar"><div class="breadcrumb">工作空间<strong>/ ${names[state.page]}</strong></div><div class="top-actions">${pill(state.env?.manager?.status === "RUNNING" ? "HEALTHY" : (state.env?.manager?.status ?? "WAITING"))}<a href="http://127.0.0.1:5173" target="_blank">打开日常用户端 ↗</a><span class="avatar">管</span><span>admin</span><button data-action="logout">退出</button></div></header><div class="content">${views[state.page]()}</div></main></div>`;
  renderDialog();
}
function renderDialog() {
  if (!state.dialog) {
    $("#modal-root").innerHTML = "";
    return;
  }
  if (state.dialog.kind === "json") {
    $("#modal-root").innerHTML =
      `<div class="overlay"><section class="dialog" role="dialog" aria-label="记录详情"><header class="dialog-head"><h2>${esc(state.dialog.title)}</h2><button data-action="close">关闭</button></header><div class="dialog-body"><pre class="json">${esc(JSON.stringify(state.dialog.content, null, 2))}</pre></div></section></div>`;
    return;
  }
  const r = state.dialogData;
  if (!r) return;
  const c = state.cases.find((c) => c.id === r.scenario),
    checks = [...(r.assertions ?? []), ...(r.checks ?? [])];
  $("#modal-root").innerHTML =
    `<div class="overlay"><section class="dialog" role="dialog" aria-label="场景详情"><header class="dialog-head"><div><h2>${esc(r.title)} ${pill(r.status)}</h2><small>${esc(r.id)} · ${esc(r.environment)} · ${esc(r.buildId)}</small></div><button data-action="close">关闭</button></header><div class="dialog-body">${r.fixture && r.type === "scenario" ? `<div class="actions"><button class="primary" data-action="handoff" data-id="${r.id}">打开本场景用户端 ↗</button><button data-action="activate" data-id="${r.id}">启用条件 / 模拟操作</button><button data-action="inspect" data-id="${r.id}">核对实际结果</button><button data-action="recover" data-id="${r.id}">恢复场景条件</button><button data-action="auto-case" data-case="${r.scenario}" ${r.status === "RUNNING" ? "disabled" : ""}>新建并自动验收</button></div>` : ""}${r.fault?.active ? `<div class="note error">条件已启用 · 最迟 ${time(r.fault.expiresAt)} 自动恢复。${["redis-outage", "mq-outage"].includes(r.scenario) ? "影响范围：整个独立验收环境。" : "影响范围：本场景测试数据或请求。"}</div>` : ""}${r.error ? `<div class="note error">${esc(r.error)}</div>` : ""}<div class="dialog-columns"><div>${panel("验收断言", checks.length ? `<div class="checks">${checks.map((a) => `<div class="check"><span>${esc(a.title)}</span>${pill(a.status)}<small>预期 ${esc(JSON.stringify(a.expected))}　实际 ${esc(JSON.stringify(a.actual))}</small></div>`).join("")}</div>` : "<p>完成用户端操作后点击“核对实际结果”，或执行自动验收。</p>")}${panel("执行过程", (r.steps ?? []).map((s) => `<div class="step"><small>${time(s.at)}</small>${esc(s.title)}${s.details ? `<div class="muted">${esc(typeof s.details === "string" ? s.details : JSON.stringify(s.details))}</div>` : ""}</div>`).join(""))}${panel("数据与请求证据", `<details><summary>当前业务快照</summary><pre class="json">${esc(JSON.stringify(r.snapshot ?? r.after ?? r.before, null, 2))}</pre></details><details><summary>关联请求（${r.requests?.length ?? 0}）</summary><pre class="json">${esc(JSON.stringify(r.requests ?? [], null, 2))}</pre></details><details><summary>网络代理记录</summary><pre class="json">${esc(JSON.stringify(r.proxyRequests ?? [], null, 2))}</pre></details>`)}</div><div>${panel("交互验收步骤", c ? `<ol class="instructions">${c.instructions.map((s) => `<li>${esc(s)}</li>`).join("")}</ol><p>预期：${esc(c.expected)}</p>` : "<p>查看执行过程与最终报告。</p>")}${r.fixture ? panel("本场景数据", `<p>测试账号<br><b class="mono">${esc(r.fixture.actors[0].username)}</b><br>开户余额 ${money(r.fixture.initialBalance)}<br>初始库存 ${r.fixture.initialStock}<br>餐品 SKU ${r.fixture.skuId}</p><p>打开专属入口即可建立测试会话。日常用户端与本场景会话分别保留。</p>`) : ""}${panel("导出报告", `<div class="actions"><a class="link-button" href="/admin-api/reports/${r.id}/html" target="_blank">HTML 报告 ↗</a><a class="link-button" href="/admin-api/reports/${r.id}/json" target="_blank">JSON 数据 ↗</a></div>`)}</div></div></div></section></div>`;
}
async function loadData() {
  try {
    state.tableData = await api(
      `/table/${state.table}?target=${state.target}&page=${state.tablePage}`,
    );
    state.dataAt = new Date().toISOString();
    state.dataError = null;
  } catch (e) {
    state.dataError = e.message;
  }
}
async function loadRequests() {
  try {
    const data = await api("/requests?target=" + state.target);
    state.requests = data.rows;
    state.proxy = data.proxy;
    state.requestError = null;
  } catch (e) {
    state.requestError = e.message;
  }
}
async function refresh() {
  if (!state.user || tickBusy) return;
  tickBusy = true;
  try {
    const [environment, runs] = await Promise.all([
      api("/environment"),
      api("/runs"),
    ]);
    state.env = environment;
    state.runs = runs;
    if (state.page === "overview") state.logs = (await api("/logs")).lines;
    if (state.page === "requests") await loadRequests();
    if (state.dialog?.kind === "run")
      state.dialogData = await api("/runs/" + state.dialog.id);
    if (
      state.page !== "settings" &&
      !["INPUT", "SELECT", "TEXTAREA"].includes(document.activeElement?.tagName)
    )
      render();
  } catch (e) {
    notice(e.message);
  } finally {
    tickBusy = false;
  }
}
document.addEventListener("submit", async (e) => {
  if (!["login-form", "load-form", "model-form"].includes(e.target.id)) return;
  e.preventDefault();
  const values = Object.fromEntries(new FormData(e.target));
  if (e.target.id === "model-form")
    e.target.querySelector('[name="apiKey"]').value = "";
  const button = e.target.querySelector("button[type=submit]");
  button.disabled = true;
  try {
    if (e.target.id === "login-form") {
      state.user = (await api("/login", { method: "POST", body: values })).user;
      state.error = null;
      state.cases = await api("/scenarios");
      await refresh();
      render();
    } else if (e.target.id === "model-form") {
      const payload = {
        ...values,
        enabled: values.enabled === "on",
        clearApiKey: values.clearApiKey === "on",
      };
      for (const key of [
        "requestTimeout",
        "maxOutputTokens",
        "maxTurns",
        "maxTools",
        "taskTimeout",
      ])
        payload[key] = Number(payload[key]);
      try {
        state.modelSettings = await api(
          `/model-settings?target=${state.target}`,
          { method: "PUT", body: payload },
        );
      } finally {
        delete payload.apiKey;
      }
      notice("模型参数已保存，Key 仅在本次运行内存中有效");
      render();
    } else {
      state.load = {
        scenario: values.scenario,
        vus: Number(values.vus),
        seconds: Number(values.seconds),
      };
      await api("/load", { method: "POST", body: state.load });
      notice("真实压测已启动");
      await refresh();
    }
  } catch (error) {
    state.error = error.message;
    if (!state.user) render();
    else notice(error.message);
  } finally {
    delete values.apiKey;
    button.disabled = false;
  }
});
document.addEventListener("change", async (e) => {
  if (e.target.id === "target") {
    state.target = e.target.value;
    state.tablePage = 0;
    state.tableData = null;
    await (state.page === "settings"
      ? loadModelSettings()
      : state.page === "requests"
        ? loadRequests()
        : loadData());
    render();
  }
  if (e.target.id === "table") {
    state.table = e.target.value;
    state.tablePage = 0;
    await loadData();
    render();
  }
  if (e.target.closest("#load-form"))
    state.load = {
      ...state.load,
      ...Object.fromEntries(new FormData($("#load-form"))),
    };
});
document.addEventListener("click", async (e) => {
  const row = e.target.closest("[data-row]"),
    req = e.target.closest("[data-req]");
  if (row || req) {
    state.dialog = {
      kind: "json",
      title: row ? "业务记录" : "请求详情",
      content: row
        ? state.tableData.rows[Number(row.dataset.row)]
        : state.requests[Number(req.dataset.req)],
    };
    renderDialog();
    return;
  }
  const button = e.target.closest("[data-action]");
  if (!button) return;
  const action = button.dataset.action,
    id = button.dataset.id;
  button.disabled = true;
  try {
    if (action === "nav") {
      state.page = button.dataset.page;
      if (state.page === "data") await loadData();
      if (state.page === "requests") await loadRequests();
      if (state.page === "settings") await loadModelSettings();
      render();
    }
    if (action === "model-reload") {
      await loadModelSettings();
      render();
    }
    if (action === "model-test") {
      state.modelTesting = true;
      render();
      try {
        const result = await api(
          `/model-settings/test?target=${state.target}`,
          { method: "POST" },
        );
        notice(result.message);
        await loadModelSettings();
      } finally {
        state.modelTesting = false;
        render();
      }
    }
    if (action === "logout") {
      await api("/logout", { method: "POST" });
      state.user = null;
      state.dialog = null;
      render();
      $("#modal-root").innerHTML = "";
    }
    if (["start", "stop", "reload"].includes(action)) {
      await api("/" + action, { method: "POST" });
      notice(
        {
          start: "应用正在启动",
          stop: "本项目应用已停止",
          reload: "正在重新编译",
        }[action],
      );
      await refresh();
    }
    if (action === "lab-api-stop" || action === "lab-api-start") {
      await api("/lab-api", {
        method: "POST",
        body: { action: action.endsWith("stop") ? "stop" : "start" },
      });
      notice("验收 API 状态已更新");
      await refresh();
    }
    if (action === "refresh-data") {
      await loadData();
      render();
    }
    if (action === "refresh-requests") {
      await loadRequests();
      render();
    }
    if (action === "prev-page" || action === "next-page") {
      state.tablePage += action === "next-page" ? 1 : -1;
      await loadData();
      render();
    }
    if (action === "prepare" || action === "auto-case") {
      const r = await api("/runs", {
        method: "POST",
        body: {
          scenario: button.dataset.case,
          automatic: action === "auto-case",
        },
      });
      state.dialog = { kind: "run", id: r.id };
      state.dialogData = r;
      await refresh();
      renderDialog();
    }
    if (action === "run") {
      state.dialog = { kind: "run", id };
      state.dialogData = await api("/runs/" + id);
      renderDialog();
    }
    if (action === "close") {
      state.dialog = null;
      state.dialogData = null;
      renderDialog();
    }
    if (["activate", "recover", "inspect", "execute"].includes(action)) {
      await api(`/runs/${id}/${action}`, { method: "POST" });
      notice(
        {
          activate: "场景条件已启用",
          recover: "场景条件已恢复",
          inspect: "实际结果已更新",
          execute: "自动验收已启动",
        }[action],
      );
      await refresh();
    }
    if (action === "handoff") {
      const w = window.open("about:blank", "chilema-lab-user");
      try {
        const { url } = await api(`/runs/${id}/handoff`, { method: "POST" });
        if (w) w.location = url;
        else notice("浏览器阻止了新窗口，请允许打开测试用户端");
      } catch (e) {
        w?.close();
        throw e;
      }
    }
    if (action === "cancel-load") {
      await api(`/runs/${id}/cancel`, { method: "POST" });
      notice("正在停止本次压测");
      await refresh();
    }
    if (action === "checks") {
      const run = await api("/checks", {
        method: "POST",
        body: { kind: button.dataset.kind },
      });
      state.dialog = { kind: "run", id: run.id };
      state.dialogData = run;
      notice("真实检查已启动");
      await refresh();
    }
  } catch (error) {
    notice(error.message);
  } finally {
    delete values.apiKey;
    button.disabled = false;
  }
});
try {
  const s = await api("/session");
  state.user = s.user;
  state.csrf = s.csrfToken;
  if (state.user) {
    state.cases = await api("/scenarios");
    await refresh();
  }
  render();
} catch (e) {
  state.error = e.message;
  render();
}
setInterval(refresh, 2500);
