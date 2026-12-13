# 工程目录

FanController 使用 Electron 45、React、TypeScript 和 Ant Design。硬件服务使用 .NET Framework 4.8，经过独立的 C# 桥接进程连接窗口与硬件 worker。

```text
FanController/
├── src/
│   ├── app/                 应用组装、导航、主题与设置
│   ├── features/fans/       概览、传感器、风扇配置、草稿和业务规则
│   │   └── api/             命令类型、数据校验与请求生命周期
│   ├── platform/            Electron 适配、偏好与计时器
│   ├── components/          共用界面组件
│   ├── design/              窗口尺寸与间距契约
│   └── styles/              窗口和业务样式
├── desktop/                 Electron 主进程、preload、IPC、窗口与托盘
│   └── win32/               原生命中测试及旧版维护消息适配
├── native/                  C# 桥接、硬件访问、控制规则与配置存储
├── tests/
│   ├── frontend/            控制器、草稿、协议和显示偏好测试
│   ├── desktop/             IPC、偏好迁移与托盘布局测试
│   └── native/              模拟服务和连接生命周期测试
├── scripts/                 开发、验证、构建和交付入口
├── assets/                  桌面图标
├── public/                  页面初始化脚本
├── installer/inno/          Inno Setup 安装器源码与原生场景
├── docs/                    开发、使用和验证说明
└── third-party/             依赖许可
```

`src/app` 组装功能。`src/features/fans` 调用明确的网关接口，`src/platform` 负责 Electron 适配。窗口只开放列明的 IPC 命令，preload 通过 `contextBridge` 提供消息和可释放订阅。

`desktop/native-client.cjs` 通过 UTF-8 JSON-lines 调用 `FanController.Bridge.exe`。桥接进程沿用 `WorkerClient` 的当前用户 ACL、随机令牌和命名管道，硬件 worker 校验父进程身份。关闭流程等待草稿处理、风扇恢复与 worker 退出。恢复失败时继续保留应用和服务。

运行数据位于 `%LOCALAPPDATA%\cinna-fanCon`。`profiles.json` 使用已有 C# 模型与稳定通道 ID。Electron 缓存位于其 `electron/` 子目录，首次启动从旧 WebView2 数据的副本导入经过枚举校验的显示偏好。

构建输出位于 `dist/` 和 `native/publish/`，完整候选载荷及来源记录位于 `.packaging/`。`installers/` 提供当前安装包，`.runtime/` 保存隔离测试资料，`.deps/` 保存经过校验的工具与依赖缓存。

开发和构建命令见[构建说明](build.md)，状态与功能边界见[前端架构](frontend-architecture.md)，交付与回退见[打包说明](packaging.md)。
