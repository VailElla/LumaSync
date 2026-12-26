<h1 align="center">LumaSync</h1>

<p align="center">
<a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.zh-TW.md">繁體中文</a> · <strong>日本語</strong> · <a href="README.ko.md">한국어</a><br>
<a href="README.es.md">Español</a> · <a href="README.fr.md">Français</a> · <a href="README.de.md">Deutsch</a> · <a href="README.ru.md">Русский</a> · <a href="README.pt-BR.md">Português</a>
</p>

LumaSync は、Bluetooth Low Energy（BLE）でストロボと定常光ライトを制御するための SwiftUI プロジェクトです。

## フェーズ 0 · 仕様とひな形

現在のリポジトリには設計文書と空のモジュール用ディレクトリがあり、ビルドやインストールが可能なアプリはまだありません。

クリーンルーム方式を採用し、仕様の作成と実装を分離しています。関連するファームウェアツール LumaFlash（GPL-3.0）は別のプロジェクトとして管理されています。

## ドキュメント

- [調光と露出のルール](docs/specs/BUSINESS-RULES-SPEC.md)
- [BLE プロファイルとシリアルブリッジのフレーム形式](docs/specs/BLE-TRANSPORT-SPEC.md)
- [SwiftUI の構成とデータフロー](docs/architecture/SWIFTUI-APP-STRUCTURE.md)
- [コントリビューター向けクリーンルーム規則](AGENTS.md)
- [命名と商標のガイドライン](docs/compliance/NAMING-AND-TRADEMARK-GUIDE.md)

## リポジトリの構成

| パス | 予定している役割 |
| --- | --- |
| `App/` | アプリのエントリーポイントと各プラットフォームのターゲット |
| `Packages/StrobeCore/` | ドメインルールと状態モデル |
| `Packages/StrobeBLE/` | BLE 通信とプロファイルアダプター |
| `Packages/StrobeUI/` | 再利用可能な SwiftUI ビューとコントロール |
| `Packages/StrobeTests/` | 単体テストとフレーム仕様の適合テスト |
| `docs/specs/` | 機能と通信プロトコルの仕様 |
| `docs/architecture/` | モジュール設計とデータフロー |
| `docs/compliance/` | 命名と公開前のチェック |
| `.github/workflows/` | 導入予定の CI チェック |

## ライセンス

[Apache-2.0](LICENSE) · [著作権表示と出典 (NOTICE)](NOTICE) · [法的事項と権利者向け窓口 (LEGAL.md)](LEGAL.md)
