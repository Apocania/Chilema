# 公开验收证据

这里保留应用截图和精简的测试摘要，均基于项目模拟数据。运行记录中的 UUID 为演示任务标识，不是凭据。

- `test-summary.json`、`runtime-verification.json`：V1 测试计数与运行检查。
- `control-verification.json`：管理员鉴权、环境隔离、11 类场景、热重载、业务恢复及三类压测的验收摘要。
- `regression-results.json`：Java、客户端构建、消费者页面检查结果。
- `admin-browser-verification.json`：管理员与用户端跨窗口的桌面/手机检查结果。
- `compile-verification.json`、`lifecycle-verification.json`：连续编译及管理器中断恢复检查。
- `*.jpg`：本地应用界面，内容为项目模拟目录和测试账户。
- `public-readiness.json`、`public-source-smoke.json`：公开仓库准备与干净源码冷启动交易验证。
- `ci-recovery-verification.json`：CI 恢复故障的旧配置复现与修复后 11 组真实容器验收。

完整 HTML、k6 导出、原始日志和业务快照保留在本机，不随源码公开。重新运行 README 中的验证命令，
即可在自己的 `.runtime/control` 生成对应报告，并从管理员面板打开。

这些是某次已执行测试的记录，不代表后续提交或远端 CI 自动通过。每次改动应记录本次实际验证范围。
