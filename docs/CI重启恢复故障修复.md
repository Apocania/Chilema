# CI 重启恢复故障定位

日期：2026-11-29。

## 远端可确认的事实

[运行 46268779318](https://github.com/Vcity-ci/Chilema/actions/runs/46268779318)
对应 [Dependabot PR #2](https://github.com/Vcity-ci/Chilema/pull/2)，仅将工作流中两处
`actions/checkout@v4` 升至 `v7`，没有修改业务源码或依赖。

checkout、Java 测试、前端构建和消费者 E2E 均成功；失败在 `Recovery and persistence against real services`。
截图显示 8 组检查已通过，在全服务重启后轮询钱包时，把 HTML 响应作为 JSON 解析，90 秒后超时。
当前可见远端日志没有记录该响应的 HTTP 状态和 Nginx/API 日志，因此不能仅靠截图断言远端的具体网络地址变化。

## 本地复现

使用原生产镜像、独立 Compose 项目和新数据卷：先确认菜单请求成功，再实际更换 API 容器地址，保持 Nginx 不重启。
结果为 API 直连健康 200，而 Nginx 返回 `502 text/html`；错误日志显示仍在连接原 API 地址。
这是原配置可复现的恢复缺陷，与截图的 HTML 解析失败和超时相符，不能归因于 checkout 步骤执行失败。

Docker 服务地址可能在重启/重建后变化，服务名保持稳定；客户端需重新解析。
见 [Docker Compose 网络说明](https://docs.docker.com/compose/how-tos/networking/)。
原 `proxy_pass http://api:8080` 在 Nginx 加载配置时解析地址，没有持续监测服务名对应的地址变化。

## 修复

- Nginx 使用 Docker 内置 DNS、5 秒缓存与带共享 zone 的 `resolve` upstream，服务地址变化后更新目标。
  当前固定 Nginx 1.28 支持该能力，见 [Nginx upstream resolve](https://nginx.org/en/docs/http/ngx_http_upstream_module.html#resolve)。
- 运行验收先检查状态码与 Content-Type，再解析 JSON；失败包含请求路径、实际状态码和类型，不输出 Cookie 或响应正文。
- 新增 `verify-proxy-recovery.mjs`：临时占用原地址以保证 API 真正换址，确认 API 健康、菜单代理恢复且 Web 容器未重启，最后清理占址容器。
  完整 `--faults` 验收自动调用，也可在 Compose 环境中单独执行 `node scripts/verify-proxy-recovery.mjs`。
- CI 失败时，在容器清理前采集服务状态、API/Web 日志、直连健康与代理响应；上传仅指定的诊断目录和验证 JSON。
  `include-hidden-files` 用于这些明确列出的 `.runtime` 产物，不上传管理员设置、会话或整个运行目录。

## 验证状态

修复后的 Nginx 镜像构建和 `nginx -t` 通过。旧版本的 API 健康 200 / Web 502 已复现。
在独立真实 MySQL/Redis/RabbitMQ/API/Nginx 容器中执行 `node scripts/verify-runtime.mjs --faults`，
全部 11 组检查通过，退出码为 0；包括全服务重启后的会话、钱包、账本、履约恢复，以及实际 API 换址后 Web 无重启恢复。
公开摘要见 [本次修复验收证据](evidence/ci-recovery-verification.json)。本轮临时测试容器和新数据卷已清理，原项目数据未改动。

公开文件检查、脚本语法、工作流 YAML 与补丁空白检查通过。Java 业务源码、前端应用代码和依赖未变；未重复执行它们的完整构建/浏览器测试。

本地修复未推送，不代表该次远端失败运行已变绿。推送修复后，需让 Dependabot 分支包含修复并重新运行 CI；不需要为此取消恢复验收或回退 checkout。
