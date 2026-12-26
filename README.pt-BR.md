<h1 align="center">LumaSync</h1>

<p align="center">
<a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.zh-TW.md">繁體中文</a> · <a href="README.ja.md">日本語</a> · <a href="README.ko.md">한국어</a><br>
<a href="README.es.md">Español</a> · <a href="README.fr.md">Français</a> · <a href="README.de.md">Deutsch</a> · <a href="README.ru.md">Русский</a> · <strong>Português</strong>
</p>

LumaSync é um projeto em SwiftUI para controlar flashes e luzes contínuas via Bluetooth Low Energy (BLE).

## Fase 0 · Especificações e estrutura inicial

O repositório contém documentos de projeto e diretórios vazios para os módulos. Ainda não há um aplicativo para compilar ou instalar.

O projeto segue o método de sala limpa e separa a elaboração das especificações da implementação. A ferramenta complementar de firmware LumaFlash é mantida separadamente sob a licença GPL-3.0.

## Guia de leitura

- [Regras de iluminação e exposição](docs/specs/BUSINESS-RULES-SPEC.md)
- [Perfis BLE e quadros da ponte serial](docs/specs/BLE-TRANSPORT-SPEC.md)
- [Arquitetura SwiftUI e fluxo de dados](docs/architecture/SWIFTUI-APP-STRUCTURE.md)
- [Regras de sala limpa para colaboradores](AGENTS.md)
- [Guia de nomes e marcas](docs/compliance/NAMING-AND-TRADEMARK-GUIDE.md)

## Estrutura do repositório

| Caminho | Função prevista |
| --- | --- |
| `App/` | Ponto de entrada e destinos por plataforma |
| `Packages/StrobeCore/` | Regras de domínio e modelos de estado |
| `Packages/StrobeBLE/` | Transporte BLE e adaptadores de perfil |
| `Packages/StrobeUI/` | Visualizações e controles reutilizáveis do SwiftUI |
| `Packages/StrobeTests/` | Testes unitários e de conformidade dos quadros |
| `docs/specs/` | Especificações funcionais e de comunicação |
| `docs/architecture/` | Estrutura dos módulos e fluxo de dados |
| `docs/compliance/` | Verificação de nomes e publicação |
| `.github/workflows/` | Verificações previstas de integração contínua |

## Licença

[Apache-2.0](LICENSE) · [Atribuição e procedência (NOTICE)](NOTICE) · [Aviso legal e contato para titulares de direitos (LEGAL.md)](LEGAL.md)
