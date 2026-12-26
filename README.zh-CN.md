<h1 align="center">LumaSync</h1>

<p align="center">
<a href="README.md">English</a> · <strong>简体中文</strong> · <a href="README.zh-TW.md">繁體中文</a> · <a href="README.ja.md">日本語</a> · <a href="README.ko.md">한국어</a><br>
<a href="README.es.md">Español</a> · <a href="README.fr.md">Français</a> · <a href="README.de.md">Deutsch</a> · <a href="README.ru.md">Русский</a> · <a href="README.pt-BR.md">Português</a>
</p>

LumaSync 是一个 SwiftUI 项目，旨在通过低功耗蓝牙（BLE）控制闪光灯和常亮灯。

## 阶段 0 · 规范与项目骨架

仓库目前包含设计文档和预留的模块目录，尚无可构建或安装的应用。

项目遵循净室开发流程，规范编写与代码实现分开进行。配套的固件工具 LumaFlash 采用 GPL-3.0 许可，独立维护。

## 文档导航

- [灯光控制与曝光规则](docs/specs/BUSINESS-RULES-SPEC.md)
- [BLE 通信配置与串口桥接帧格式](docs/specs/BLE-TRANSPORT-SPEC.md)
- [SwiftUI 架构与数据流](docs/architecture/SWIFTUI-APP-STRUCTURE.md)
- [贡献者净室开发规则](AGENTS.md)
- [命名与商标指南](docs/compliance/NAMING-AND-TRADEMARK-GUIDE.md)

## 仓库结构

| 路径 | 规划用途 |
| --- | --- |
| `App/` | 应用入口与平台目标 |
| `Packages/StrobeCore/` | 领域规则与状态模型 |
| `Packages/StrobeBLE/` | BLE 传输与协议适配器 |
| `Packages/StrobeUI/` | 可复用的 SwiftUI 视图与控件 |
| `Packages/StrobeTests/` | 单元测试与帧格式契约测试 |
| `docs/specs/` | 功能与通信协议规范 |
| `docs/architecture/` | 模块设计与数据流 |
| `docs/compliance/` | 命名与发布前检查 |
| `.github/workflows/` | 规划中的持续集成检查 |

## 许可

[Apache-2.0](LICENSE) · [署名与来源 (NOTICE)](NOTICE) · [法律声明与权利人联系方式 (LEGAL.md)](LEGAL.md)
