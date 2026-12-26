<h1 align="center">LumaSync</h1>

<p align="center">
<a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.zh-TW.md">繁體中文</a> · <a href="README.ja.md">日本語</a> · <a href="README.ko.md">한국어</a><br>
<a href="README.es.md">Español</a> · <a href="README.fr.md">Français</a> · <strong>Deutsch</strong> · <a href="README.ru.md">Русский</a> · <a href="README.pt-BR.md">Português</a>
</p>

Lichtsteuerung für **Windows · Android · iOS · macOS**

**0.1.0** · [Neueste Version herunterladen](https://github.com/VailElla/LumaSync/releases/latest)

## Installation

- **Windows x64** — Entpacke die ZIP-Datei und starte `LumaSync.exe`. Verwende einen aktuellen Browser, der Web Bluetooth und Web Serial unterstützt.
- **Android 8+** — Lade die APK herunter und installiere sie manuell auf deinem Gerät.
- **macOS 14+** — Das universelle DMG wurde von Apple nicht notarisiert. Prüfe zuerst die Quelle und vergleiche die SHA-256-Prüfsumme des DMG mit dem Wert auf der Downloadseite der Version. Wenn die Quelle vertrauenswürdig ist und die Werte übereinstimmen, öffne das DMG, ziehe LumaSync in den Ordner **Programme** (Applications) und versuche, die App zu öffnen. Falls macOS sie blockiert, wähle unter **Systemeinstellungen → Datenschutz & Sicherheit** nur für LumaSync **Dennoch öffnen**. Lass den systemweiten Schutz aktiviert.
- **iOS 17+** — Nur als Quellcode verfügbar. Erzeuge zuerst die Ressourcen mit `python3 scripts/assets.py`. Öffne `App/apple/LumaSync.xcodeproj` in Xcode, wähle dein Entwicklungsteam aus, signiere die App selbst und starte sie auf deinem Gerät.

## Erste Verbindung

Standardmäßig ist der Simulator aktiv. Damit kannst du die Bedienung ohne Hardware testen. Für eine echte Brücke musst du gemäß den Vorgaben des Controllers ausdrücklich auswählen, ob das Startbyte `0xF0` in die CRC-8-Berechnung einfließt. [Issue #2](https://github.com/VailElla/LumaSync/issues/2) dokumentiert Lücken in den Spezifikationen der Profile A–E. Ein aufgeführtes Profil garantiert keine Gerätekompatibilität.

## Architektur

Die native CLI und das WebAssembly-Modul nutzen denselben Rust-Kern. Alle vier Plattformen verwenden eine gemeinsame Offline-Oberfläche auf Englisch und Chinesisch. Plattformspezifische Adapter übernehmen die jeweils verfügbaren BLE- und seriellen Verbindungen. Das Swift-Paket dient ausschließlich als unabhängige Referenz für Vertragstests.

Das Clean-Room-Verfahren trennt die Erstellung der Spezifikationen von der Implementierung. Das ergänzende Firmware-Werkzeug [LumaFlash](https://github.com/VailElla/LumaFlash) wird separat unter der GPL-3.0 gepflegt.

## Dokumentation

- [CLI-Anleitung](docs/CLI.md)
- [Architektur und Build-Anleitung](docs/architecture/CROSS-PLATFORM.md)
- [Regeln für Lichtsteuerung und Belichtung](docs/specs/BUSINESS-RULES-SPEC.md)
- [BLE-Profile und Rahmenformate der seriellen Brücke](docs/specs/BLE-TRANSPORT-SPEC.md)
- [Clean-Room-Regeln für Mitwirkende](AGENTS.md)
- [Richtlinien zu Namen und Marken](docs/compliance/NAMING-AND-TRADEMARK-GUIDE.md)

## Lizenz

[Apache-2.0](LICENSE) · [Urheber und Herkunft (NOTICE)](NOTICE) · [Rechtliche Hinweise und Kontakt für Rechteinhaber (LEGAL.md)](LEGAL.md)
