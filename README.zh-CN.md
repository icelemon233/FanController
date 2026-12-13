<p align="center"><img src="./docs/brand/cinna-app-icon.png" alt="FanController 图标" width="96"></p>

<h1 align="center">FanController</h1>

<p align="center"><a href="./README.md">English</a> | 简体中文</p>

通过温度曲线或固定输出，调节 Windows 上受支持的 CPU、机箱和显卡风扇。

[下载 Windows 版](https://github.com/icelemon233/FanController/releases/latest) · [从源码构建](./docs/build.md)

支持 x64 版 Windows 10 1903 及以上版本和 Windows 11，界面为简体中文。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/readme/overview-dark.png">
  <img src="./docs/readme/overview-light.png" alt="FanController 的模拟温度、风扇转速与调节设置" width="960">
</picture>

*演示模式截图，硬件读数均为模拟数据。*

## 开始使用

1. 打开 **FanController**，在首页单击「安静」「自动」或「冷却」。程序只调节用途明确、温度可用且未排除的风扇，水泵和未知通道保持原设置。
2. 从「风扇调节」编辑当前曲线，或在「设备管理」中选择其他风扇。多组调节时可以预览变化，应用时只提交改动的通道。选择预设后，旧自定义曲线需要显式载入。
3. 要查哪组风扇突然提速，打开「运行监测」里的「转速对比」。可回看最近 1 分钟或 5 分钟的温度和转速。选择历史时刻后，点击「最新」回到实时读数。
4. 关闭窗口默认进入托盘，右击托盘图标可直接切换模式。在设置中可选择登录后在托盘启动。

新版默认继续上次成功应用的方案。旧版未开启自动应用时，首次升级后可点击「应用已保存方案」恢复原来的配置。点击「恢复原设置」会停止自动接管。要完全退出，可在设置中点击「立即退出」。程序会先尝试恢复风扇原设置。

## 硬件与运行条件

硬件服务需要 .NET Framework 4.8，以及主板或显卡提供受支持的控制接口。主板访问使用 LibreHardwareMonitor 和 PawnIO。普通启动不请求管理员权限。需要主板通道时，在「设备管理」中点击「主板访问」，按提示安装组件并为本次运行授权。

可用功能取决于硬件和驱动。接在同一控制接口上的风扇共用输出。混合使用 AMD 与其他显卡时，此版本仅监测 AMD 显卡。专用 USB 风扇控制器和 Intel 显卡调速尚未验证。

遇到相应设备高温或必要温度缺失时，已接管的风扇会请求最高输出。目标百分比和实测转速是不同读数。「运行监测」中的调节记录可帮助排查高温、断线和驱动改写。正常退出会尝试恢复原设置，恢复失败时应用保持运行。服务崩溃、驱动故障或断电可能导致恢复失败，请避免多个程序同时调节同一组风扇。

Windows 安装包尚未签名。曲线、响应时间和详细设置见[风扇配置说明](./docs/fan-configuration.md)。

第三方组件保留各自许可证，详见[第三方声明](./third-party/THIRD-PARTY-COMPONENTS.txt)。项目自身代码暂未指定许可证。
