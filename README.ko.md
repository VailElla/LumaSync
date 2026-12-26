<h1 align="center">LumaSync</h1>

<p align="center">
<a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.zh-TW.md">繁體中文</a> · <a href="README.ja.md">日本語</a> · <strong>한국어</strong><br>
<a href="README.es.md">Español</a> · <a href="README.fr.md">Français</a> · <a href="README.de.md">Deutsch</a> · <a href="README.ru.md">Русский</a> · <a href="README.pt-BR.md">Português</a>
</p>

조명 제어 대상 플랫폼 **Windows · Android · iOS · macOS**

**0.1.1** · [최신 버전 다운로드](https://github.com/VailElla/LumaSync/releases/latest)

## 설치

- **Windows x64** — ZIP 압축을 풀고 `LumaSync.exe`를 실행합니다. Web Bluetooth와 Web Serial을 지원하는 최신 브라우저를 사용하세요.
- **Android 8+** — APK를 다운로드하여 기기에 직접 설치합니다.
- **macOS 14+** — 유니버설 DMG는 Apple의 공증을 받지 않았습니다. 먼저 다운로드 출처를 확인하고 DMG의 SHA-256을 릴리스 페이지의 값과 대조하세요. 출처를 신뢰할 수 있고 값이 일치하면 DMG를 열고 LumaSync를 응용 프로그램(Applications) 폴더로 드래그한 다음 실행해 보세요. 차단되면 **시스템 설정 → 개인정보 보호 및 보안**에서 LumaSync에만 **그래도 열기**를 선택하세요. 시스템 전체의 보안 기능은 끄지 마세요.
- **iOS 17+** — 소스 코드만 제공합니다. 먼저 `python3 scripts/assets.py`를 실행해 리소스를 생성하세요. Xcode에서 `App/apple/LumaSync.xcodeproj` 파일을 열고 본인의 서명 팀을 선택한 다음 직접 서명하여 기기에서 실행하세요.

## 처음 연결하기

기본 모드는 시뮬레이터이므로 장비 없이도 기능을 시험할 수 있습니다. 실제 브리지에 연결하려면 컨트롤러 사양에 따라 CRC-8 계산에 첫 바이트 `0xF0`을 포함할지 반드시 선택하세요. 프로필 A–E의 미확정 사양은 [Issue #2](https://github.com/VailElla/LumaSync/issues/2)에서 확인하세요. 프로필 목록은 기기 호환성을 보장하지 않습니다.

## 아키텍처

네이티브 CLI와 WebAssembly 모듈은 Rust 코어를 공유합니다. 네 플랫폼 모두 영어와 중국어를 지원하는 공통 오프라인 UI를 사용합니다. BLE와 직렬 통신은 각 플랫폼에서 지원하는 어댑터가 처리합니다. Swift 패키지는 계약 테스트를 위한 독립적인 참조 구현으로만 사용합니다.

클린룸 개발 방식에 따라 명세 작성과 코드 구현을 분리합니다. 연관 펌웨어 도구인 [LumaFlash](https://github.com/VailElla/LumaFlash)(GPL-3.0)는 별도 프로젝트로 관리합니다.

## 문서 안내

- [CLI 사용 안내](docs/CLI.md)
- [아키텍처 및 빌드 방법](docs/architecture/CROSS-PLATFORM.md)
- [조명 제어와 노출 규칙](docs/specs/BUSINESS-RULES-SPEC.md)
- [BLE 프로필과 직렬 브리지 프레임 형식](docs/specs/BLE-TRANSPORT-SPEC.md)
- [기여자를 위한 클린룸 규칙](AGENTS.md)
- [이름 지정 및 상표 지침](docs/compliance/NAMING-AND-TRADEMARK-GUIDE.md)

## 라이선스

[Apache-2.0](LICENSE) · [저작자 표시와 출처 (NOTICE)](NOTICE) · [법적 고지 및 권리자 문의처 (LEGAL.md)](LEGAL.md)
