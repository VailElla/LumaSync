<h1 align="center">LumaSync</h1>

<p align="center">
<a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.zh-TW.md">繁體中文</a> · <a href="README.ja.md">日本語</a> · <a href="README.ko.md">한국어</a><br>
<a href="README.es.md">Español</a> · <a href="README.fr.md">Français</a> · <a href="README.de.md">Deutsch</a> · <a href="README.ru.md">Русский</a> · <strong>Português</strong>
</p>

Controle de iluminação para **Windows · Android · iOS · macOS**

**0.1.1** · [Baixar a versão mais recente](https://github.com/VailElla/LumaSync/releases/latest)

## Instalação

- **Windows x64** — Extraia o ZIP e execute `LumaSync.exe`. Use um navegador atualizado com suporte a Web Bluetooth e Web Serial.
- **Android 8+** — Baixe o APK e instale-o manualmente no dispositivo.
- **macOS 14+** — O DMG universal não foi autenticado pela Apple. Primeiro, verifique a origem do download e compare o SHA-256 do DMG com o valor publicado na página da versão. Se a origem for confiável e os valores coincidirem, abra o DMG, arraste o LumaSync para **Aplicativos** (Applications) e tente abri-lo. Se o macOS bloquear a abertura, acesse **Ajustes do Sistema → Privacidade e Segurança** e selecione **Abrir Mesmo Assim** apenas para o LumaSync. Mantenha a proteção global do sistema ativada.
- **iOS 17+** — Apenas o código-fonte está disponível. Gere os recursos com `python3 scripts/assets.py`. Abra `App/apple/LumaSync.xcodeproj` no Xcode, selecione sua equipe de desenvolvimento, assine o aplicativo e execute-o no dispositivo.

## Primeira conexão

O simulador vem ativado por padrão para você testar os controles sem equipamento. Para usar uma ponte física, indique explicitamente se o cálculo do CRC-8 inclui o byte inicial `0xF0`, conforme os requisitos do controlador. Consulte [Issue #2](https://github.com/VailElla/LumaSync/issues/2) para ver as lacunas nas especificações dos perfis A–E. A presença de um perfil não garante a compatibilidade com o equipamento.

## Arquitetura

A CLI nativa e o módulo WebAssembly compartilham um núcleo em Rust. As quatro plataformas usam a mesma interface offline em inglês e chinês. Adaptadores de cada plataforma gerenciam as conexões BLE e seriais disponíveis. O pacote Swift serve apenas como referência independente para testes de contrato.

O projeto segue o método de sala limpa e separa a elaboração das especificações da implementação. A ferramenta complementar de firmware [LumaFlash](https://github.com/VailElla/LumaFlash) é mantida separadamente sob a licença GPL-3.0.

## Guia de leitura

- [Guia da CLI](docs/CLI.md)
- [Arquitetura e compilação](docs/architecture/CROSS-PLATFORM.md)
- [Regras de iluminação e exposição](docs/specs/BUSINESS-RULES-SPEC.md)
- [Perfis BLE e quadros da ponte serial](docs/specs/BLE-TRANSPORT-SPEC.md)
- [Regras de sala limpa para colaboradores](AGENTS.md)
- [Guia de nomes e marcas](docs/compliance/NAMING-AND-TRADEMARK-GUIDE.md)

## Licença

[Apache-2.0](LICENSE) · [Atribuição e procedência (NOTICE)](NOTICE) · [Aviso legal e contato para titulares de direitos (LEGAL.md)](LEGAL.md)
