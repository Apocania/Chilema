# 吃了吗 · V1 + 本地验收工具

Java 交易核心 + React 消费者应用。浏览、选餐、单店购物车、优惠试算、待支付订单、模拟钱包、退款、超时释放与模拟送达。Python Agent 在后续阶段通过相同业务 API 接入。

**V1（M0 + M1A）已完成本地运行验收：23 项 Java、10 项客户端、6 项桌面/手机 E2E 通过，10 组真实运行与故障检查通过。详情见 [V1交付验收记录](docs/V1交付验收记录.md)。**

随后完成本地开发管理与独立管理员验收工具，包括 11 类场景和真实 k6 压测。原计划 M1B 要求的共享基础设施双 API / 双 worker 完整演练尚未完成；当前状态和缺口见 [版本状态与后续计划](docs/版本状态与后续计划.md)。管理面板完整运行已在 Windows 验收；全 Docker 路径与 Linux CI 配置另见下文。

源码采用 [MIT](LICENSE)，第三方材料保留 [原许可](THIRD_PARTY_NOTICES.md)。协作前阅读 [贡献指南](CONTRIBUTING.md)、[安全说明](SECURITY.md) 和 [公开仓库准备记录](docs/公开仓库准备记录.md)。原需求 PDF、实际环境配置、运行目录和原始业务报告不随仓库发布。

## 日常启动与热更新

Docker Desktop 运行 Linux 容器；本机需要 Java 21、Node 24、pnpm 10。首次准备依赖：

```powershell
.\scripts\bootstrap.ps1
.\scripts\install-k6.ps1
```

之后在项目根目录使用：

```powershell
.\dev.ps1 start                 # 前台运行，自动打开管理面板和就绪后的用户端
.\dev.ps1 start -Background     # 后台运行，关闭终端后继续服务
.\dev.ps1 status
.\dev.ps1 logs
.\dev.ps1 stop                  # 停止本项目应用进程，保留中间件与数据
.\dev.ps1 stop -WithInfrastructure  # 连同本项目两套中间件一起停止，保留数据卷
```

不希望自动打开网页时添加 `-NoOpen`。前台 `Ctrl+C` 会清理管理器、代理、Java 和 Vite 子进程；重复启动会复用当前管理器。脚本自动启动 Docker 中间件，Java/Vite 使用本机进程，**无需在本机安装 MySQL、Redis、RabbitMQ**。会停止原 Compose 的 API/Web 容器，避免与本机 Java 争抢端口。

