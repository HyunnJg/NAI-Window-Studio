# Ubuntu 작업실 설치 후보

대상은 **Ubuntu 24.04 LTS, x86-64(amd64)**입니다. 설치하려는 커밋의 [Desktop runtime checks](https://github.com/HyunnJg/SDStudio/actions/workflows/build.yml)에서 **desktop (ubuntu-24.04)** 검사가 통과하면, GitHub에 로그인해 실행 하단의 **ubuntu-24.04-amd64-candidate**를 내려받을 수 있습니다. 검사에 사용한 설치본을 7일 동안 보관합니다.

1. 내려받은 ZIP을 빈 폴더에 풉니다. 그 폴더에서 `sudo apt install ./*.deb`를 실행하면 앱과 필요한 패키지가 함께 설치됩니다.
2. 데스크톱의 애플리케이션 메뉴에서 **NAI Window Studio**를 엽니다. 터미널에서는 일반 사용자로 `sdstudio-hyunnjg`를 실행할 수 있습니다.
3. **API 관리**에서 NovelAI 토큰을 입력합니다. 검증 환경은 X11 그래픽 세션과 사용자 D-Bus에 연결된 GNOME 키링을 사용합니다. 자격증명을 기억하려면 키링이 잠금 해제되어 있어야 합니다. 키링을 사용할 수 없으면 세션에서만 사용할 수 있습니다.
4. 다른 컴퓨터의 프로젝트를 이어서 편집하려면 **상단 프로젝트 이름(▾) → 백업에서 복원**에서 작업실 백업 폴더를 선택합니다. 복원 후 한 장 이상 선별하면 결과 목록의 **선별 컷 내보내기…**로 PNG나 WebP를 저장할 수 있습니다. [백업과 복원](WORKSPACE_BACKUP.md)
5. AI에서 작업하려면 **API 관리 → AI 도구 연결 (MCP)**에서 연결을 켜고 설정을 복사합니다. 설치한 Linux 앱과 동봉 서버의 경로가 들어 있습니다. [예약·중단·연결 해제](STUDIO_MCP.md)

검사는 Xvfb에 실제 Xfce 세션을 띄워 패키지를 설치한 뒤 메뉴에서 첫 창을 열고 닫은 뒤 해당 프로세스의 종료를 확인합니다. 설치된 실행 파일로 토큰 저장·복호화, 폴더 대화상자를 대체한 IPC 경로로 백업·복원과 선별 컷의 PNG·WebP 저장, 동봉 MCP의 6장 예약과 연결 해제까지 확인합니다. 생성 응답에는 로컬 모의 서버를 사용합니다. 기본 Linux 빌드는 AppImage를 만듭니다. CI는 준비된 앱에서 `npm exec -- electron-builder --linux deb --x64 --prepackaged release/build/linux-unpacked --publish never`로 DEB를 만듭니다. Wayland 전용 세션, KDE 지갑, ARM64와 다른 배포판은 별도 검증 대상입니다.
