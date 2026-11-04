<p align="center"><img src="./docs/brand/cinna-app-icon.png" alt="FanController icon" width="96"></p>

<h1 align="center">FanController</h1>

<p align="center">English | <a href="./README.zh-CN.md">简体中文</a></p>

Adjust supported CPU, case and GPU fans on Windows with temperature curves or fixed output.

[Download for Windows](https://github.com/icelemon233/FanController/releases/latest) · [Build from source](./docs/build.md)

Windows 10/11 x64. The interface is in Simplified Chinese.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/readme/overview-dark.png">
  <img src="./docs/readme/overview-light.png" alt="FanController showing simulated temperatures, fan speeds and control settings" width="960">
</picture>

*Demo mode with simulated hardware readings.*

## Fan control

- View temperatures, measured RPM and current output together.
- Set temperature curves, fixed output, minimum output and response smoothing for each supported fan group.
- Review the selected channels and their parameters before applying a plan.
- Save your settings and restore prior fan settings when exiting normally.

## Get started

1. Run the Windows installer and open **FanController**. The installer also checks for WebView2 and installs it if needed, which requires an internet connection.
2. Open **配置与预览** (Configure and preview). Confirm the CPU and case fan roles against the actual wiring, then choose the fans and settings to apply.
3. Click **预览应用内容** (Review changes), check the parameters, then choose **应用方案** (Apply plan).

Editing and reviewing leave hardware settings intact. Startup does not take control of fans automatically. To exit, choose **恢复原设置并退出** (Restore prior settings and exit) in Settings or the tray menu.

## Hardware requirements

The app requires .NET Framework 4.8, WebView2 and a supported motherboard or GPU control interface. Motherboard access uses LibreHardwareMonitor and PawnIO. Choose **启用主板访问** (Enable motherboard access) and complete the driver installation and Windows authorization when requested.

Available controls depend on the hardware and driver. Fans on one control interface share the same output. On systems with AMD and other GPUs, this release monitors AMD GPUs only. Dedicated USB fan controllers and Intel GPU fan control have not been validated.

Fan-speed writes on physical hardware have not yet been validated. For controlled fans, high temperatures or missing required readings request maximum output. Normal exit attempts to restore prior settings and keeps the app open if restoration fails. A worker crash, driver failure or power loss can prevent restoration. Avoid running multiple controllers on the same fans.

The Windows package is unsigned. For curves, response times and setup details, see the [fan configuration guide (Chinese)](./docs/fan-configuration.md).

Third-party components retain their own licenses. See [third-party notices](./third-party/THIRD-PARTY-COMPONENTS.txt). The project's own code does not yet have a license.
