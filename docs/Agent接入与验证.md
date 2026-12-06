# 用户 Agent 接入

实现日期：2026-12-06。交付按实际产品能力核对，不以旧版本编号或测试样例数量作为门槛。

## 产品路径

进入“选餐助手”，描述预算、口味和想吃的餐品。Python 通过原生工具调用查询 Java，生成同店草稿、取得服务端报价，再把结构化卡片发布到会话。卡片展示餐品/规格/数量、店铺、券、全部费用、地址与模拟 ETA。

独立草稿不修改购物车，不创建订单或预占库存。用户点击“确认并支付”后，Java 在同一 MySQL 本地事务中创建订单、钱包付款、更新库存/券、记流水、绑定卡片并保存幂等结果。余额不足等中途错误整体回滚。响应不明时按原键查询/重试，不重复扣款。

改价、过期、缺货、券失效需要重新核价或选餐，不能静默按新价格付款。新卡片需用户再次确认。新方案替代旧报价卡片，历史仍可查看。付款后的履约和退款状态从真实订单读取。

## 启动与 Settings

需要 Java 21、Node/pnpm、Python 3.12+ 及运行中的 Docker Linux 引擎。

```powershell
.\scripts\bootstrap.ps1
.\dev.ps1 start -Background -NoOpen
```

可单独运行 scripts/bootstrap-agent.ps1，在 .tools/agent-venv 安装固定依赖并生成本机内部鉴权凭据。内部凭据保存在未提交的 .runtime/control/settings.json 和 .env；模型 Key 不写入这些文件。

管理面板的“模型 Settings”按日常/验收环境配置：API 协议（Responses 或 Chat Completions 兼容）、Base URL、模型名称、API Key、启用状态及调用限制。保存后运行“测试已保存配置”，验证真实工具调用和结果回传。Key 不回显，留空保留现值，可显式清除。

非敏感配置按版本保存；模型 Key 仅保存在当前 Python Agent 进程的内存中，停止或重启后必须重新输入。Java 的配置、任务领取和历史记录只有凭据引用，没有 Key。模型未配置/不可用时可手动点餐；已有有效卡片付款不依赖模型在线。

Key 从管理员输入框经本机 Node 入口直接进入 Python 内存，Java 只保存地址、模型名、限制和引用。输入框提交后立即清空；查询只返回本次运行 hasKey。更换地址不能沿用旧 Key，远程模型强制 HTTPS，只有本机回环服务允许 HTTP。开发与验收的 Python 进程和内部身份分别配置；Vite/构建进程不继承 Key 或服务端凭据。完整边界见 [API Key 生命周期与边界](API%20Key生命周期与边界.md)。

本机 Agent 监听 18100（日常）和 18101（验收），与对应 Java 8080/18080 通信。Python 源码修改后重新启动应用进程；Java 沿用自动编译。全 Docker 通过 agent/Dockerfile 和 Compose 启动；首次运行前执行 node scripts/prepare-agent-env.mjs 生成 .env 内部凭据。

## 实现职责

- CheckoutService：手动购物车与 Agent 共用真实报价，保留定价、库存、钱包规则。
- AgentRunService / AgentStore：会话、任务、模型上下文、工具步骤、持久事件。
- AgentToolService：校验租约、步骤、参数白名单、归属后调用业务。Python 无交易表写权限及支付工具。
- AgentCardService：草稿、报价和卡片版本；AgentCheckoutService：用户授权后的原子交易。
- ModelSettingsService：非敏感配置、内存凭据可用状态及能力探测；管理身份与 worker 身份独立，不替代浏览器会话/CSRF。
- agent/chilema_agent：两种协议适配、共用工具契约、HTTP 客户端、流式回复和有界 LangGraph；图状态与业务步骤通过 Java/MySQL 保存。
- ChatPanel：会话和卡片；CheckoutFees 与手动结算共用。

V4/V5 Flyway 迁移添加模型配置和 Agent 数据，V6 删除历史密文字段、改为凭据引用；V7 增加工具步骤状态和会话预算版本，V8 从旧卡片的结构化预算保留会话约束（不解析历史文字）。等待模型不持有事务/Redis 锁；任务用 30 秒数据库租约、续期、递增 lease_version 协调，写入校验版本阻止旧执行器覆盖。已提交工具按稳定 stepId 去重。SSE 从数据库按 seq 补读，刷新可恢复历史及当前卡片。文字增量用于实时展示；最终消息和卡片持久化补读，不逐 token 写数据库。

M2B 已增加跨会话画像、记忆、忘记闭环、两个按需技能和用户确认偏好提案，详见 [M2B交付与验证](M2B交付与验证.md)。持久化统一在 Java，Python 不持有数据库账号。LangGraph 无独立 Saver，不承诺任意图节点的精确恢复；业务步骤可重放、写入幂等。

