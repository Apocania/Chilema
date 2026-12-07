# 用户 Agent 工具与交易边界

工具参数的唯一契约是 `agent-tools.schema.json`，Python 和 Java 都读取同一文件。Python 解析模型协议并转发参数；Java 在类型转换之前严格校验，再以事务执行业务。不把整个 OpenAPI 暴露给模型。

| Tool               | 参数                                            | Java 行为                                      |
| ------------------ | ----------------------------------------------- | ---------------------------------------------- |
| list_stores        | 无                                              | 店铺、营业状态、费用、模拟 ETA                 |
| search_menu        | query、storeId 或 null                          | 商品、SKU、价格分和库存提示                    |
| get_store_menu     | storeId                                         | 店铺菜单                                       |
| list_coupons       | storeId                                         | 券模板、用户券 ID 和领取状态                   |
| claim_coupon       | couponId（模板 ID）                             | 免费领券，唯一约束去重                         |
| set_constraints    | budget（分或 null；null 表示不限）              | 按当前任务更新会话预算版本，使旧未支付方案失效 |
| set_meal_constraints | maxSpiceLevel、excludedIngredients、mealPeriod、latestArrivalAt（UTC） | 保存本次口味参考与结构化条件；辣度由模型匹配 SKU，食材排除及到达时间仍由引擎复核；不会写成长期偏好 |
| read_relevant_memory | query、mealPeriod、kind | 当前用户有效记忆 Top-5，最多 5000 字符，附来源及可采用提示 |
| recommend_menu | query、limit、memoryIds | 硬条件过滤，再按画像、价格及 ETA 排序；返回真实采用的记忆与候选估价 |
| load_skill | skillId、purpose | 仅读取注册的技能；正文按需加载，同任务固定版本和哈希 |
| propose_preference | key、value、scene | 生成来源绑定本轮用户消息的待确认提案；工具不能确认保存 |
| quote_selection    | items、addressId、couponId（用户券 ID 或 null） | 按引擎保存的会话预算核价                       |
| present_order_card | quoteId、reason                                 | 发布当前任务有效报价卡片                       |
| read_order         | orderId                                         | 查询当前会话绑定订单                           |

items 每项包含 skuId、quantity（1–99）、note。价格、身份、权限、幂等键不由模型填写。预算包含包装配送；Agent 通过 set_constraints 提交最新用户预算，Java 保存预算与版本，quote_selection 不接受自行填写的预算；一次结算一家店；允许免费领券，付款始终由用户点击。

菜单返回商品的 `specGroups`（PORTION / SWEETNESS / SPICE / ICE，各组选项 ID 与显示名）以及每个 SKU 的 `specValues` 映射。一个可售组合对应一个 SKU。模型从商家实际提供的组合中选择 `skuId`，继续调用原 `quote_selection`，不新建组合、不以备注代替不存在的选项。Java 校验组合归属、可售状态、库存、价格和交易，不比较辣度档次。具体配置和版本边界见[商品规格与组合点单](../docs/商品规格与组合点单.md)。

统一工具入口为 `POST /internal/agent-worker/runs/{runId}/tools`，带执行器注入的 leaseVersion、稳定 stepId、name、arguments。Java 校验租约、会话修订、截止时间和归属；为新步骤独立提交 PENDING 记录并扣一次配额，再在业务事务中执行。成功保存 SUCCEEDED；确定的参数或业务拒绝在回滚业务后保存 FAILED；数据库或网络未知结果保持 PENDING，由原 stepId 核实或重试，不能交给模型当作确定失败。

返回 `{stepId,outcome,result,toolCount,cardReady}`。结果与配额由 Java 裁决：重复步骤不额外计数，配额已满仍可读取原步骤结果；Python 不再维护另一份工具计数。模型只消费终态 result，HTTP 5xx、响应中断或无效封装保留 pending。

worker 使用 X-Agent-Worker，管理配置使用独立 X-Agent-Admin，两者不授权浏览器付款。浏览器继续使用 HttpOnly 会话 Cookie 和 CSRF。

共 14 个工具。recommend_menu、quote_selection、present_order_card 前需本任务加载 meal-selection；免费领券、用券报价前需 coupon-selection。原始菜单、订单查询无需加载无关技能。Skills 不增加权限，也不执行脚本。

Python 图在每次模型调用前通过 `POST /internal/agent-worker/runs/{runId}/context` 读取当前约束、画像控制修订和技能目录。记忆 ID 由 Java 复核归属和有效性，模型没有 userId 参数。永久偏好只可由用户会话调用 `/api/v1/me/preference-proposals/{id}/confirm`，需 CSRF、预期修订和 Idempotency-Key。

用户修改、忘记或暂停学习会提高控制修订，隔离旧任务和未付卡片。新任务重建模型上下文；旧偏好工具结果不能由旧 checkpoint 继续使用。普通行为只提高投影修订，不取消正在点餐的任务。

手动购物车与草稿共用 CheckoutService。报价不创建订单、不预占库存、不修改购物车。quotes 用 source_type/source_id/source_version 区分来源；卡片使用 schemaVersion 2。模型只提交 quoteId 和说明，商品、金额、店铺、券及完整地址由服务端读取；给模型的报价仅保留地址 ID。

用户调用 `POST /api/v1/agent/cards/{cardId}/checkout`，以 `{cardRevision}` 和 Idempotency-Key 确认付款。Java 同一事务创建订单、钱包付款、记账、更新库存/券、绑定卡片、写 Outbox 和幂等结果。余额不足等错误整体回滚，不遗留本次待支付单。返回现有 Order 视图。

结果不明通过 `GET /api/v1/operations/AGENT_CHECKOUT/by-key/{key}` 查询，重试复用原键及原 cardRevision。改价、过期、缺货或券失效不能静默付款；`POST /api/v1/agent/cards/{cardId}/refresh`（`{cardRevision}`）重新核价并递增卡片版本，需再次点击确认。换菜/券通过新草稿卡片替代旧方案。

用户会话入口为 `/api/v1/agent/conversations`，支持创建、列表、消息、取消、历史、事件补读及 SSE。事件有递增 seq。任务、模型上下文和待执行工具持久化到 MySQL；租约重领后复用原步骤键；Python 进程重启还需重新设置本次 Key。等待模型时不持有数据库事务或 Redis 锁。

模型协议、地址、模型名、API Key 和任务限制从管理员 Settings 配置。Key 仅保存在当前 Python Agent 进程内存中，停止或重启后必须重新输入；Java 只保存非敏感配置和凭据引用。普通查询只返回本次运行的 hasKey，模型上下文和业务事件不含 Key。远程模型必须使用 HTTPS。

任务的心跳、checkpoint、增量、工具调用均统一检查引擎截止时间；迟到的最终回复被收敛为 RUN_TIMEOUT，Java 后台扫描独立处理超时，不依赖 Python 主动结束。创建消息不在用户行锁内查询 Agent 的 Key 可用状态，Key 不可用由 Python 返回明确失败。
