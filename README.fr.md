<h1 align="center">LumaSync</h1>

<p align="center">
<a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.zh-TW.md">繁體中文</a> · <a href="README.ja.md">日本語</a> · <a href="README.ko.md">한국어</a><br>
<a href="README.es.md">Español</a> · <strong>Français</strong> · <a href="README.de.md">Deutsch</a> · <a href="README.ru.md">Русский</a> · <a href="README.pt-BR.md">Português</a>
</p>

Pilotage de l’éclairage pour **Windows · Android · iOS · macOS**

**0.1.1** · [Télécharger la dernière version](https://github.com/VailElla/LumaSync/releases/latest)

## Installation

- **Windows x64** — Décompressez le ZIP et lancez `LumaSync.exe`. Utilisez un navigateur à jour prenant en charge Web Bluetooth et Web Serial.
- **Android 8+** — Téléchargez l’APK et installez-le manuellement sur votre appareil.
- **macOS 14+** — Le DMG universel n’est pas notarié par Apple. Vérifiez d’abord la provenance du fichier et comparez son empreinte SHA-256 à celle de la page de téléchargement. Si la source est fiable et les empreintes identiques, ouvrez le DMG, faites glisser LumaSync dans **Applications**, puis essayez de l’ouvrir. En cas de blocage, accédez à **Réglages Système → Confidentialité et sécurité** et choisissez **Ouvrir quand même** uniquement pour LumaSync. Laissez les protections globales du système activées.
- **iOS 17+** — Seul le code source est disponible. Générez les ressources avec `python3 scripts/assets.py`. Ouvrez `App/apple/LumaSync.xcodeproj` dans Xcode, sélectionnez votre équipe de développement, signez l’application et exécutez-la sur votre appareil.

## Première connexion

Le simulateur est activé par défaut pour essayer les commandes sans matériel. Pour utiliser un pont physique, indiquez explicitement si le calcul du CRC-8 inclut l’octet initial `0xF0`, conformément aux exigences du contrôleur. Les lacunes des spécifications des profils A à E sont recensées dans [Issue #2](https://github.com/VailElla/LumaSync/issues/2). La présence d’un profil ne garantit pas la compatibilité avec votre matériel.

## Architecture

La CLI native et le module WebAssembly partagent un cœur en Rust. Les quatre plateformes utilisent la même interface hors ligne en anglais et en chinois. Des adaptateurs propres à chaque plateforme gèrent les connexions BLE et série disponibles. Le paquet Swift sert uniquement de référence indépendante pour les tests de contrat.

Le projet suit une démarche en salle blanche qui sépare la rédaction des spécifications de leur mise en œuvre. [LumaFlash](https://github.com/VailElla/LumaFlash), l’outil complémentaire de gestion des micrologiciels, est maintenu séparément sous licence GPL-3.0.

## Guide de lecture

- [Guide de la CLI](docs/CLI.md)
- [Architecture et compilation](docs/architecture/CROSS-PLATFORM.md)
- [Règles d’éclairage et d’exposition](docs/specs/BUSINESS-RULES-SPEC.md)
- [Profils BLE et trames du pont série](docs/specs/BLE-TRANSPORT-SPEC.md)
- [Règles de développement en salle blanche](AGENTS.md)
- [Guide des noms et des marques](docs/compliance/NAMING-AND-TRADEMARK-GUIDE.md)

## Licence

[Apache-2.0](LICENSE) · [Attribution et provenance (NOTICE)](NOTICE) · [Mentions légales et contact pour les ayants droit (LEGAL.md)](LEGAL.md)