每轮还会提供最近五张卡片的餐品和当前订单引用，支持“上一份再来”与订单追问；详细收货地址不进入该上下文。历史价格仅供理解，重买仍需查询菜单并重新报价，订单状态通过 read_order 再确认。

## 验证与当前边界

```powershell
.\verify-agent.ps1 offline      # 无容器：MVC/Security、密钥、协议、恢复、构建、UI 合约
.\verify-agent.ps1 integration  # 真实中间件，拒绝跳过报告
.\verify-agent.ps1 engine       # 实际 Java/Python/数据库 + 本机受控模型，无真实 Key
.\verify-agent.ps1 m2b          # 画像、技能、记忆、实际进程重启、忘记屏障和钱包闭环
.\verify-agent.ps1 live         # 环境启动且验收 Settings 配好真实模型后：完整回路
```

offline 浏览器检查使用独立 HTTP fixtures，覆盖卡片、过期再次确认、付款响应丢失、历史恢复和管理配置，不能证明真实数据库扣款。Java HTTP 鉴权检查使用真实 MVC/Security 过滤器及模拟业务依赖，验证服务身份隔离、CSRF 和会话用户归属。

真实中间件集成覆盖草稿不干扰购物车、不提前占库存、原子付款回滚、重放、改价再次确认、用户隔离及过期 worker 隔离。live 命令只在新建验收账号/店铺上运行，检查真实模型的偏好提案与人工确认、跨会话记忆实际用于推荐、技能加载、报价、并发重复付款和对账，最后退款并检查忘记屏障；产生实际模型用量，不随普通回归自动执行。

2026-12-06 引擎恢复后的实际验证：MySQL 8.4、Redis、RabbitMQ 集成通过，V1–V6 Flyway 迁移成功执行，业务集成没有跳过项。真实配置的 Chat Completions 模型完成工具能力探测，并在新建验收数据中生成含优惠的 23 元报价卡片、并发重复结算得到同一订单、只扣款一次、钱包/库存对账无差异，退款后历史卡片显示 REFUNDED。经过用户端代理的 SSE 根据 Last-Event-ID 补读到付款后的卡片事件。Responses 协议仍以离线适配器检查为证据，不声称已用当前供应商实测。

真实集成修复了仓储代理字段访问导致的空值；实时检查修复了 LabJournal 缓存 SSE 响应导致的推送阻塞。当前运行结果保存在忽略目录 .runtime/agent-integration.log 与 .runtime/control/agent-live-verification.json，不包含模型 Key。测试数据均为新建验收账号和店铺；不修改日常用户数据。

连续对话也已用真实模型验证：退款后追问“上一单退款了吗”，新任务从最近卡片取得订单引用，调用 read_order 后保存回复，并且没有生成新卡片。执行器明确限定只处理最新消息，避免把历史已完成的选餐重复作为待办。

## 引擎边界修复

工具 Schema 从 contracts/agent-tools.schema.json 同时装入 Java 和 Python。Java 对原始 JSON 的整数、字符串、对象和数组做严格校验，小数不能被截断成 SKU 或数量。预算语义由 Agent 提取，通过 set_constraints 保存为会话预算与版本；Java 不扫描历史文字猜测预算。预算变更会使旧未支付卡片失效，旧预算报价也不能重新发布；报价只采用引擎的当前约束。

每个工具步骤先独立提交 PENDING 和一次配额，再执行业务。参数/业务拒绝回滚后记为 FAILED；未知数据库结果保持 PENDING。Python 只有拿到 Java 的终态封装才移除 pending，恢复时先按原 stepId 读取结果，配额满也不会阻止已执行步骤重放。计数和是否已有卡片以 Java 返回为准。

创建消息只读取模型元数据，不在用户行锁中等待 Python 的可用性检查。所有 worker 写入受截止时间保护，迟到最终回复不会写进会话；Java 独立扫描并结束超时任务。

本轮真实中间件回归通过，包括 SQL 故障回滚后的原步重试、失败仅计一次、严格参数、30→50 元预算变更及旧卡片失效、旧卡片预算迁移与显式取消预算、截止时间全部入口和迟到回复。engine 命令使用本机受控模型经过真实 Python、Java 和数据库，完成两轮报价、旧卡片拒付、幂等钱包结算、对账及退款；不会使用供应商 Key，结束后恢复验收模型元数据。

Java 镜像已构建通过。Python 镜像本轮因 Docker Hub 的 python:3.13-slim 基础镜像连接超时未能完成构建验证；本机 Python 运行和上述完整 HTTP 链路已验证。
