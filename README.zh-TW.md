<h1 align="center">LumaSync</h1>

<p align="center">
<a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <strong>繁體中文</strong> · <a href="README.ja.md">日本語</a> · <a href="README.ko.md">한국어</a><br>
<a href="README.es.md">Español</a> · <a href="README.fr.md">Français</a> · <a href="README.de.md">Deutsch</a> · <a href="README.ru.md">Русский</a> · <a href="README.pt-BR.md">Português</a>
</p>

跨平台燈光控制專案，適用平台為 **Windows · Android · iOS · macOS**

**0.1.0** · [下載最新版本](https://github.com/VailElla/LumaSync/releases/latest)

## 安裝

- **Windows x64** — 解壓縮 ZIP，執行 `LumaSync.exe`。請使用支援 Web Bluetooth 和 Web Serial 的新版瀏覽器。
- **Android 8+** — 下載 APK，在裝置上手動安裝。
- **macOS 14+** — 通用版 DMG 未經 Apple 公證。請先確認下載來源，並比對 DMG 的 SHA-256 與發行頁面所列的值。確認來源可信且校驗值相符後，開啟 DMG，將 LumaSync 拖入「應用程式」（Applications），再嘗試開啟。如果系統阻擋，請前往「系統設定 → 隱私權與安全性」，僅針對 LumaSync 選擇「強制打開」（Open Anyway）。請勿關閉全系統的安全防護。
- **iOS 17+** — 僅提供原始碼。 先執行 `python3 scripts/assets.py` 產生資源。用 Xcode 開啟 `App/apple/LumaSync.xcodeproj`，選取自己的簽署團隊，簽署後在裝置上執行。

## 首次連線

預設使用模擬器，無需硬體即可試用。連接實體橋接器時，請依控制器需求明確選擇 CRC-8 校驗範圍是否包含起始位元組 `0xF0`。A–E 設定檔的規格仍有缺漏，詳見 [Issue #2](https://github.com/VailElla/LumaSync/issues/2)。列出設定檔不代表已驗證裝置相容性。

## 架構

原生 CLI 與 WebAssembly 模組共用 Rust 核心。四個平台共用支援中文和英文的離線介面，並依各平台的支援情況透過介接程式連接 BLE 和序列埠。Swift 套件僅供獨立的契約測試參考。

專案採用淨室開發流程，規格撰寫與程式實作分開進行。搭配使用的韌體工具 [LumaFlash](https://github.com/VailElla/LumaFlash) 採用 GPL-3.0 授權，由獨立專案維護。

## 文件導覽

- [CLI 使用指南](docs/CLI.md)
- [架構與建置說明](docs/architecture/CROSS-PLATFORM.md)
- [燈光控制與曝光規則](docs/specs/BUSINESS-RULES-SPEC.md)
- [BLE 通訊設定與序列埠橋接訊框格式](docs/specs/BLE-TRANSPORT-SPEC.md)
- [貢獻者淨室開發規則](AGENTS.md)
- [命名與商標指南](docs/compliance/NAMING-AND-TRADEMARK-GUIDE.md)

## 授權

[Apache-2.0](LICENSE) · [署名與來源 (NOTICE)](NOTICE) · [法律聲明與權利人聯絡方式 (LEGAL.md)](LEGAL.md)
