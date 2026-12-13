<p align="center"><img src="./docs/brand/cinna-app-icon.png" alt="FanController icon" width="96"></p>

<h1 align="center">FanController</h1>

<p align="center">English | <a href="./README.zh-CN.md">简体中文</a></p>

Adjust supported CPU, case and GPU fans on Windows with temperature curves or fixed output.

[Download for Windows](https://github.com/icelemon233/FanController/releases/latest) · [Build from source](./docs/build.md)

Windows 10 version 1903 or later, or Windows 11, x64. The interface is in Simplified Chinese.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/readme/overview-dark.png">
  <img src="./docs/readme/overview-light.png" alt="FanController showing simulated temperatures, fan speeds and control settings" width="960">
</picture>

*Demo mode with simulated hardware readings.*

## Get started

1. Open **FanController** and choose **安静** (Quiet), **自动** (Auto) or **冷却** (Cooling). These presets use recognized fans with valid readings and honor exclusions. Pumps and unidentified channels stay under their existing control.
2. Open **风扇调节** to edit the current curve. Use **设备管理** to select a channel. Batch review lists changes and preserves untouched channels. Reload a saved curve explicitly to replace an active preset.
3. Open **运行监测** and select **转速对比** to compare fans over the last minute or five minutes. Choose **最新** to return to live readings.
4. Closing the window normally keeps control running in the tray. Right-click the tray icon to switch modes. Settings also offers an optional tray launch at sign-in.

The last successfully applied session resumes by default. When upgrading without a prior startup preference, choose **应用已保存方案** once to restore a legacy custom plan. **恢复原设置** releases control and prevents an automatic restart. To close the app completely, select **立即退出** in Settings. FanController restores hardware settings before exit.

## Hardware requirements

The hardware worker requires .NET Framework 4.8 and a supported motherboard or GPU control interface. Motherboard access uses LibreHardwareMonitor and PawnIO. Startup uses normal user permissions. Select **主板访问** in **设备管理** to install the component if needed and request administrator access for this session.

Available controls depend on the hardware and driver. Fans on one control interface share the same output. On systems with AMD and other GPUs, this release monitors AMD GPUs only. Dedicated USB fan controllers and Intel GPU fan control have not been validated.

When the relevant device overheats or required readings disappear, the app requests maximum output for the affected fans. The monitoring page records protection events, connection interruptions and driver overrides. Normal exit attempts to restore prior settings and keeps the app open if restoration fails. A worker crash, driver failure or power loss can prevent restoration. Avoid running multiple controllers on the same fans.

The Windows package is unsigned. For curves, response times and setup details, see the [fan configuration guide (Chinese)](./docs/fan-configuration.md).

Third-party components retain their own licenses. See [third-party notices](./third-party/THIRD-PARTY-COMPONENTS.txt). The project's own code does not yet have a license.
