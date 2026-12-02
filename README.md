# SDStudio

NovelAI로 여러 씬을 반복 생성하고, 마음에 드는 컷을 선별해 PNG나 ZIP으로 저장하는 데스크톱 작업실입니다.

![씬 세 개를 연 SDStudio 작업실. 왼쪽에 프롬프트, 가운데에 등대 그림, 오른쪽에 반복 예약과 결과 목록이 보입니다.](docs/images/desktop-workspace.png)

*Windows 작업실에서 촬영한 화면입니다. 등대 그림과 프로젝트는 화면 소개를 위해 만든 오프라인 예시입니다.*

## 첫 프로젝트

1. **메뉴 → API 토큰·연결 모드**에서 NovelAI 토큰을 설정합니다.
2. 씬에 프롬프트를 쓰고 모델과 해상도를 고릅니다. **이미지 추가**에서 변형할 원본이나 정밀 참조를 붙일 수 있습니다.
3. 한 컷은 **이미지 생성**, 여러 컷은 **조합으로 예약**을 사용합니다. 인물과 감정을 조합하고 반복 횟수와 참조 추가분을 확인합니다.
4. 오른쪽 결과 목록에서 **선별**을 켜고 남길 컷을 고릅니다. 선별이 비어 있는 씬만 다시 예약하거나 선택한 원본 PNG들을 ZIP으로 저장할 수 있습니다.

**선별 → 게임 자산 ZIP**에서 인물·표정별 파일명을 정할 수 있습니다. **추천 표정 ID**에서 영문을 고르면 `단비_기쁨_01.png`가 `단비_happy_01.png`로 바뀝니다. 직접 입력한 표정 ID는 유지됩니다. ZIP에는 원본 PNG, 파일명과 시드·모델을 연결한 JSON·CSV, 인물별 표정 수량표(`ASSETS.md`)가 함께 담깁니다.

개발 버전에서 **목표 표정 점검**으로 필요한 표정을 고르면 `assets.json`의 `targetCoverage`에 선택한 영문 표정 ID와 빠진 인물·표정 쌍이 담깁니다. 예를 들어 단비의 슬픔 컷이 빠지면 `missing`에 `{"characterId":"단비","expressionId":"sad"}`가 들어갑니다. 이번 ZIP에 한 장 이상 포함된 인물만 집계하며, 선택한 목표를 모두 채웠을 때는 `missing`이 빈 배열입니다.

같은 화면의 **보충 촬영 초안**에서 인물별 캐릭터 프리셋을 확인하고 **조합으로 초안 복사**를 누르면, 빠진 표정당 한 컷씩 준비합니다. ZIP을 저장하거나 창을 닫은 뒤 **조합으로 예약**에서 내용과 장수를 조정할 수 있습니다. [게임 자산 목록의 필드와 표정 ID](docs/DEVELOPMENT.md#게임-자산-zip의-assetsjson)

기존 컷의 얼굴과 복장을 이어가려면, 정밀 참조를 지원하는 씬에서 그 인물의 선별 컷을 열고 **참조로**를 누르세요. **조합으로 예약**의 인물 이름 옆 **첫 참조**에서 방금 추가한 카드의 씬 이름과 참조 번호를 고릅니다. 보충 컷을 선별할 때는 주머니 같은 작은 디테일도 원본과 비교해 보세요.

**이미지 추가 → 이미지 도구** 또는 생성 결과의 **이미지 도구**에서 배경 제거·선화·스케치·채색·표정 변경·글자 및 잡물 제거를 실행할 수 있습니다. **픽셀 스냅**은 기기에서 픽셀 그림의 격자와 색상을 정리합니다. 변환 전후를 비교하고, 결과를 PNG로 저장하거나 작업실의 변형·참조 입력으로 다시 사용할 수 있습니다.

## 설치와 개발

개발 버전에서 예전 세션을 쓰려면 **메뉴 → V3 자료 가져오기**를 여세요. 미선별 결과와 대진표는 같은 창의 **원래 V3 편집기 열기**에서 확인할 수 있습니다.

Windows x64 공개 프리릴리스는 `3.1.12-rc.4`입니다. 설치 파일에는 코드 서명이 없어 Windows SmartScreen이 게시자 경고를 표시할 수 있습니다. 같은 릴리스의 **Assets**에서 설치 파일, 동봉 바이너리의 대응 소스 ZIP, `SHA256SUMS.txt`를 받을 수 있습니다. [3.1.12-rc.4 다운로드](https://github.com/HyunnJg/SDStudio/releases/tag/v3.1.12-rc.4)

다운로드한 폴더에서 아래 PowerShell 명령을 실행하고, 출력된 해시가 `SHA256SUMS.txt`의 같은 파일명 옆 값과 일치하는지 확인하세요.

```powershell
Get-FileHash .\SDStudio-Setup-3.1.12-rc.4-win-x64.exe -Algorithm SHA256
Get-FileHash .\SDStudio-corresponding-sources-3.1.12-rc.4-win-x64.zip -Algorithm SHA256
```

내장 태그 자동완성은 영문 태그를 기준으로 합니다. 씬과 프리셋에는 한글을 입력하고 저장할 수 있습니다. [소스에서 실행하거나 설치 파일 만들기](docs/DEVELOPMENT.md)

프로젝트와 선별 결과, 프롬프트 라이브러리, 저장한 촬영 조합을 함께 보관하려면 [Windows 작업실 백업과 복원](docs/WORKSPACE_BACKUP.md)을 참고하세요.

[현재 상태](docs/STATUS.md) · [작업 계획](docs/ROADMAP.md) · [설계 결정](docs/DECISIONS.md) · [라이선스 조사](docs/LICENSE_REVIEW.md)

## 원작과 크레딧

원작 SDStudio의 앱 코드는 원작자의 패키지에 MIT로 표시되어 있습니다. HyunnJg가 이 포크에 새로 기여한 부분도 MIT로 제공합니다. 네이티브 모듈과 외부 구성요소에는 각각의 고지가 적용됩니다. [원작의 MIT 선언](https://github.com/sunho/SDStudio/blob/f2088add103ad683a31e0590448e6e5bb4d71556/package.json) · [포크 변경분의 MIT 전문](LICENSE)

Sunho Kim의 SDStudio를 기반으로 한 독립 포크입니다. 원작의 씬·선별·리터칭 작업 흐름과 Git 이력을 이어받았습니다. [원본 프로젝트 소개와 화면](https://github.com/sunho/SDStudio/tree/f2088add103ad683a31e0590448e6e5bb4d71556) · [원작자와 기여 출처](CREDITS.md) · [고지 확인 범위](docs/licenses/APP_LICENSE_STATUS.md)

원작자는 이미지 씬 기능의 출발점으로 [dendenai.xyz의 프리셋 기능](https://dendenai.xyz)을 명시했습니다.
