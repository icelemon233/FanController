# Build and test

Use Windows 10 version 1903 or later, or Windows 11, x64, Node.js 24, pnpm 11.25.0 and .NET Framework 4.8. Electron 45.0.0 and electron-builder 26.15.3 are locked in the root package. Hardware-library downloads and Zig 0.15.2 are verified by SHA-256. Set `ZIG` or `CINNA_ZIG` to reuse a compiler, or let the build populate `.deps/`.

```powershell
pnpm install --frozen-lockfile
pnpm dev
pnpm check
pnpm build
pnpm build:app
pnpm desktop
pnpm package
```

`dev` starts Vite and the actual Electron host. `dev:renderer` provides the labelled browser demonstration. Unpackaged Electron accepts `CINNA_DEV_SERVER_URL` for a loopback development page. Production loads `dist/index.html` from the application package.

`build` type-checks and builds the renderer. `build:app` runs checks, compiles the C# bridge and hardware worker, runs simulated native regressions, builds the Windows frame module and packages the full Electron payload. `.packaging/latest-application.json` records the payload path and exact frontend/native input digests.

`check` covers strict TypeScript, Biome lint, formatting and behavior tests. `pnpm test:native` covers control rules, planning, authenticated pipe failures, duplicate brokers, Unicode messages, simulated motherboard commands and restoration refusal/retry. Tests use synthetic files and simulated ports. Physical fan writes and Windows elevation require an appropriately authorized real-device session.

```powershell
$candidate = Get-Content .packaging/latest-application.json -Raw | ConvertFrom-Json
& "$($candidate.payload)/FanController.exe" --ui-qa --user-data-dir="$PWD/.runtime/manual-review"
& "$($candidate.payload)/FanController.exe" --ui-qa --user-data-dir="$PWD/.runtime/manual-review" --request-exit
```

QA uses a distinct Electron profile, process lock, native bridge lock and simulated hardware. Synthetic profiles are persisted as `qa-profiles.json` under the isolated QA directory. Set `FANCONTROLLER_QA_GPU_ONLY=1` with `--ui-qa` for a single GPU and no CPU temperature. Optional `--qa-theme=light`, `--qa-theme=dark`, `--qa-page=devices`, `--qa-pinned=false`, `--qa-width=1280` and `--qa-height=860` initialize a review window. `--ui-qa-hidden` keeps a programmatic QA window hidden. Exit through Settings or the request-exit command so the worker can complete its shutdown. Human UI checks cover both themes, drafts, titlebar hit targets, resize, Snap, tray keyboard behavior and DPI.

`pnpm package` creates the Inno Setup 7.1.0 installer in package-only mode. `scripts/build-installer.ps1 -CandidateOnly` builds a candidate before final application verification. The public installation file is `installers/FanController-<version>-windows-x64-setup.exe`. Source snapshots, candidate payloads and validation records remain under `.packaging/`. The app downloads the pinned PawnIO installer only when the user enables motherboard access.

The product retains its existing installation ID, uninstall registration, app identity, user-data folder and legacy shutdown messages. Setup waits for normal app exit and fan restoration. Inno retains current-user/all-users scope, destination, shortcut choices, cancellation recovery and user-file preservation. The application payload includes Electron, while the hardware worker requires .NET Framework 4.8. Set `INNOSETUP_ISCC` or pass `-CompilerPath` to use the pinned Inno compiler.

`scripts/test-installer-update.ps1` retains the isolated `Ready`, `Refuse`, `WrongPath`, `Silent`, `Idle`, tray and legacy-message fixtures. `installer/inno/test.ps1` and `test-custom.ps1` cover isolated registration, paths, upgrade, cancellation and uninstall. Installation instructions and recovery policy are documented in [packaging.md](packaging.md).

The installer floor is Windows 10 1903 / build 18362 x64, based on the supported Windows API documentation for the bundled Electron host. The current regression environment is Windows 11. End-to-end validation on Windows 10 builds remains pending. [Microsoft IsWindowArranged requirements](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-iswindowarranged)

## 简体中文

从仓库根目录执行上方命令。`pnpm dev` 启动实际 Electron，`pnpm dev:renderer` 用于网页演示调试。`pnpm build` 生成界面，`pnpm build:app` 生成完整桌面载荷，`pnpm desktop` 启动生产界面，`pnpm package` 仅生成安装包。

硬件实现位于 `native/`，Electron 宿主位于 `desktop/`，界面位于 `src/`，测试位于 `tests/`。构建下载的依赖与编译器经过固定哈希校验，应用使用已有配置格式和通道身份。首次迁移通过旧浏览器资料的副本读取显示偏好。工程边界见[目录说明](project-structure.md)。

隔离验证通过 `--ui-qa` 使用模拟硬件、独立缓存和锁。模拟设置在隔离目录中单独保存，便于核对跨进程恢复。退出会等待恢复流程，失败时保留窗口和服务。真实硬件、实际提权、物理指针及 DPI 的验证需要分别记录证据。

安装器按当前 Electron 宿主所用 Windows API 的官方支持范围，保守设置最低系统为 x64 Windows 10 1903（build 18362）。本轮运行回归使用 Windows 11，Windows 10 各版本的端到端验证待后续记录。[Microsoft API 支持说明](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-iswindowarranged)
