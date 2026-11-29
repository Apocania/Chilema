# V1 业务 API → Python tool 适配契约

Python Agent 在 M2 接入；V1 不需要 Python 或模型 key。接口实现位于 Java，运行后 OpenAPI 为 `/api/openapi`，交互文档为 `/api/docs`。

| 后续 tool                       | V1 API                                                     | 结果                                          |
| ------------------------------- | ---------------------------------------------------------- | --------------------------------------------- |
| search_menu                     | GET /api/v1/menu?q=...&storeId=...                         | 商品、SKU、价格分、库存提示、商品描述         |
| get_store_menu                  | GET /api/v1/stores/{id}/menu                               | 店铺及菜单                                    |
| read_cart                       | GET /api/v1/cart                                           | 单店购物车、version                           |
| prepare_cart                    | PATCH /api/v1/cart                                         | 带 version、skuId、quantity、note；返回新版本 |
| list_coupons / claim_coupon     | GET /coupons、POST /coupons/{id}/claims（均带 /api/v1）    | 模板与用户券的状态                            |
| quote_cart                      | POST /api/v1/quotes                                        | addressId、couponId；返回 quoteId、时效与快照 |
| present_order_card              | 按 order-card.schema.json 发结构化事件                     | 使用 quote.snapshot，不执行交易               |
| read_order / read_action_result | GET /orders/{id}、GET /operations/{operation}/by-key/{key} | 读取真实结果，处理响应不明                    |

用户点击卡片提交调用 POST /api/v1/orders，字段为 quoteId、cartVersion，头部带 Idempotency-Key。提交结果为待支付订单；用户随后自主点击支付，模型不持有支付工具。

prepare_cart 的请求体应完整包含 version、skuId、quantity、note、replaceStore；普通加购使用 replaceStore=false，跨店切换需要用户明确同意后传 true。报价请求完整传 addressId、couponId（不用券时为 null）。登录或退出后 Java 会轮换 CSRF，调用方必须重新获取令牌；业务请求期间令牌稳定。

V1 用户请求使用同源 HttpOnly session cookie 与 X-XSRF-TOKEN。M2 上线前实现 Java→Python 服务身份和短时任务凭证；不把浏览器会话 cookie 交给模型，不允许 Python 直接写交易表，也不把 V1 账号 cookie 简单当成长期 Agent 服务凭据。

金额统一为人民币整数分。购物车版本冲突、报价失效/变化、库存不足、券失效返回明确 code；需要重新报价及用户确认。事务结果不明先按原幂等键查询，再决定重试。

后续内部扩展端口：CatalogManagement（菜单/库存维护）、FulfillmentPort（接单与备餐）、DeliveryAssignmentPort（配送任务归属）。必须复用现有状态转换与库存预占规则；首期由模拟履约实现驱动。
