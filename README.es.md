<h1 align="center">LumaSync</h1>

<p align="center">
<a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.zh-TW.md">繁體中文</a> · <a href="README.ja.md">日本語</a> · <a href="README.ko.md">한국어</a><br>
<strong>Español</strong> · <a href="README.fr.md">Français</a> · <a href="README.de.md">Deutsch</a> · <a href="README.ru.md">Русский</a> · <a href="README.pt-BR.md">Português</a>
</p>

LumaSync es un proyecto en SwiftUI para controlar flashes y luces continuas mediante Bluetooth Low Energy (BLE).

## Fase 0 · Especificaciones y estructura inicial

El repositorio contiene documentos de diseño y directorios vacíos para los módulos. Todavía no hay una aplicación que se pueda compilar o instalar.

El proyecto sigue el método de sala limpia y separa la redacción de las especificaciones de la implementación. LumaFlash, la herramienta de firmware complementaria, se mantiene por separado bajo la licencia GPL-3.0.

## Guía de lectura

- [Reglas de iluminación y exposición](docs/specs/BUSINESS-RULES-SPEC.md)
- [Perfiles BLE y tramas del puente serie](docs/specs/BLE-TRANSPORT-SPEC.md)
- [Arquitectura de SwiftUI y flujo de datos](docs/architecture/SWIFTUI-APP-STRUCTURE.md)
- [Normas de sala limpia para colaboradores](AGENTS.md)
- [Guía de nombres y marcas](docs/compliance/NAMING-AND-TRADEMARK-GUIDE.md)

## Estructura del repositorio

| Ruta | Función prevista |
| --- | --- |
| `App/` | Punto de entrada y destinos por plataforma |
| `Packages/StrobeCore/` | Reglas de dominio y modelos de estado |
| `Packages/StrobeBLE/` | Transporte BLE y adaptadores de perfiles |
| `Packages/StrobeUI/` | Vistas y controles reutilizables de SwiftUI |
| `Packages/StrobeTests/` | Pruebas unitarias y de conformidad de tramas |
| `docs/specs/` | Especificaciones funcionales y de comunicación |
| `docs/architecture/` | Diseño de módulos y flujo de datos |
| `docs/compliance/` | Revisión de nombres y publicación |
| `.github/workflows/` | Comprobaciones de CI previstas |

## Licencia

[Apache-2.0](LICENSE) · [Atribución y procedencia (NOTICE)](NOTICE) · [Aviso legal y contacto para titulares de derechos (LEGAL.md)](LEGAL.md)
