<h1 align="center">LumaSync</h1>

<p align="center">
<a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.zh-TW.md">繁體中文</a> · <a href="README.ja.md">日本語</a> · <a href="README.ko.md">한국어</a><br>
<a href="README.es.md">Español</a> · <a href="README.fr.md">Français</a> · <a href="README.de.md">Deutsch</a> · <strong>Русский</strong> · <a href="README.pt-BR.md">Português</a>
</p>

Управление освещением для **Windows · Android · iOS · macOS**

## Этап 1

Доступны эталонные библиотеки Swift и тесты без оборудования. Клиенты в разработке. `swift test`

Проект следует методу «чистой комнаты». Подготовка спецификаций отделена от реализации. Сопутствующий инструмент для работы с прошивками [LumaFlash](https://github.com/VailElla/LumaFlash) развивается отдельно под лицензией GPL-3.0.

## Документация

- [Правила управления светом и экспозицией](docs/specs/BUSINESS-RULES-SPEC.md)
- [Профили BLE и кадры последовательного моста](docs/specs/BLE-TRANSPORT-SPEC.md)
- [Windows · Android · iOS · macOS](docs/architecture/CROSS-PLATFORM.md)
- [Правила «чистой комнаты» для участников](AGENTS.md)
- [Рекомендации по названиям и товарным знакам](docs/compliance/NAMING-AND-TRADEMARK-GUIDE.md)

## Структура репозитория

| Путь | Назначение |
| --- | --- |
| `App/` | Точка входа и цели сборки для разных платформ |
| `Packages/StrobeCore/` | Правила предметной области и модели состояния |
| `Packages/StrobeBLE/` | Транспорт BLE и адаптеры профилей |
| `Packages/StrobeUI/` | Многоразовые представления и элементы управления SwiftUI |
| `Packages/StrobeTests/` | Модульные тесты и проверка формата кадров |
| `docs/specs/` | Функциональные требования и протоколы |
| `docs/architecture/` | Структура модулей и потоки данных |
| `docs/compliance/` | Проверка названий и подготовка к публикации |
| `.github/workflows/` | Проверки CI |

## Лицензия

[Apache-2.0](LICENSE) · [Авторство и происхождение (NOTICE)](NOTICE) · [Правовая информация и контакт для правообладателей (LEGAL.md)](LEGAL.md)
