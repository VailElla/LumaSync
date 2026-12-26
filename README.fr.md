<h1 align="center">LumaSync</h1>

<p align="center">
<a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.zh-TW.md">繁體中文</a> · <a href="README.ja.md">日本語</a> · <a href="README.ko.md">한국어</a><br>
<a href="README.es.md">Español</a> · <strong>Français</strong> · <a href="README.de.md">Deutsch</a> · <a href="README.ru.md">Русский</a> · <a href="README.pt-BR.md">Português</a>
</p>

LumaSync est un projet SwiftUI qui vise à piloter des flashs et des éclairages continus via Bluetooth Low Energy (BLE).

## Phase 0 · Spécifications et structure initiale

Le dépôt contient les documents de conception et des répertoires vides pour les modules. Il n’y a pas encore d’application à compiler ou à installer.

Le projet suit une démarche en salle blanche qui sépare la rédaction des spécifications de leur mise en œuvre. LumaFlash, l’outil complémentaire de gestion des micrologiciels, est maintenu séparément sous licence GPL-3.0.

## Guide de lecture

- [Règles d’éclairage et d’exposition](docs/specs/BUSINESS-RULES-SPEC.md)
- [Profils BLE et trames du pont série](docs/specs/BLE-TRANSPORT-SPEC.md)
- [Architecture SwiftUI et flux de données](docs/architecture/SWIFTUI-APP-STRUCTURE.md)
- [Règles de développement en salle blanche](AGENTS.md)
- [Guide des noms et des marques](docs/compliance/NAMING-AND-TRADEMARK-GUIDE.md)

## Structure du dépôt

| Chemin | Rôle prévu |
| --- | --- |
| `App/` | Point d’entrée et cibles par plateforme |
| `Packages/StrobeCore/` | Règles métier et modèles d’état |
| `Packages/StrobeBLE/` | Transport BLE et adaptateurs de profils |
| `Packages/StrobeUI/` | Vues et commandes SwiftUI réutilisables |
| `Packages/StrobeTests/` | Tests unitaires et de conformité des trames |
| `docs/specs/` | Spécifications fonctionnelles et protocolaires |
| `docs/architecture/` | Conception des modules et flux de données |
| `docs/compliance/` | Vérification des noms avant publication |
| `.github/workflows/` | Contrôles d’intégration continue prévus |

## Licence

[Apache-2.0](LICENSE) · [Attribution et provenance (NOTICE)](NOTICE) · [Mentions légales et contact pour les ayants droit (LEGAL.md)](LEGAL.md)
