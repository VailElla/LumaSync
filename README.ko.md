<h1 align="center">LumaSync</h1>

<p align="center">
<a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.zh-TW.md">繁體中文</a> · <a href="README.ja.md">日本語</a> · <strong>한국어</strong><br>
<a href="README.es.md">Español</a> · <a href="README.fr.md">Français</a> · <a href="README.de.md">Deutsch</a> · <a href="README.ru.md">Русский</a> · <a href="README.pt-BR.md">Português</a>
</p>

LumaSync는 저전력 블루투스(BLE)로 플래시와 지속광 조명을 제어하기 위한 SwiftUI 프로젝트입니다.

## 0단계 · 명세와 프로젝트 골격

현재 저장소에는 설계 문서와 비어 있는 모듈 디렉터리가 있습니다. 아직 빌드하거나 설치할 수 있는 앱은 없습니다.

클린룸 개발 방식에 따라 명세 작성과 코드 구현을 분리합니다. 연관 펌웨어 도구인 LumaFlash(GPL-3.0)는 별도 프로젝트로 관리합니다.

## 문서 안내

- [조명 제어와 노출 규칙](docs/specs/BUSINESS-RULES-SPEC.md)
- [BLE 프로필과 직렬 브리지 프레임 형식](docs/specs/BLE-TRANSPORT-SPEC.md)
- [SwiftUI 구조와 데이터 흐름](docs/architecture/SWIFTUI-APP-STRUCTURE.md)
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
| `.github/workflows/` | 도입 예정인 CI 검사 |

## 라이선스

[Apache-2.0](LICENSE) · [저작자 표시와 출처 (NOTICE)](NOTICE) · [법적 고지 및 권리자 문의처 (LEGAL.md)](LEGAL.md)
