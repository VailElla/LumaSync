<h1 align="center">LumaSync</h1>

<p align="center">
<a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.zh-TW.md">繁體中文</a> · <a href="README.ja.md">日本語</a> · <a href="README.ko.md">한국어</a><br>
<a href="README.es.md">Español</a> · <a href="README.fr.md">Français</a> · <strong>Deutsch</strong> · <a href="README.ru.md">Русский</a> · <a href="README.pt-BR.md">Português</a>
</p>

Lichtsteuerung für **Windows · Android · iOS · macOS**

## Phase 1

Swift-Referenzbibliotheken und Tests ohne Geräte sind verfügbar. Die Clients sind in Entwicklung. `swift test`

Das Clean-Room-Verfahren trennt die Erstellung der Spezifikationen von der Implementierung. Das ergänzende Firmware-Werkzeug [LumaFlash](https://github.com/VailElla/LumaFlash) wird separat unter der GPL-3.0 gepflegt.

## Dokumentation

- [Regeln für Lichtsteuerung und Belichtung](docs/specs/BUSINESS-RULES-SPEC.md)
- [BLE-Profile und Rahmenformate der seriellen Brücke](docs/specs/BLE-TRANSPORT-SPEC.md)
- [Windows · Android · iOS · macOS](docs/architecture/CROSS-PLATFORM.md)
- [Clean-Room-Regeln für Mitwirkende](AGENTS.md)
- [Richtlinien zu Namen und Marken](docs/compliance/NAMING-AND-TRADEMARK-GUIDE.md)

## Projektstruktur

| Pfad | Geplante Aufgabe |
| --- | --- |
| `App/` | App-Einstiegspunkt und Plattformziele |
| `Packages/StrobeCore/` | Domänenregeln und Zustandsmodelle |
| `Packages/StrobeBLE/` | BLE-Transport und Profiladapter |
| `Packages/StrobeUI/` | Wiederverwendbare SwiftUI-Ansichten und Bedienelemente |
| `Packages/StrobeTests/` | Unit-Tests und Prüfung der Rahmenformate |
| `docs/specs/` | Funktions- und Protokollspezifikationen |
| `docs/architecture/` | Modulentwurf und Datenfluss |
| `docs/compliance/` | Namensprüfung und Freigabecheck |
| `.github/workflows/` | CI-Prüfungen |

## Lizenz

[Apache-2.0](LICENSE) · [Urheber und Herkunft (NOTICE)](NOTICE) · [Rechtliche Hinweise und Kontakt für Rechteinhaber (LEGAL.md)](LEGAL.md)
