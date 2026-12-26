<h1 align="center">LumaSync</h1>

<p align="center">
<a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.zh-TW.md">繁體中文</a> · <a href="README.ja.md">日本語</a> · <a href="README.ko.md">한국어</a><br>
<strong>Español</strong> · <a href="README.fr.md">Français</a> · <a href="README.de.md">Deutsch</a> · <a href="README.ru.md">Русский</a> · <a href="README.pt-BR.md">Português</a>
</p>

Control de iluminación para **Windows · Android · iOS · macOS**

**0.1.1** · [Descargar la última versión](https://github.com/VailElla/LumaSync/releases/latest)

## Instalación

- **Windows x64** — Descomprime el ZIP y ejecuta `LumaSync.exe`. Usa un navegador actualizado compatible con Web Bluetooth y Web Serial.
- **Android 8+** — Descarga el APK e instálalo manualmente en tu dispositivo.
- **macOS 14+** — El DMG universal no está notarizado por Apple. Primero verifica el origen de la descarga y compara el SHA-256 del DMG con el publicado en la página de la versión. Si confías en el origen y los valores coinciden, abre el DMG, arrastra LumaSync a **Aplicaciones** (Applications) e intenta abrirlo. Si macOS lo bloquea, ve a **Ajustes del Sistema → Privacidad y seguridad** y elige **Abrir igualmente** solo para LumaSync. Mantén activada la protección global del sistema.
- **iOS 17+** — Solo se distribuye el código fuente. Genera los recursos con `python3 scripts/assets.py`. Abre `App/apple/LumaSync.xcodeproj` en Xcode, selecciona tu equipo de desarrollo, firma la aplicación y ejecútala en tu dispositivo.

## Primera conexión

El simulador está activo de forma predeterminada para que puedas probar los controles sin equipo. Para usar un puente físico, indica expresamente si el CRC-8 incluye el byte inicial `0xF0` según las especificaciones del controlador. Consulta [Issue #2](https://github.com/VailElla/LumaSync/issues/2) para conocer las lagunas en las especificaciones de los perfiles A–E. La presencia de un perfil no garantiza la compatibilidad con tu equipo.

## Arquitectura

La CLI nativa y el módulo WebAssembly comparten un núcleo en Rust. Las cuatro plataformas comparten una interfaz sin conexión en inglés y chino. Los adaptadores de cada plataforma gestionan las conexiones BLE y serie disponibles. El paquete Swift solo sirve de referencia independiente para las pruebas de contrato.

El proyecto sigue el método de sala limpia y separa la redacción de las especificaciones de la implementación. [LumaFlash](https://github.com/VailElla/LumaFlash), la herramienta de firmware complementaria, se mantiene por separado bajo la licencia GPL-3.0.

## Guía de lectura

- [Guía de la CLI](docs/CLI.md)
- [Arquitectura y compilación](docs/architecture/CROSS-PLATFORM.md)
- [Reglas de iluminación y exposición](docs/specs/BUSINESS-RULES-SPEC.md)
- [Perfiles BLE y tramas del puente serie](docs/specs/BLE-TRANSPORT-SPEC.md)
- [Normas de sala limpia para colaboradores](AGENTS.md)
- [Guía de nombres y marcas](docs/compliance/NAMING-AND-TRADEMARK-GUIDE.md)

## Licencia

[Apache-2.0](LICENSE) · [Atribución y procedencia (NOTICE)](NOTICE) · [Aviso legal y contacto para titulares de derechos (LEGAL.md)](LEGAL.md)
