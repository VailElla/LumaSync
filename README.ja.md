<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="App/web/lumasync-dark.svg"><img src="App/web/lumasync.svg" width="96" height="96" alt=""></picture></p>
<h1 align="center">LumaSync</h1>

<p align="center">
<a href="README.en.md">English</a> · <a href="README.md">简体中文</a> · <a href="README.zh-TW.md">繁體中文</a> · <strong>日本語</strong> · <a href="README.ko.md">한국어</a><br>
<a href="README.es.md">Español</a> · <a href="README.fr.md">Français</a> · <a href="README.de.md">Deutsch</a> · <a href="README.ru.md">Русский</a> · <a href="README.pt-BR.md">Português</a>
</p>

定常光ライト制御アプリ · **Windows · Android · iOS · macOS**

**0.1.6** · [最新版をダウンロード](https://github.com/VailElla/LumaSync/releases/latest)

## インストール

- **Windows x64** — ZIP を展開して `LumaSync.exe` を実行します。Web Bluetooth と Web Serial に対応した最新のブラウザを使用してください。
- **Android 8+** — APK をダウンロードし、端末に手動でインストールします。
- **macOS 14+** — ユニバーサル版の DMG は Apple の公証を受けていません。まず配布元を確認し、DMG の SHA-256 をリリースページの値と照合してください。配布元が信頼でき、値が一致した場合に限り、DMG を開いて LumaSync を「アプリケーション」（Applications）にドラッグし、起動を試みます。ブロックされた場合は「システム設定 → プライバシーとセキュリティ」で LumaSync に限り「このまま開く」を選びます。システム全体のセキュリティ機能は無効にしないでください。
- **iOS 17+** — ソースコードのみです。 先に `python3 -m pip install -r scripts/requirements-icons.txt` → `python3 scripts/assets.py` でリソースを生成します。Xcode で `App/apple/LumaSync.xcodeproj` を開き、自分の開発チームを選択して署名し、端末で実行します。

## 初回接続

**Pair at power-on** を選び、対象の照明だけを点灯してすぐに **Pair** を押し、明るさを 5% に設定します。変化を確認してから保存してください。iOS と macOS の直接制御は実験的な機能です。アプリを前面に保ってください。中継を使う場合は近くの Mac または Windows PC で **Settings → Start relay**、Apple デバイスで **Pair via computer** を選び、中継側のウインドウを開いたままにします。

保存したグループを開いて調光できます。ダイヤルを使う場合は、LumaFlash でコントローラーに LumaSync 連動版のファームウェアをインストールし、Bluetooth をオンにします。**Link a handheld controller** で接続し、グループを選びます。コントローラーでモデリングライトの明るさを調整し、表示値が変わったら **Start following** を押して、実際の照明の変化を確認してください。

ライトと Bluetooth をオンにし、**Devices** で **Find nearby devices** を選び、照明コントローラーを指定します。**Read status** で応答を確認してから **Adjust light** で電源、明るさ、色温度を設定します。未接続時は端末内で下書きを編集できます。

応答はコントローラーが指示を受信したことを示します。ライトへの直接接続と[手持ちコントローラーとの連携](docs/specs/PANEL-LINK.md)は実灯での検証が必要です。対応状況は [Issue #2](https://github.com/VailElla/LumaSync/issues/2) をご覧ください。

## アーキテクチャ

ネイティブ CLI と WebAssembly モジュールは Rust のコアを共有します。全プラットフォームで英語と中国語に対応した共通のオフライン画面を使用します。BLE とシリアル通信は各プラットフォームの対応状況に応じて専用のアダプタが処理します。Swift パッケージは契約テスト用の独立した参照実装です。

クリーンルーム方式を採用し、仕様の作成と実装を分離しています。関連するファームウェアツール [LumaFlash](https://github.com/VailElla/LumaFlash)（GPL-3.0）は別のプロジェクトとして管理されています。

## ドキュメント

- [CLI ガイド](docs/CLI.md)
- [アーキテクチャとビルド手順](docs/architecture/CROSS-PLATFORM.md)
- [調光と露出のルール](docs/specs/BUSINESS-RULES-SPEC.md)
- [BLE プロファイルとシリアルブリッジのフレーム形式](docs/specs/BLE-TRANSPORT-SPEC.md)
- [コントリビューター向けクリーンルーム規則](AGENTS.md)
- [命名と商標のガイドライン](docs/compliance/NAMING-AND-TRADEMARK-GUIDE.md)

## ライセンス

[Apache-2.0](LICENSE) · [著作権表示と出典 (NOTICE)](NOTICE) · [法的事項と権利者向け窓口 (LEGAL.md)](LEGAL.md)
