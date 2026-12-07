# M2B：实现、操作与验证

实施日期：2026-12-06。按“基础补齐与 LangGraph → 画像及推荐 → 记忆与忘记 → 技能及偏好卡片 → 完整链路验证”完成。选型和范围依据 [已对齐方案](M2B实施方案与技术选型.md)，验证按实际产品行为核对，不以历史版本表或测试数量判定完成。

## 1. 用户可以做什么

“我的偏好”支持查看来源与时间、设置明确偏好、忘记、允许重新学习、开关个性化/学习、清空并暂停学习、查看和删除跨会话记忆。推荐预览使用当前菜单与 Java 规则，不需要调用模型。

在选餐助手说“以后偏好轻食”会产生待确认提案；点击“保存为长期偏好”后才会保存。提案 15 分钟有效，过期或偏好修订变化后不能确认。点击“仅用于本次 / 忽略”不会形成长期偏好。“今天不吃辣”等要求通过结构化工具保存在当前会话条件中。

新会话能够召回有来源的偏好和选餐经历，并把有效 memoryId 用到 recommend_menu 的实际排序。价格、库存、券、费用和 ETA 仍需重新查询、报价。用户在卡片上确认并支付，继续使用现有模拟钱包。

## 2. 实际模块与数据流

```mermaid
flowchart LR
  Web[React 用户会话 / CSRF] --> Engine[Java 引擎]
  Agent[Python 有界 LangGraph] -- 当前上下文与 14 个工具 --> Engine
  Agent -- HTTPS / 内存 Key --> Model[配置的模型]
  Engine --> Business[菜单 / 报价 / 卡片 / 钱包]
  Engine --> Profile[画像控制 / 推荐 / 记忆 / Skills]
  Business --> DB[(MySQL)]
  Profile --> DB
  Profile --> Cache[(Redis 30 秒排序输入缓存)]
  Business --> Outbox[事务 Outbox]
  Outbox --> MQ[RabbitMQ 独立画像队列]
  MQ --> Projection[有界证据重算]
  Projection --> Profile
```

| 模块 | 实际封装与边界 |
| --- | --- |
| graph.py / runner.py | StateGraph 刷新上下文、模型调用、先存 pending、执行工具和结束；续租、截止时间、轮数及工具上限。无独立 Saver，恢复权威在 Java/MySQL |
| BehaviorEventService | 服务端判定 HUMAN/AGENT、REAL_USAGE/TEST，校验商品与订单来源，eventId 去重；曝光不产生负偏好 |
| ProfileProjectionService / ProfileMessaging | 点击、人工加购、有效付款权重 1/3/5；近期 7 天、长期 90 天衰减，按来源重算；退款撤销强证据，不按消息次数叠加 |
| ProfileService / PersonalizationStore | 显式设置、控制修订、学习边界、抑制规则；JdbcTemplate 参数化 SQL、用户行锁与事务。原交易仓储继续复用 MyBatis |
| PreferenceResolutionService | 系统/业务规则、本次要求、确认偏好、软画像的优先级；食材排除不可被自动解除，属性未知返回明确拒绝 |
| RecommendationService | 营业/库存/食材/时间校验后，画像、价格、ETA 排序；同店/类目优先保持多样性，候选不足时补齐；估价不等同最终报价 |
| MemoryService | 有来源的结构化偏好、已付款且未退款的选餐经历；MySQL 当前用户 Top-5、总量最多 5000 字符，无 Embedding 或向量库 |
| SkillRegistry | 仅读取注册的 meal-selection / coupon-selection；先给目录，load_skill 按需返回正文并保存版本/哈希。无技能脚本、任意路径或外部市场 |
| PreferenceProposalService | 模型只创建待确认补丁，来源绑定本轮用户消息；确认必须由登录用户通过 CSRF、修订和幂等键完成 |
| ProfilePanel / ChatPanel | 偏好管理、记忆来源、忘记、提案卡；SSE 展示工具、技能和记忆事实，不展示隐藏推理 |

V9 增加商品属性、行为序号和会话临时条件；V10 增加画像、证据、修订、抑制、记忆、提案、技能加载记录及任务/卡片控制修订。沿用既有 MySQL，不给 Python 数据库凭据。既有迁移不重写。

## 3. 忘记与恢复的实际语义

忘记偏好在同一事务中清理对应画像与可检索派生记忆、写最小抑制标识和事件边界、提高 control_revision、取消旧修订活动任务、失效未付 Agent 卡片。旧 Worker、旧 pending、历史工具结果和旧确认重放不能重新应用该偏好。新任务重建模型上下文；聊天展示历史与模型工作上下文分开。

“允许重新学习”只允许之后的新事件形成推断，不重新吃回被忘记前的事件。清空并暂停学习清除可检索画像/记忆并暂停行为学习；已支付订单、钱包和聊天历史保留。删除一条选餐经历只抑制该来源记忆，不删除订单。

control_revision 用于用户控制，projection_revision 用于行为统计；普通点击不取消点餐任务。Redis key 带用户、两个修订和餐段，短 TTL；报价、结算和工具写入仍检查数据库修订。缓存失败回源，不能因缓存中有旧值就绕过控制。

## 4. 错误与兜底

