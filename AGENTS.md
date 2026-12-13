# 工程约定

本项目属于 Cinna 系列。产品显示名为 FanController，开发者为 Cinna。界面使用产品名，系列标记保留在工程资料中。

Windows 安装器使用 installer/inno 中的 Inno Setup 7.1.0 事务与共用原生场景界面；提供摘要首页、设置抽屉、当前用户或所有用户、安装路径及快捷方式选项。取消安装为红色按钮，完成后仅按用户点击打开应用。公共脚本、原生桥和控件需与另外两款同步；场景及产品配置独立。安装、升级和卸载测试必须隔离注册项、程序目录、资料及快捷方式。维护请求必须等待正常恢复风扇和服务退出，不能强制结束进程；取消升级恢复旧程序，卸载保留资料。运行 installer/inno/test.ps1 与 test-custom.ps1，实际提权和物理 DPI 另行记录。


## 工程与验证

- Electron 45 主进程、preload、IPC、窗口和托盘位于 `desktop/`，React 界面位于根 `src/`。目录边界见 `docs/project-structure.md`。
- `native/BridgeProgram.cs` 连接 Electron 与既有硬件 worker，保留当前用户 ACL、随机令牌命名管道、父进程校验和恢复后退出。恢复失败保持应用与服务运行。
- 版本来自 `version.json` 并与根 package.json 同步。保留 `cinna-fanCon` 的数据、安装、互斥与旧版维护身份。
- `pnpm dev` 启动实际 Electron，`pnpm dev:renderer` 调试网页，`pnpm build` 构建界面，`pnpm build:app` 生成完整载荷，`pnpm desktop` 启动生产界面，`pnpm package` 仅出安装包。
- `pnpm check`、`pnpm test:native`、生产构建和隔离安装检查覆盖迁移边界。`--ui-qa` 使用独立资料、锁和模拟硬件，真实硬件测试按当前任务授权执行。

## 安装包与自动升级

统一入口为 `pwsh -File scripts/deliver.ps1`，仅出包时显式传 `-PackageOnly`。功能/UI修改验证通过后默认交付并升级本机已有日常安装；首次安装仍需用户明确发起。先等待现有任务、正常退出并验证旧版恢复资料，不能强杀。升级后核对真实安装并恢复此前运行/托盘/关闭状态。

用户可见的 `installers/` 只放最新安装必需文件，文件名为 `<Product>-<version>-windows-x64-setup.exe`。校验、构建记录、准确源码快照、候选载荷和回退材料放 `.packaging/`；默认不产生公开便携包、源码ZIP或安装器旁车文件。保持当前版及上一实际可用版；无本机安装时以上一已验证交付版为基准。新包及适用的日常升级验证成功后才按归属清单清理更早产物，未知文件、其他目标和用户资料保留。不能直接清空 dist/build/release。

共享的 `cinna-*`、`deliver.ps1`、`complete-delivery.ps1`、`verify-delivery.ps1`、`verify-rollback.ps1`、发布脚本和 Inno 公共文件以三仓镜像维护，修改时核对一致性。涉及产物整理运行共用 Node 测试；涉及升级/安装器变更运行隔离安装与恢复检查。部署到日常安装前，真实旧/新程序在合成数据上的读写回退检查必须通过。安装器事务取消恢复不等同安装完成后的安全降级；未证明数据安全时停止并报告。

线上发布沿用当前任务授权，默认只上传安装必需文件，保留每个目标的最新版与上一已验证发布版；不删除Git标签/历史，也不删除仍承载其他平台或未知资产的整条Release。交互安装器的“打开应用”仍由用户点击，自动升级的状态恢复由外层交付流程负责。详见 `docs/packaging.md`。
