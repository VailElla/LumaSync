<h1 align="center">LumaSync</h1>

<p align="center">
<a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.zh-TW.md">繁體中文</a> · <a href="README.ja.md">日本語</a> · <strong>한국어</strong><br>
<a href="README.es.md">Español</a> · <a href="README.fr.md">Français</a> · <a href="README.de.md">Deutsch</a> · <a href="README.ru.md">Русский</a> · <a href="README.pt-BR.md">Português</a>
</p>

조명 제어 대상 플랫폼 **Windows · Android · iOS · macOS**

## 1단계

Swift 참조 라이브러리와 하드웨어 없이 실행할 수 있는 테스트를 제공합니다. 클라이언트는 개발 중입니다. `swift test`

클린룸 개발 방식에 따라 명세 작성과 코드 구현을 분리합니다. 연관 펌웨어 도구인 [LumaFlash](https://github.com/VailElla/LumaFlash)(GPL-3.0)는 별도 프로젝트로 관리합니다.

## 문서 안내

- [조명 제어와 노출 규칙](docs/specs/BUSINESS-RULES-SPEC.md)
- [BLE 프로필과 직렬 브리지 프레임 형식](docs/specs/BLE-TRANSPORT-SPEC.md)
- [Windows · Android · iOS · macOS](docs/architecture/CROSS-PLATFORM.md)
- [기여자를 위한 클린룸 규칙](AGENTS.md)
- [이름 지정 및 상표 지침](docs/compliance/NAMING-AND-TRADEMARK-GUIDE.md)

## 저장소 구조

| 경로 | 예정된 역할 |
| --- | --- |
| `App/` | 앱 진입점과 플랫폼별 타깃 |
| `Packages/StrobeCore/` | 도메인 규칙과 상태 모델 |
| `Packages/StrobeBLE/` | BLE 전송과 프로필 어댑터 |
| `Packages/StrobeUI/` | 재사용 가능한 SwiftUI 뷰와 컨트롤 |
| `Packages/StrobeTests/` | 단위 테스트와 프레임 규격 검증 |
| `docs/specs/` | 기능 및 통신 규격 |
| `docs/architecture/` | 모듈 설계와 데이터 흐름 |
| `docs/compliance/` | 이름 및 공개 전 점검 |
| `.github/workflows/` | CI 검사 |

## 라이선스

[Apache-2.0](LICENSE) · [저작자 표시와 출처 (NOTICE)](NOTICE) · [법적 고지 및 권리자 문의처 (LEGAL.md)](LEGAL.md)