| 情况 | 已实现行为 |
| --- | --- |
| 冷启动、关闭个性化或无相关记忆 | 按当前要求与中性规则推荐，不编造喜好 |
| Redis 不可达 | 回源 MySQL；已确认食材排除继续检查 |
| MQ/画像消费者失败 | 原事件及 Outbox 保留；独立重试队列延迟 5 秒，有限重试后失败队列；30 秒数据库补扫、小时衰减维护 |
| 参数、权限或业务拒绝 | Java 回滚业务后保存确定失败；同一步不重复计配额 |
| 工具网络/数据库结果未知 | 保留 PENDING，续租恢复按原 stepId 核实或重试，不能当作确定成功/失败 |
| 用户改偏好、忘记与旧任务竞争 | 旧租约/修订被拒绝；界面提示按新偏好重新发起 |
| 画像投影持锁与任务续租并发 | 现有画像的读取不申请写锁，心跳可读取已提交控制修订并继续续租；控制修改仍锁定画像并隔离旧任务 |
| 食材属性未知或引擎硬条件不满足 | 不发布声称满足要求的方案，需调整条件或重新选择 |
| 技能版本/哈希变化 | 明确结束旧任务，请求重新发起；不把新正文当作旧版本 |
| 重复确认、过期提案、越权确认 | 重复确认不重复应用；过期/旧修订/他人请求拒绝 |
| 模型失败或本次进程无 Key | 显式提示；规则推荐、偏好管理、已有有效卡片及手动交易仍可使用 |
| 付款响应丢失、改价、缺货或券失效 | 原键查询/重试；需重新核价时再次确认，不静默按新价扣款 |

## 5. 验证入口与证据

先执行 scripts/bootstrap-agent.ps1 安装锁定的 LangGraph 等依赖，再启动 dev.ps1。Flyway 自动迁移；保留原用户数据。首次模型调用或 Python 重启后，需要在管理员“模型 Settings”输入本次 Key。

```powershell
.\verify-agent.ps1 offline
.\verify-agent.ps1 integration
.\verify-agent.ps1 engine
.\verify-agent.ps1 m2b
.\verify-agent.ps1 live
```

| 检查 | 结果与范围 |
| --- | --- |
| offline | 密钥流转与子进程隔离、真实 MVC/Security、Python 两种协议/步骤恢复、客户端响应丢失、构建、桌面/手机界面合约通过。界面合约使用隔离 HTTP fixtures，不冒充真实扣款证据 |
| integration | 真实 MySQL/Redis/RabbitMQ 下验证画像重算、重复事件、退款撤销、硬条件、用户隔离、控制边界、旧租约、提案确认与技能规则；命令拒绝“跳过容器测试”的结果 |
| engine | 实际 Python/Java/数据库，受控原生工具模型：预算更新、旧卡拒付、幂等付款、对账和退款通过 |
| m2b | 实际 Python/Java/数据库与 MQ，受控模型；真实停止并重新启动应用进程后，记忆 ID 保留、Key 清空、新会话使用记忆；旧卡拒付、用户隔离、付款/退款、忘记与旧确认重放通过 |
| live | 2026-12-06，最终 Java 清理重编译后复验通过。实际配置的 Chat Completions 模型生成偏好提案，人工确认前无长期设置；新会话召回并实际用于推荐、加载选餐技能；23 元卡片、并发重复付款一笔账、SSE 补读、对账零差异、退款追问读取真实订单；忘记后旧确认不复活 |

本机原始报告在忽略目录：.runtime/control/m2b-engine-verification.json、agent-live-verification.json，以及 .runtime/m2b-final-*.log。报告记录事实和业务 ID，不包含 Key。真实模型只使用新建隔离验收账号、模拟店铺与钱包；测试数据不混入日常画像。

Java 最终 Docker 镜像构建通过，包含两个 SKILL.md 和共享工具 Schema。Python Docker 镜像未完成构建验证：Docker Hub 的 python:3.13-slim 元数据 HTTPS 连接超时；没有改用不可信镜像或关闭 TLS。本机 Python 实际 LangGraph 与完整链路已验证。Responses 协议有适配器检查，未声称用当前供应商实测。

## 6. 凭据与交付边界

模型 Key 继续只经管理员输入 → 本机 Node 配置入口 → Python 内存凭据库 → HTTPS 模型请求。Java、MySQL、图状态、记忆、技能日志和仓库无模型 Key；Python 停止/重启后必须重输。地址、模型名等非敏感元数据保留。见 [Key 生命周期与边界](API%20Key生命周期与边界.md)。

本期没有引入 Mem0、Embedding、向量库、多 Agent、商家权限或真实支付。技能不会授予支付/退款/确认偏好的能力。首期结构化食材是模拟数据，不作为真实营养或过敏保证。仓库扫描检查当前可发布候选与本机凭据匹配，不等同 Git 全历史密钥审计。

商品规格版本起，辣度、甜度与冰度由模型匹配商家可售 SKU。Java 不再比较商品级辣度数值，旧 SPICE 推断及相关记忆停用；用户明确的辣度偏好仍交给助手参考。付款画像继续记录实际商品和店铺依据，其他遗忘及退款规则不变。详见[商品规格与组合点单](商品规格与组合点单.md)。
