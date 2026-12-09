# Apple Silicon용 설치 후보

M 시리즈 Mac용 후보는 `NAI-Window-Studio-mac-arm64.zip`입니다. 검증 대상은 macOS 15의 arm64 환경입니다. Intel Mac과 다른 macOS 버전은 별도 확인이 필요합니다.

1. GitHub에 로그인하고 [Desktop runtime checks](https://github.com/HyunnJg/SDStudio/actions/workflows/build.yml)에서 사용하려는 커밋의 **apple-silicon** 검사가 통과한 실행을 엽니다. 실행 하단 **Artifacts**에서 **macOS-arm64-candidate**를 받습니다. 후보는 7일간 보관합니다.
2. 내려받은 아티팩트와 그 안의 설치 ZIP을 풀고 **NAI Window Studio.app**을 사용자 홈의 **응용 프로그램** 폴더(`~/Applications`)에 옮깁니다. 그 위치에서 앱을 엽니다.
3. **프로젝트 열기**에서 기존 프로젝트를 선택합니다. 다른 컴퓨터에서 옮길 때는 원래 작업실에서 만든 백업 폴더를 **더 보기 → 백업에서 복원**으로 가져옵니다. NovelAI 자격증명은 새 Mac의 **API 관리**에 입력합니다. [백업과 복원](WORKSPACE_BACKUP.md)
4. AI 도구를 연결하려면 **API 관리 → AI 도구 연결 (MCP)**에서 연결을 켜고 이 Mac에 표시된 설정을 복사합니다. 설정에는 설치한 앱의 실행 경로가 들어가므로 앱을 옮겼다면 다시 복사합니다. [MCP 사용법](STUDIO_MCP.md)

후보에는 번들의 무결성을 검사하는 임시 서명(ad hoc)을 사용합니다. Apple Developer ID 서명과 공증은 적용하지 않았습니다. 인터넷에서 받은 파일은 Finder에서 처음 열 때 macOS가 실행을 차단할 수 있습니다. 출처와 커밋을 확인한 후 해당 앱의 실행을 허용하는 방법은 [Apple의 안내](https://support.apple.com/en-us/102445)를 따르세요.

CI는 ZIP을 새 위치에 풀어 번들 서명을 확인하고 그 안의 실행 파일로 작업실을 시작합니다. 합성 자격증명의 암호화 저장·읽기, 프로젝트 백업·복원, 선별한 컷의 PNG·WebP 내보내기, 동봉 MCP의 6장 예약·중단·연결 해제를 검사합니다. Finder의 경고 화면과 개인 키체인의 첫 접근 대화상자는 직접 확인할 항목입니다.
