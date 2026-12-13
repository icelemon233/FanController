# 窗口按钮修复验证（2026-10-27）

## 问题与处理

用户反馈右上角最小化、最大化／还原、关闭按钮无效，点击时出现系统按钮图形覆盖。旧构建在真实鼠标点击最大化后仍为 `Normal`，虽然三个 `WM_NCHITTEST` 返回值已为 `8/9/20`。之前的命中测试和前端事件路由验证没有覆盖这个失败点。

`native/BrowserWindow.cs` 原来把自绘按钮的 `WM_NCLBUTTONDOWN` 交给 `DefWindowProc` 跟踪。现在由宿主捕获鼠标、跟踪按下与松开，在原按钮内松开后才执行对应操作；移出后松开、切换按钮、失去捕获、取消、失活和 Escape 会清理按下状态。前端键盘激活与原生鼠标激活共用窗口动作入口，关闭仍经过原有草稿、托盘、风扇恢复和服务退出流程。

排查了项目内的窗口消息、前端三个按钮和安装器按钮。主窗口共用同一处处理；安装器使用独立的原生控件，不走这段默认非客户区按钮跟踪逻辑，本次无需修改安装器公共代码。最大化区继续返回 `HTMAXBUTTON`，按[微软的贴靠布局契约](https://learn.microsoft.com/en-us/windows/apps/desktop/modernize/ui/apply-snap-layout-menu)保留系统入口。

## 实际交互

环境为 Windows build 26300，原生窗口报告 DPI 192（200%）。所有测试使用 `--ui-qa`、模拟风扇、独立 WebView 缓存和资料；日常安装与真实风扇未被修改。

| 检查 | 结果 |
| --- | --- |
| 深色，1180×780 DIP，实际点击最大化与还原 | `Normal → Maximized → Normal`，图形正常 |
| 按住最大化后拖出按钮再松开 | 窗口保持 `Normal` |
| 实际点击最小化 | `Minimized`，进程保留，可重新激活 |
| 默认设置下实际点击关闭 | 可见窗口消失，模拟服务和宿主保留；随后通过应用维护协议请求正常退出，等待服务退出完成 |
| 浅色，920×660 DIP，最大化区按下后移到最小化区松开 | 保持 `Normal`，两个动作都未执行 |
| 标题栏空白区实际拖动 | 窗口从物理坐标 `(1000,372)` 移到 `(860,452)`，尺寸保持 `1840×1320` |
| 双击标题栏空白区，再点击还原按钮 | 正常最大化并还原 |
| 将隔离会话的关闭行为设为“退出应用”，再实际点击关闭 | 宿主和模拟服务完成正常退出，未留下测试进程 |

QA 报告分别在 `work/ui-qa/caption-before`、`caption-fixed`、`caption-light-minimum` 的 `window-shell-metrics.json`。报告每秒更新，判定状态时等待窗口动画和下一次采样完成。

## 自动检查

- `pnpm --dir frontend check`：严格类型、lint、格式和 46 项行为测试通过。
- `scripts/build.ps1`：前端生产构建与原生宿主、服务编译通过。
- `scripts/test.ps1 -Desktop`：模拟控制逻辑、方案、草稿保护、主题、托盘、恢复和服务退出检查通过。
- `installer/inno/test.ps1 -PayloadDirectory artifacts/app -Version 1.0.0`：隔离安装、升级、快捷方式、旧版登记迁移、路径保护和卸载资料保留通过。
- `installer/inno/test-custom.ps1 -PayloadDirectory artifacts/app -Version 1.0.0`：原生场景、设置抽屉、取消升级恢复和取消首次安装通过。

100%、125%、150% 物理 DPI、跨屏负坐标、贴靠浮层、按住时的 Escape／失活／外部抢占捕获、所有用户实际提权未在本次交互中实测。安装器测试中的 1/1.25/1.5/2 倍绘制不替代物理 DPI 测试。

## 本地交付

固定版本仍为 1.0.0；本地修复包使用 `window-buttons-fix-2026-10-27` 后缀，保留现有发行文件，不发布或覆盖远端版本。

宿主构建位于 `artifacts/app/FanController.exe`；安装包和便携包位于 `dist/FanController-v1.0.0-window-buttons-fix-2026-10-27-setup.exe` 与同名 `.zip`。日常已安装程序需要安装修复包后才会包含本次修改。
