<p align="center"><img src="./docs/brand/cinna-app-icon.png" alt="FanController 图标" width="96"></p>

<h1 align="center">FanController</h1>

<p align="center"><a href="./README.md">English</a> | 简体中文</p>

通过温度曲线或固定输出，调节 Windows 上受支持的 CPU、机箱和显卡风扇。

[下载 Windows 版](https://github.com/icelemon233/FanController/releases/latest) · [从源码构建](./docs/build.md)

支持 Windows 10/11 x64，界面为简体中文。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/readme/overview-dark.png">
  <img src="./docs/readme/overview-light.png" alt="FanController 的模拟温度、风扇转速与调节设置" width="960">
</picture>

*演示模式截图，硬件读数均为模拟数据。*

## 风扇调节

- 一起查看温度、实测 RPM 和当前输出。
- 按风扇组设置温度曲线、固定输出、最低输出和平滑时间。
- 应用方案前，逐项核对选中的通道和参数。
- 保存配置，正常退出时恢复风扇原设置。

## 开始使用

1. 运行 Windows 安装程序并打开 **FanController**。安装程序会检查 WebView2，缺失时安装运行库，这一步需要联网。
2. 打开“配置与预览”，按实际接线确认 CPU 和机箱风扇，再选择需要调节的风扇与参数。
3. 点击“预览应用内容”，核对参数后选择“应用方案”。

编辑和预览保留当前硬件设置，应用启动时也不会自动接管风扇。结束使用时，在设置或托盘菜单选择“恢复原设置并退出”。

## 硬件与运行条件

需要 .NET Framework 4.8、WebView2，以及主板或显卡提供受支持的控制接口。主板访问使用 LibreHardwareMonitor 和 PawnIO。点击“启用主板访问”后，按提示完成驱动安装与 Windows 授权。

可用功能取决于硬件和驱动。接在同一控制接口上的风扇共用输出。混合使用 AMD 与其他显卡时，此版本仅监测 AMD 显卡。专用 USB 风扇控制器和 Intel 显卡调速尚未验证。

真实硬件的调速写入尚未验证。已接管的风扇遇到高温或必要读数缺失时，会请求最高输出。正常退出会尝试恢复原设置，恢复失败时应用保持运行。服务崩溃、驱动故障或断电可能导致恢复失败，请避免多个程序同时调节同一组风扇。

Windows 安装包尚未签名。曲线、响应时间和详细设置见[风扇配置说明](./docs/fan-configuration.md)。

第三方组件保留各自许可证，详见[第三方声明](./third-party/THIRD-PARTY-COMPONENTS.txt)。项目自身代码暂未指定许可证。