- [日常用户端](http://127.0.0.1:5173)：Java 8080，复用原 `chilema` 数据库。
- [管理员面板](http://127.0.0.1:4180)：账号 `admin`，首次默认密码 `chilema-admin123`。首次启动前可通过 `LAB_ADMIN_PASSWORD` 环境变量或 `.env` 设置密码；之后使用已持久化的密码。
- [独立验收用户端](http://127.0.0.1:5174)：场景面板的专属入口自动建立测试会话。Java 18080 经故障代理 18081 接入，使用 `chilema_lab` 数据库和独立中间件数据卷。

修改前端源码后 Vite 热更新；修改 `backend/src/main/java` 或 `resources` 后自动编译并通过 DevTools 重启 Spring 上下文，编译失败保留日志并在面板标红。修改依赖、启动器或 Compose 配置后需停止并重新启动；新增 Flyway 迁移，勿改写已执行的迁移文件。自动验收与压测期间暂停 Java 自动编译，结束后可在面板点击“重新编译”。

## 管理员验收面板

面板包含环境总览、业务数据、请求追踪、场景实验、性能压测与验收报告。日常库只读；造数、故障和压测都进入独立验收环境。可以分页查看订单、库存、钱包及流水等 18 张业务表，查看钱包/库存对账差异，按任务关联真实请求、耗时、状态码和请求 ID。请求正文会隐藏凭据，登录正文不采集。

“构造场景 → 打开本场景用户端 → 按步骤点击 → 核对实际结果”可看到真实故障及数据证据，也可点击“自动验收”。支持余额不足、库存竞争、报价过期、订单过期、重复付款、支付事务回滚、退款、Redis 停机、MQ 停机、付款成功后响应丢失、菜单慢响应共 11 类场景。故障最长 120 秒自动恢复，也可手动恢复；管理员服务独立于业务 API，重启后会处理遗留故障。

Redis/MQ 停机作用于整个独立验收环境，其余条件作用于本次测试数据或请求。每次运行新建测试账号、店铺、商品与库存；测试记录保留，不会使用日常演示账号扣款。一次只运行一个测试、压测或故障任务。

压测使用本机真实 k6 进程，可选择菜单读取、完整交易（付款后退款）、并发重复付款（去重后退款），参数为 1–50 并发用户、5–120 秒。显示实时请求量、RPS、P95/P99、失败率和曲线，支持停止；结束后核对钱包、库存和付款去重，导出 HTML、JSON 与 k6 图表报告。这些指标用于本机比较，不能直接当作线上容量承诺。

“验收报告”页可启动客户端构建、真实 Java 容器回归、桌面/手机交易页面回归。相同入口也可从命令行调用：

```powershell
.\verify.ps1 quick             # 10 项客户端测试 + TypeScript/生产构建
.\verify.ps1 backend           # 23 项 Java，包含 14 项真实中间件集成测试
.\verify.ps1 browser           # 6 项桌面/手机消费者交易回归
.\verify.ps1 admin-browser     # 6 项管理员与用户端跨窗口点击回归，独立运行
.\verify.ps1 cases             # 11 类业务/故障自动验收
.\verify.ps1 load              # 2 并发、10 秒交易压测
.\verify.ps1 full              # 场景、鉴权、隔离、热重载、业务恢复、三类压测
node control/verify-lifecycle.mjs  # 主动中断管理器，验证重启恢复与压测进程回收
node control/verify-compile.mjs    # 连续编译排队、编译期间拒绝开始压测
```

先启动环境再验收。`admin-browser` 自身需要在面板里构造任务，因此作为独立命令执行，不放入面板的任务锁中。当前 Windows 默认复用已安装的 Edge；也可通过 `E2E_BROWSER_CHANNEL` 指定。任务、报告和本地管理员凭据保存在 `.runtime/control`，不提交源码；单个浏览器检查的交互报告可从报告列表打开。实施说明与实际证据见 [管理员验收面板实施与验收](docs/管理员验收面板实施与验收.md)。

## 全 Docker 运行

这是保留的打包验收方式。先执行 `.\dev.ps1 stop` 释放 8080 端口，再运行：

在项目根目录运行：

```powershell
docker version
docker compose up -d --build
docker compose logs -f api
```

等待 API 健康后，打开 [点餐页面](http://127.0.0.1:3000)。[API 文档](http://127.0.0.1:8080/api/docs)、[OpenAPI JSON](http://127.0.0.1:8080/api/openapi)、[健康状态](http://127.0.0.1:8080/actuator/health)。

演示账号：`demo`、`demo2`；默认密码 `chilema123`。每个账号开户赠送模拟余额 500 元，登录与服务重启不会重复发放。可以在首次启动前复制 `.env.example` 为 `.env` 修改本地配置。

新克隆的仓库不带本机订单、数据卷或会话；首次启动会生成演示账号与菜单。自动验收使用独立测试账号。

端口：Web 3000、API 8080、MySQL 13306、Redis 16379、RabbitMQ AMQP 15673、RabbitMQ 管理页 15672；全部只绑定本机回环地址。中间件的数据卷属于 Compose 项目 chilema。

常规停止为 `docker compose down`，保留数据。**只有确定演示数据可丢弃时**，使用 `docker compose down --volumes` 清空本项目的数据卷，然后重新启动；该操作会删除已有用户订单和钱包流水。

Docker Hub 直连超时时，可先运行 `.\scripts\cache-docker-images.ps1 -Registry docker.m.daocloud.io`，再执行启动命令。该脚本通过 [DaoCloud 公共缓存](https://github.com/DaoCloud/public-image-mirror)下载相同固定版本并保留原镜像标签，不修改系统代理或 Docker Desktop 配置。首次 Java 镜像构建需要下载 Maven 依赖，后续构建复用缓存。

## 本地开发与检查

环境：Java 21、Node 24、pnpm 10。Maven 3.9.16 已通过官方 Wrapper 固定。

```powershell
.\scripts\Test-M0.ps1
.\scripts\bootstrap.ps1
.\scripts\maven.ps1 -B -ntp test
pnpm --dir frontend test:api
pnpm --dir frontend build
```

已有 Maven 或使用 CI/Linux 时，可用 `backend/mvnw -f backend/pom.xml -B -ntp verify`。工作区脚本将 Maven 与依赖缓存放 `.tools` / `.cache`，无需全局安装 Maven；这两个目录不提交。

日常联调优先使用上文 `dev.ps1`，会同时维护日常开发和独立验收环境。原始的 `docker compose up -d mysql redis rabbitmq`、Maven 与 Vite 单独启动方式仍可用，需自行处理环境变量与端口冲突。

## 验证范围

- `PricingTest`：预算包含包装配送、优惠门槛、叠加上限、非法数量及整数溢出。
- `QuoteFingerprintTest`：字典字段顺序与整数类型差异不误判改价；真实价格/数量变化使指纹失效。
- `frontend/tests/api.test.mjs`：响应正文损坏或中断、结果查询与原请求重试、未核实交易拦截、明确拒绝和 CSRF 初始化失败。使用模拟网络检查客户端恢复行为，不替代真实支付联调。
- `BusinessIntegrationTest`：14 项真实 MySQL/Redis/RabbitMQ 测试，检验下单与退款对账、券与库存释放、重复报价提交、最后一份库存、越权、消费去重、20 次并发付款、两个 JVM 争同一 Redis 锁、过期关闭、支付跨越到期时间、支付/关闭竞争、改价、故障注入事务回滚和履约状态约束。缺 Docker 时明确跳过，运行 `node scripts/assert-integration-tests.mjs` 会拒绝跳过结果。
- 消费者浏览器 E2E 使用真实应用，无接口拦截或伪造响应。全 Docker 应用启动后运行 `pnpm --dir frontend exec playwright install chromium`，然后 `pnpm --dir frontend test:e2e checkout.spec.ts`。本地管理环境使用上文 `verify.ps1 browser`；管理员面板 E2E 使用 `verify.ps1 admin-browser`。
- GitHub Actions 已配置测试、构建、Compose 和桌面/手机 E2E，并检查容器测试报告确实执行且全部通过；跳过容器测试会使检查失败。未建立远端或触发 CI，文件存在不等于云端已通过。

本机已有 Edge 时，可以用 `$env:E2E_BROWSER_CHANNEL='msedge'; pnpm --dir frontend test:e2e` 直接验收；默认仍使用 Playwright Chromium。E2E 在 Compose 数据库创建独立 `e2e-*` 账号并通过真实页面交易；测试订单保留，送达单会消耗模拟库存，重复执行前应确保库存充足。

完成浏览器测试后，执行 `node scripts/verify-runtime.mjs --faults` 验证真实 HTTP 幂等、报价过期、自动关闭、消费重试与死信、MQ 断连补发、Redis 回源和全服务重启恢复。该命令会短暂停止/重启 **chilema 项目服务**，使用独立 `audit-*` 账号，保留既有数据；测试毒消息会保留在 `chilema.failed` 供检查。结果写入 `.runtime/verification.json`，不记录密码或会话凭据。不带 `--faults` 时只执行普通交易验收。

故障验收还会实际更换 API 容器地址，验证 Nginx 无需重启即可恢复代理；单独复验使用 `node scripts/verify-proxy-recovery.mjs`。当前工作流在失败时保留指定的服务诊断产物，排查过程见 [CI 重启恢复故障修复](docs/CI重启恢复故障修复.md)。

## 业务口径

- 人民币整数分；一次结算一家店铺。每个餐品单位计包装费，配送费每单计一次。
- 商品小计决定店铺满减与券门槛；先店铺满减、后至多一张店铺券，优惠不覆盖包装和配送。
- 报价有效 2 分钟且不占库存；创建订单预占库存/券，默认 15 分钟待支付。
- Java 事务保证钱包、支付、库存、券和 Outbox 同时提交；幂等请求键与报价唯一约束防重复下单。
- 接单前可以取消付款单并退款；模拟接单后不支持自助取消。
- `order.paid` 经真实 RabbitMQ 消费后安排模拟接单，默认 30 秒后接单，之后每 20 秒推进一阶段，约 90 秒完成模拟履约。页面显示的 ETA 为模拟餐饮场景估计，履约时间采用加速演示。
- Redis 用于菜单缓存、登录限流及短租约锁；Redis 不可用时菜单回源，已登录用户交易仍由 MySQL 保证正确，登录入口返回明确不可用状态。
- 浏览器记录可见面积 ≥50%、连续可见 1 秒的餐品曝光，以及位置、场景、观察价格和餐段；强业务事件由服务端记录。种子商品标记为模拟目录，使用事件记录为真实操作来源。

## 结构与扩展

`backend`：Spring MVC/Security、MyBatis、Flyway、Redis、RabbitMQ、事务服务与模拟履约端口。

`frontend`：React、TypeScript、Tailwind、TanStack Query；本地 SVG 食物插画，无远程图片依赖。

`contracts`：未来 Python tool 的 API 映射及对话订单卡 JSON Schema。Java 业务 API 是唯一交易入口，模型不会持有钱包支付工具。

更完整的范围和设计：[预开发方案](docs/预开发方案.md)、[技术架构与关键流程](docs/技术架构与关键流程.md)、[前端方向与调研依据](docs/前端方向与调研依据.md)、[M0环境核验](docs/M0环境核验.md)。
