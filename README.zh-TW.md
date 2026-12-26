<h1 align="center">LumaSync</h1>

<p align="center">
<a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <strong>繁體中文</strong> · <a href="README.ja.md">日本語</a> · <a href="README.ko.md">한국어</a><br>
<a href="README.es.md">Español</a> · <a href="README.fr.md">Français</a> · <a href="README.de.md">Deutsch</a> · <a href="README.ru.md">Русский</a> · <a href="README.pt-BR.md">Português</a>
</p>

LumaSync 是一個 SwiftUI 專案，目標是透過低功耗藍牙（BLE）控制閃光燈與持續燈。

## 階段 0 · 規格與專案骨架

儲存庫目前包含設計文件與預留的模組目錄，尚無可建置或安裝的應用程式。

專案採用淨室開發流程，規格撰寫與程式實作分開進行。搭配使用的韌體工具 LumaFlash 採用 GPL-3.0 授權，由獨立專案維護。

## 文件導覽

- [燈光控制與曝光規則](docs/specs/BUSINESS-RULES-SPEC.md)
- [BLE 通訊設定與序列埠橋接訊框格式](docs/specs/BLE-TRANSPORT-SPEC.md)
- [SwiftUI 架構與資料流](docs/architecture/SWIFTUI-APP-STRUCTURE.md)
- [貢獻者淨室開發規則](AGENTS.md)
- [命名與商標指南](docs/compliance/NAMING-AND-TRADEMARK-GUIDE.md)

## 儲存庫結構

| 路徑 | 規劃用途 |
| --- | --- |
| `App/` | 應用程式進入點與平台目標 |
| `Packages/StrobeCore/` | 領域規則與狀態模型 |
| `Packages/StrobeBLE/` | BLE 傳輸與通訊協定介面卡 |
| `Packages/StrobeUI/` | 可重用的 SwiftUI 檢視與控制項 |
| `Packages/StrobeTests/` | 單元測試與訊框格式契約測試 |
| `docs/specs/` | 功能與通訊協定規格 |
| `docs/architecture/` | 模組設計與資料流 |
| `docs/compliance/` | 命名與發布前檢查 |
| `.github/workflows/` | 規劃中的持續整合檢查 |

## 授權

[Apache-2.0](LICENSE) · [署名與來源 (NOTICE)](NOTICE) · [法律聲明與權利人聯絡方式 (LEGAL.md)](LEGAL.md)
