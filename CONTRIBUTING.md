# 协作开发

先阅读 [README](README.md)、[当前里程碑](docs/版本状态与后续计划.md) 和
[技术架构](docs/技术架构与关键流程.md)。当前用户端可独立交易；Python Agent、商家和骑手功能按后续里程碑推进。

## 开发环境

Windows 的管理面板开发环境使用 Java 21、Node 24.14.0、pnpm 10.32.1 和 Docker Desktop Linux 引擎。
首次执行 `scripts/bootstrap.ps1`、`scripts/install-k6.ps1`，以后使用 `dev.ps1 start`。
Linux/macOS 可以使用 README 的全 Docker 路径；管理面板在这些系统上尚未完成运行验收。
不要提交 `.env`、本地数据卷、运行目录、IDE 设置或原始需求附件；不要将整个工作目录打包上传。

## 分支与 PR

1. 从最新 `main` 创建 `feat/...`、`fix/...` 或 `docs/...` 分支；每个 PR 聚焦一个可验收目标。
2. PR 说明具体问题、修改后的行为、验证命令和结果。页面变更附截图；数据库变更说明迁移及兼容策略。
3. 至少一名其他协作者审查后通过平台合并，合并前保证分支最新且必需检查通过。
4. 不在共享分支强推；不提交 `.runtime` 报告原件。日志和截图先检查身份、路径、Cookie 和 token。
5. 提交作者信息由本人设置；公开提交建议使用 GitHub 提供的 noreply 邮箱。项目不代填真实姓名、邮箱或全局 Git 配置。

创建远端后，维护者在平台为 `main` 配置 PR 合并、一次审查、必需 CI 检查、禁止强推/删除。
这些设置属于远端配置，仓库里的文档或模板不会自动启用它们。

## 验证要求

```powershell
node scripts/repository-check.mjs --self-test
node scripts/repository-check.mjs --local
node scripts/repository-check.mjs --staged --local
.\verify.ps1 quick
.\verify.ps1 backend
.\verify.ps1 browser
```

只改文档无需重跑全部交易测试；运行仓库检查并核对链接即可。交易、SQL、鉴权或消息变更需要真实中间件回归；
场景/管理器变更再执行对应的 `cases`、`admin-browser`、生命周期或编译检查。结果必须注明通过、失败或未运行，不能将跳过当通过。

Java 使用现有格式；前端和控制服务使用 Prettier 3.6.2，遵守 `.editorconfig` 和 `.gitattributes`。
新增依赖必须更新对应锁文件，说明用途和许可证；保留第三方许可声明。

## 业务边界

- Java 是金额、库存、优惠、钱包和订单状态的权威入口。未来 Python tool 通过业务 API 调用，不能直写交易表。
- Flyway 已执行的迁移不改写；新增顺序迁移文件，兼容现有数据，不提交数据库备份。
- 测试造数和故障只能作用于 `chilema_lab`，不要复用演示账户做破坏性测试。
- 原需求文档是私人输入；可引用已整理的范围与接口契约，未经权利人授权不要附原件。
- 贡献者应具有提交内容的授权；项目原创贡献沿用 MIT，第三方材料保留其原许可。
