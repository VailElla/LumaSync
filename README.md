<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="App/web/lumasync-dark.svg"><img src="App/web/lumasync.svg" width="96" height="96" alt=""></picture></p>
<h1 align="center">LumaSync</h1>

<p align="center">
<a href="README.en.md">English</a> · <strong>简体中文</strong> · <a href="README.zh-TW.md">繁體中文</a> · <a href="README.ja.md">日本語</a> · <a href="README.ko.md">한국어</a><br>
<a href="README.es.md">Español</a> · <a href="README.fr.md">Français</a> · <a href="README.de.md">Deutsch</a> · <a href="README.ru.md">Русский</a> · <a href="README.pt-BR.md">Português</a>
</p>

常亮灯控制应用，适用于 **Windows · Android · iOS · macOS**

**0.1.7** · [下载最新版本](https://github.com/VailElla/LumaSync/releases/latest)

## 安装

- **Windows x64** — 解压 ZIP，运行 `LumaSync.exe`。请使用支持 Web Bluetooth 和 Web Serial 的新版浏览器。
- **Android 8+** — 下载 APK，在设备上手动安装。
- **macOS 14+** — 通用版 DMG 未经 Apple 公证。请先核实下载来源，并将 DMG 的 SHA-256 与发布页列出的值比对。确认来源可信且校验值一致后，打开 DMG，将 LumaSync 拖入“应用程序”（Applications），再尝试打开。如果系统拦截，请前往“系统设置 → 隐私与安全性”，仅对 LumaSync 选择“仍要打开”。请勿全局关闭系统安全防护。
- **iOS 17+** — 仅提供源码。 先运行 `python3 -m pip install -r scripts/requirements-icons.txt` → `python3 scripts/assets.py` 生成资源。用 Xcode 打开 `App/apple/LumaSync.xcodeproj`，选择自己的签名团队，签名后在设备上运行。

## 首次连接

在「设备」中点「开灯配对」。只给目标灯通电，重新开灯后立即点「配对」，再试调到 5%。看到亮度变化后再保存。iOS 和 macOS 可在前台尝试本机直控，配对和寻址格式仍属实验性。也可以在附近的 Mac 或 Windows 电脑上打开「设置」→「开启蓝牙中继」，再在苹果设备上点「通过电脑配对」。使用中继时请保持电脑端窗口开启。Mac 采用同一实验格式，Windows 使用厂商广播。

打开已保存的灯组即可调光。要用旋钮控制，先用 LumaFlash 给主控刷入 LumaSync 联动版固件，再打开主控蓝牙。点「手持主控联动」，连接主控并选择对应的组。在主控上调节该组的造型灯亮度，看到这里的数值跟着变化后，点「开始联动」，再看灯光是否变化。

打开灯具和蓝牙，在「灯具」中点「查找附近设备」，选择灯光控制器。点「读取状态」，收到回复后点「去调光」，即可设置开关、亮度和色温。未连接时可在本机编辑草稿。

控制器回复表示已收到指令。灯具直连和[手持主控联动](docs/specs/PANEL-LINK.md)仍待实灯验证，设备兼容情况见 [Issue #2](https://github.com/VailElla/LumaSync/issues/2)。

## 架构

原生 CLI 和 WebAssembly 模块共用 Rust 核心。四个平台共用支持中文和英文的离线界面，BLE 和串口连接由各平台按支持情况提供适配。Swift 包仅用作独立的契约测试参考。

项目遵循净室开发流程，规范编写与代码实现分开进行。配套的固件工具 [LumaFlash](https://github.com/VailElla/LumaFlash) 采用 GPL-3.0 许可，独立维护。

## 文档导航

- [CLI 使用指南](docs/CLI.md)
- [架构与构建说明](docs/architecture/CROSS-PLATFORM.md)
- [灯光控制与曝光规则](docs/specs/BUSINESS-RULES-SPEC.md)
- [BLE 通信配置与串口桥接帧格式](docs/specs/BLE-TRANSPORT-SPEC.md)
- [贡献者净室开发规则](AGENTS.md)
- [命名与商标指南](docs/compliance/NAMING-AND-TRADEMARK-GUIDE.md)

## 许可

[Apache-2.0](LICENSE) · [署名与来源 (NOTICE)](NOTICE) · [法律声明与权利人联系方式 (LEGAL.md)](LEGAL.md)
