# 원본 구조와 변경 지점

현재 데스크톱 진입점은 `src/renderer/index.tsx`다. 실제 생성에는 `ConnectedWorkspace`, 오프라인 예제에는 `PreviewWorkspace`를 연다. 구 V3 편집기와 모바일 네이티브 프로젝트는 태그 `v3.1.17`에 보관했다. Windows에 남은 구 세션과 이미지의 이관은 데스크톱에서 처리한다. 아래는 #272에서 정리한 현재 코드의 진입점이다.

| 작업 | 진입점 | 변경할 곳과 지켜야 할 동작 |
| --- | --- | --- |
| 실행·종료와 IPC | `src/main/main.ts` | `desktopIpc.ts`에서 프로젝트·업데이트·바이브 등 도메인별 핸들러를 등록한다. 창을 다시 열어도 등록은 한 번만 하고 요청마다 현재 창을 확인한다. |
| 프로젝트 저장 | `src/main/projects/projectStore.ts` | `projectFiles.ts`가 파일 접근을, `projectManifests.ts`가 잠금·리비전·이력을 맡는다. 스키마 판정은 기존 `validateWorkspaceProject`를 공유한다. 자산·백업·휴지통은 각각 `projectAssets.ts`, `projectBackups.ts`, `projectTrash.ts`에서 처리한다. |
| 단건·큐 생성 | `src/main/nai/workspaceGeneration.ts` | `generationApprovals.ts`가 일회용 승인과 취소를 처리한다. 큐는 `generationQueueRun.ts`에서 입력을 다시 확인한다. 전송은 `generationExecution.ts`를 거치며 저장 재시도는 전송 함수가 없는 `generationRecovery.ts`에서 끝난다. |
| 작업실 화면 | `src/renderer/componenets/ConnectedWorkspace.tsx` | 예약과 중단은 `useWorkspaceGeneration`, 확인과 복구는 `WorkspaceRunFeedback`, 조합과 검수는 `WorkspaceRecipes`에서 다룬다. `useWorkspaceTools`는 MCP 명령을 받을 때 최신 상태를 읽고 `useWorkspaceEffects.ts`는 프리셋 단축키와 미리보기를 관리한다. |

## 현재 작업실에서 요청을 따라가기

- **프로젝트**. `src/main/projects/projectIpc.ts`가 화면의 요청을 받고 `projectService.ts`가 작업을 `projectWorker.ts`로 보낸다. 워커에서 `ProjectStore`를 호출한다. 워커가 멈추면 대기 요청을 실패로 끝낸다. 재시작 시 목록을 읽어 준비를 확인하며 중간에 끊긴 쓰기 작업을 자동으로 반복하지 않는다.
- **바이브와 이미지 검수**. `src/main/vibeIpc.ts`가 프로필과 모델 목록, 초안, 검수를 연결한다. `geminiCuts.ts`는 초안 요청을, `vibeReview.ts`는 검수를 처리한다. 화면의 `WorkspaceRecipes`가 사용자가 고른 검수 결과를 선별·원본 마스크·재촬영 검토로 넘긴다. LLM 응답만으로 이미지 생성을 시작하지 않는다.
- **MCP**. [동봉 서버](../tools/studio-mcp.cjs)가 표준 입출력으로 받은 명령을 로컬 연결로 `src/main/studioMcp.ts`에 전달한다. `useWorkspaceTools`에서 현재 프로젝트 상태를 읽고 예약 검토와 시작을 구분한다. 상태 조회는 사람이 선별한 이미지 ID를 반환한다. 연결 해제 시 세션과 소켓, 대기 요청이 정리된다. [설치와 사용 예시](STUDIO_SKILL.md)
- **Windows 업데이트**. `src/main/desktopUpdates.ts`에서 설정과 현재 창을 연결한다. `signedUpdate.ts`에서 배포 명세를 검증하고 `windowsUpdate.ts`에서 받은 파일의 크기와 해시를 확인한다. 다운로드를 자동으로 설정해도 설치 전에는 사용자 승인을 받는다. [지원 버전과 복구 절차](WINDOWS_UPDATES.md)

이하의 초기 조사와 단계별 기록에는 현재 경로에서 제거한 코드도 등장한다. 구형 IPC와 로컬 AI 관련 변경은 [#270 이후의 데스크톱 경계](#270-이후의-데스크톱-경계)를 참고한다.

## 원본 저장소 조사

조사 기준: `sunho/SDStudio@f2088add103ad683a31e0590448e6e5bb4d71556`.
정적 소스 조사이며 실행 결과가 아니다.

| 영역 | 주요 파일 | 역할 / 검토 지점 |
| --- | --- | --- |
| 앱 진입 | `src/renderer/index.tsx` | 렌더러 시작 |
| 화면 골격 | `src/renderer/componenets/App.tsx` | 상단바·프리셋·탭·하단 대기열 및 전역 대화상자 조립 |
| 생성 설정 | `PreSetEdtior.tsx`, `SceneEditor.tsx` | 위 `componenets` 디렉터리의 설정·씬 편집 UI |
| 씬·생성 대기열 UI | `SceneQueueControl.tsx`, `TaskQueueControl.tsx` | 위 `componenets` 디렉터리의 씬 및 진행 상태 조작 |
| 결과·편집 | `ResultViewer.tsx`, `ImageHistory.tsx`, `InPaintEditor.tsx`, `Tournament.tsx` | 위 `componenets` 디렉터리의 이미지 확인·선별·리터칭 |
| 상태·서비스 조립 | `src/renderer/models/index.ts`, `AppService.ts` | 서비스 인스턴스와 앱 상태. 모듈을 읽는 것만으로 시작되는 동작 주의 |
| 생성 실행 | `src/renderer/models/TaskQueueService.ts`, `models/workflows/` | 작업 실행·시드 진행·워크플로 |
| 프롬프트·저장 | `src/renderer/models/PromptService.ts`, `SessionService.ts`, `ResourceSyncService.ts` | 프롬프트 처리와 JSON 자원 저장 |
| 이미지 처리 | `src/renderer/models/ImageService.ts` | 이미지와 메타데이터 처리 점검 위치 |
| 플랫폼 경계 | `src/renderer/backend.ts`, `backends/electronBackend.ts`, `backends/androidBackend.ts` | 파일·생성·플랫폼 기능의 인터페이스와 구현 |
| NovelAI 요청 | `src/renderer/backends/genVendors/nai.ts`, `backends/imageGen.ts` | 모델·샘플러 매핑, 요청 구성, ZIP 응답 처리 |
| Electron | `src/main/main.ts`, `preload.ts`, `config.ts` | 로컬 파일·설정·IPC·앱 수명 |
| 네이티브 | `src/native/` | C++/node-gyp 기반 태그 관련 모듈 |
| 선택 기능 | `src/localai/`, `externals/`, `android/`, `ios/` | 로컬 AI 및 모바일 통합. 초기 UI 변경과 분리해서 조사 |
| 빌드 | `package.json`, `release/app/package.json`, `.erb/` | 루트/배포 의존성 및 webpack/Electron 빌드 |

위 표의 축약 파일명은 직전 셀의 전체 디렉터리를 따른다. 원본의 `componenets`, `PreSetEdtior`, `TobBar` 오탈자를 포함해 경로를 그대로 사용한다.

## 화면 변경 경계

첫 화면 변경은 기존 서비스와 저장 객체를 유지한 채 `App.tsx` 주변의 조립과 표시를 작게 바꾸는 방향을 권장한다. 모델/API 교체와 세션 스키마 개편을 같은 PR에 넣으면 회귀 원인을 구분하기 어렵다.

단순 브라우저로 열면 `models/index.ts`의 `window.electron == null` 분기에서 Android 백엔드를 선택한다. 웹 브라우저 미리보기를 만들려면 가짜 백엔드 주입 경로부터 마련해야 한다.

## P0에서 확인할 구체적인 항목

1. **모델 매핑:** `nai.ts`가 Anime/I2I를 `nai-diffusion-3`, Inpaint를 `nai-diffusion-3-inpainting`으로 매핑한다. Furry 분기도 V3이다. 최신 모델 지원을 확인한 상태가 아니다.
2. **IP 확인:** `TaskQueueService.ts`의 생성 핸들러는 `https://ip.sunho.kim`에 `uuid` 헤더를 보낸다. 호출은 모바일 조건문 밖에 있고, IP 변경 처리만 모바일 분기에 있다. 필요성과 포크에서의 대체·제거 방향을 검토한다.
3. **업데이트:** `AppUpdateNoticeService.ts`는 원본 릴리스를 조회한다. 생성자와 `models/index.ts` 양쪽에 `run()` 호출이 있고 각 호출이 루프를 시작한다. 중복 시작 경로는 소스로 확인했으며 실행 시 요청 횟수는 미실측이다. `App.tsx`의 다운로드 안내와 루트 `package.json`의 `build.publish`도 원본을 참조한다.
4. **자격증명:** `LoginService.ts` 및 백엔드는 `TOKEN.txt`를 사용한다. 테스트는 가짜 값으로 수행한다.
5. **기존 테스트:** 원본의 `App.test.tsx`는 기본 export를 가정했다. 포크에서는 이 템플릿을 제거했다. 현재 작업실 진입과 화면 동작은 Electron 검사에서 확인하며, 단위 검사는 `npm run test:unit`으로 실행한다.
6. **CI:** `.github/workflows/build.yml`은 여러 OS 패키징과 릴리스 초안 생성, `static.yml`은 저장소 전체 Pages 업로드, `build-local-ai.yml`은 별도 Python 빌드를 정의한다. 초기 문서 작업에서 실행하거나 재설정하지 않았다.

## 독립 검토 후 추가 확인

- **데이터 경로:** `src/main/main.ts`에서 `DEFAULT_APP_DIR = app.getPath('userData') + '/SDStudio'`이며, 이곳의 config를 읽은 뒤 `config.saveLocation`이 있으면 `APP_DIR`을 다시 선택한다. 개발 프로필 분리는 최초 config 읽기 전에 적용해야 한다. 원본 설치본과 실제 경로 충돌은 실행으로 확인하지 않았다.
- **기존 랜덤 조각:** `PromptService.ts`의 `parseWord()`가 `<모음.조각>`을 전개하고 `multi`를 `PromptRandomNode`로 만든다. `lowerPromptNode()` → `pickRandom()`은 `Math.random()`을 사용하며 전달받는 시드가 없다. 새 와일드카드 도입과 기존 기능 개선을 구분한다.
- **UI 최소 변경:** `App.tsx`의 전역 리스너·세션 동기화 수명을 보존하면서 작업영역을 기존 컴포넌트로 조립한다. 가짜 백엔드는 `models/index.ts`의 선택 지점부터 넣되, 전역 서비스와 `nai.ts` 사이 순환 참조를 함께 확인한다.

## 외부 요청·로컬 AI 시작 경로

아래는 이번 검토 범위에서 확인한 경로다. 저장소 전체의 완전한 네트워크 목록은 아니다.

| 위치 | 대상 / 동작 | 발생 조건과 상태 |
| --- | --- | --- |
| `TaskQueueService.ts` | `https://ip.sunho.kim`, `uuid` 및 고정 Authorization 헤더 | 생성 전에 호출. 모바일에서만 결과 활용. 데스크톱 호출 제거 예정 |
| `AppUpdateNoticeService.ts`, `App.tsx` | 원본 GitHub 릴리스 API 및 릴리스 페이지 | 서비스 시작 시 조회 루프. 링크는 사용자 동작으로 열림 |
| `LocalAIService.ts`의 `download()` | `https://huggingface.co/mathneko/localai/resolve/main/LocalAI-${platform}.zip?download=true`, `https://github.com/sunho/BiRefNet/releases/download/sdstudio/quality` | 다운로드 메서드 실행 시 바이너리·가중치 취득. import만으로 다운로드되는 것은 아님 |
| `models/index.ts` → `LocalAIService.statsModels()` | 로컬 파일 확인, 조건 충족 시 로컬 AI 프로세스 시작 | import 시 statsModels가 호출됨. 실행 파일과 quality 모델이 있으면 spawn 경로로 연결 |
| `backends/genVendors/nai.ts` | `api.novelai.net`, `image.novelai.net` | 기존 로그인·계정/생성 요청. 현행 공식 규격과 일치하는지는 P0-03 조사 대상 |

가짜 백엔드 모드에서는 위 외부 요청 및 로컬 프로세스 시작을 통제한다. 실제 생성 모드에서 필요한 NovelAI 통신까지 없앤다는 의미는 아니다.

## 현재 작업실의 태그 자동완성

`PromptField`가 입력 중인 단어를 골라 `searchTags`로 보낸다. 메인에서 입력을 확인하고 `tagSearchClient.ts`가 전용 워커 하나에 전달한다. 워커가 `data/db.csv`를 한 번 읽어 색인을 만들고, 요청 순서대로 후보 이름과 별칭 대상만 돌려준다. 직접 입력은 초기화·검색이 끝나기를 기다리지 않는다. 워커가 중단되면 대기 중인 요청은 빈 목록으로 끝난다. 별칭을 합친 상위 8개와 현재 커서에 대한 확인은 화면에서 처리한다. [비교와 경계 조건](reviews/2026-12-17-tag-search.md)

## 초기 포크의 P0-02 변경 이력

원본 조사와 구분한다. `src/runtimeOptions.ts`가 실행 정책을 정하고 preload는 필요한 두 플래그만 렌더러에 전달한다. `src/renderer/runtime.ts`가 가짜/Electron/Android 백엔드를 고른다. `backends/mockBackend.ts`는 파일·생성 픽스처를 메모리에 보관한다.

데스크톱 IP 확인을 제거했고 업데이트는 기본 비활성·중복 시작 방지이며 포크를 가리킨다. LocalAIService는 오프라인 초기화를 건너뛴다. 메인은 Chromium 원격 요청과 다운로드·프로세스 관련 IPC를, Electron 백엔드는 계정/이미지 API의 선행 호출을 막는다. Google Fonts 원격 import도 제거했다.

비패키징 프로덕션 번들의 preload 위치와 초기화 대기 순서를 실제 기동에 맞게 보완했다. [기동 보고서와 한계](validation/2026-11-20-p0-offline.md)를 참고한다.


### #270 이후의 데스크톱 경계

`src/main/preload.ts`는 현재 작업실의 기능별 메서드를 노출한다. 설정은 `preferences.read`와 `preferences.save`로 언어·테마만 읽고 쓴다. `src/main/config.ts`가 발신 화면과 변경 항목을 확인한 뒤 순서대로 저장한다. 저장 경로와 예전 옵션은 메인 프로세스에서 보존한다. `searchTags`는 같은 화면 확인을 거쳐 전용 태그 검색 워커로 연결된다. 렌더러에서 임의의 IPC 채널을 지정할 수 없다.

구 Python 배경 제거용 프로세스·모델 다운로드·폴더 감시와 별도 포트 탐색은 제거했다. 작업실의 이미지 편집은 NovelAI 전용 처리 경로를, 바이브의 로컬 LLM은 별도 호환 프로필을 쓴다. 오프라인 모드의 Chromium 요청 통제와 메인 기능별 요청 검사는 앱 내부에 적용된다. `npm run test:offline`은 메인 네트워크·세션 진입점 목록 변경을 확인한다. 컨텍스트 메뉴의 Google 검색/시스템 조회도 오프라인에서는 끈다.


## P1-01 오프라인 작업실

`App.tsx`는 기존 서비스 수명을 유지하며 mock일 때 `PreviewWorkspace.tsx`를 표시한다. 메모리 초안/최근 예제 상태는 App에 두어 기존 V3 화면을 다녀와도 유지한다. 새 화면은 V3 Session을 수정하지 않고 이름·개수만 받는다.

`preview/workspaceDraft.ts`가 격자·숫자 입력을 P0-03a 계약으로 투영한다. `MockBackend.renderDraftPreview`는 직접 작성한 SVG 또는 합성 오류만 반환하며 파일/API를 호출하지 않는다. 새 UI의 실행·기록은 V3 대기열과 별개이며 실연결은 P1-02다. 스타일은 PreviewWorkspace 아래에 한정한다.

## P1-01b 예제 씬·대기열

`PreviewWorkspace`는 프롬프트/캐릭터(`WorkspacePrompts`), 결과/기록(`WorkspaceResults`), 설정(`WorkspaceSettings`), 씬/예약(`WorkspaceScenes`)을 조립한다. `App`이 초안·결과와 `WorkspaceQueue`의 수명을 갖는다. 기존 V3 화면으로 전환해도 예약은 유지되고 실행 중인 예제는 계속된다. 두 화면의 전역 알림·대화상자는 공통으로 표시한다.

`WorkspaceState.draft`가 현재 선택한 씬의 편집 원본이다. 다른 씬 선택 또는 예약 시 `snapshotWorkspaceScenes`가 현재 편집을 합쳐 깊은 복사한다. 선택하지 않은 씬의 초안은 `scenes`에 보관한다. UI는 현재 초안을 직접 `scenes`에 중복 쓰지 않는다. V3 Session/TaskQueueService/저장 파일과 연결하지 않는다.

예제 큐는 예약 시 모든 씬을 검증하고 씬 × 반복의 독립 스냅샷을 만든다. 기본 무작위 시드는 **각 작업 실행 시** 결정해 요청/결과에 남긴다. 같은 예약 안의 무작위 시드 충돌은 uint32 범위에서 다음 값으로 이동한다. 고정 0은 바꾸지 않는다. 실행은 직렬이며 중지는 현재 예제 완료 후 다음 작업을 시작하지 않는 동작이다. 실패는 그 작업을 실패로 표시하고 중지한다. 계속은 남은 대기 작업을 실행하며 실패 작업을 자동 재시도하지 않는다. 이 정책은 실 API 취소/과금 정책이 아니다.

한 예약은 최대 60개(화면의 3씬 × 반복 1~10), 결과는 최근 120개다. 오래된 결과는 열기 버튼이 비활성화된다. 캐릭터는 활성 수에 모델 입력 한도 6/22를 적용하고 비활성 포함 보관 슬롯은 32개다. 삭제 취소는 현재 씬에서 마지막 삭제 1건을 복원하며 다음 삭제·씬/화면 전환 시 바뀐다. 새 화면도 기존 whiteMode를 따른다. 모두 mock 전용·메모리 보관이다.


## P0-03b1 신규 인증·전송

`src/main/nai/`는 토큰 보관·새 인증 IPC·오류 코드와 전송기를 분리한다. main.ts는 ready/초기화 후 인증 IPC를 등록하고 preload는 토큰을 반환하지 않는 별도 facade를 제공한다. 생성 경로에는 전송기를 아직 연결하지 않는다. `offlineNetwork.ts`는 기존 defaultSession 차단을 재사용하며, 전송기는 같은 세션을 명시한다. 새 Node HTTP 클라이언트/partition을 추가하지 않았다. 전송 경로 추가를 정적 tripwire 목록에 기록했고 실제 Electron 차단도 검사한다. [상세 경계](NAI_AUTH_TRANSPORT.md).


## 포크 식별·인증 화면

`appIdentity.ts`와 `main/forkProfile.ts`가 bootstrap에서 기본 포크 경로를 선택한다. 기존 중첩/링크 검증을 재사용하고 원본 이름을 보호한다. `NaiAuthSettings.tsx`는 App의 공통 바깥 영역에 있으며 두 화면이 같은 버튼으로 연다. 입력 값은 uncontrolled password DOM 안에만 두고, renderer/auth/tokenInput.ts는 정리·검증/문구만 처리한다. check IPC는 메인 read 이후 상태만 반환한다. 새 모델 전송/저장 타입은 연결하지 않았다.


## 다음 시작 연결 모드 (D-028)

main/networkMode.ts가 부트스트랩 뒤 프로필의 비밀 없는 설정을 읽어 current를 고정한다. main.ts의 runtimeOptions와 preload의 runtime은 이 고정값을 사용한다. network-mode-* IPC는 승인된 메인 문서만 허용하며 오프라인에서도 다음 시작 설정을 저장할 수 있다. 토큰 IPC와 실제 네트워크 차단은 재시작 전까지 그대로다.

NetworkModeSettings 화면은 저장과 재시작을 분리한다. restartPreparation은 V3 saveAll을 기다리고 전후에 작업 유무를 확인한다. TaskQueueService의 activeRuns는 stop/clear 이후에도 아직 끝나지 않은 promise를 추적하는 용도이며 큐 순서/생성 정책을 변경하지 않는다. 실제 native relaunch는 중복 요청을 막고 제어된 close 경로를 사용한다. 임시 작업실 상태를 디스크에 저장하는 기능은 아직 없다.


## 제한된 메인 이미지 응답

main/nai/imageResponse.ts는 단일 엔트리 ZIP의 헤더/디렉터리/descriptor를 먼저 검증한 뒤 Node zlib 스트림의 실제 출력을 제한한다. CRC·PNG 구조 검사 후 바이트를 반환하며 파일 추출/저장이나 픽셀 재인코딩은 없다. transport.sendImage는 같은 전송 기한과 취소 신호를 전달한다. 이 경로는 하네스의 합성/루프백 응답으로 검증했으며 실제 앱의 모델/생성 IPC에는 아직 연결하지 않았다. 렌더러 readPreviewPNGZip은 기존 오프라인 fixture용으로 남는다.


## 연구 전용 1회 생성 도구 (D-032)

일반 main.ts/App/작업실과 별도로 nai-live-entry.cjs가 Electron ready 전에 명시적 외부 테스트 프로필을 선택한다. 저장된 연결 모드·원본 TOKEN.txt·세션은 읽지 않는다. production 프리로드 대신 좁은 validation facade와 기존 신뢰 프레임 검사를 사용한다. 기본 세션은 정확한 생성 HTTPS POST만 허용하고 offline/mock은 IPC와 전송 전에 거부한다. 목적지 치환은 합성 하네스 내부에만 있다.

LiveValidation은 고정 후보의 해시와 수동 웹 비용 근거를 묶고 wx 기록으로 1회를 선점한다. NaiTransport의 선택 diagnosticCapture가 수신 바이트를 먼저 비공개 파일에 남기고 기존 해석기가 검증한다. capture 미지정인 일반 경로는 오류 본문을 폐기한다. 연구 창은 내용 없는 내부 사유를 명시적으로 읽는 진단 도구이며 운영 renderer/preload의 내부 사유 접근은 정적 검사로 금지한다. 결과 PNG/원문 파일은 일반 프로젝트·씬·대기열 저장 형식이 아니다. [실행·한계](NAI_LIVE_VALIDATION.md).

## 운영 이미지 MIME 정책 (D-036)

`NaiTransport.sendImage`는 운영 기본값으로 2xx의 미분류/미지정 MIME을 ZIP 시작부로 선별 수신하고, 기존 제한된 ZIP·PNG 해석을 통과한 원본 PNG만 반환한다. 원문 `send`의 연구 opt-in과 구분한다. 새 Node 네트워크 경로·다른 partition·목적지 옵션을 추가하지 않는다.

메인 전용 `responseMediaType.ts`는 길이 제한/파라미터 제거/형식 검사를 하고 present/absent/invalid를 구분한다. 선택 observer에는 이 결과와 HTTP 상태만 전달하며 연구 결과 파일도 재검사한다. 기존 분류 other를 임의의 실제 MIME으로 치환하지 않는다. 제품 생성 IPC/모델 바인딩·프로젝트 저장·대기열 연결은 아직 후속이다.

## 신규 프로젝트 저장 기반 (D-037)

workspaceProject.ts는 V3와 독립된 허용 스키마/고정 오류·IPC 타입이다. WorkspaceDraft/Scene의 type import만 사용하며 renderer 서비스/계정 모듈을 메인에서 실행하지 않는다. main/projects/projectStore.ts는 고정 포크 프로필 아래 manifest·불변 history·내용 해시 PNG를 관리한다. PNG 검사는 main/nai/imageResponse.ts의 동일 구조 검사 함수를 재사용한다.

main.ts는 인증과 같은 trusted frame 검사로 projects IPC를 등록한다. offline은 이 로컬 동작을 차단하지 않는다. preload.projects는 list/create/open/save/history/recover만 제공하며 임의 경로·PNG 입력/반환은 없다. 메인 내부 addPNG/readPNG는 후속 실제 생성 연결용이다. 기존 작업실 상태·MockBackend·V3 서비스에는 아직 연결하지 않는다. [상세 저장/복구](PROJECT_STORAGE.md).

## 프로젝트 UI·worker·닫기 수명 (D-039)

App이 ProjectController를 소유하고 WorkspaceProjectControls의 조작부/공유 dialog를 분리한다. 이력·목록/오류·저장 바인딩은 서비스 스냅샷이며 프롬프트 편집 원본은 기존 WorkspaceState다. snapshotWorkspaceScenes로 현재 선택 씬의 편집을 합쳐 저장하며 저장 중 캡처한 fingerprint만 저장됨 기준으로 삼는다. 프로젝트를 열면 이전 예제 기록/대기열을 비우되 pending/running이 있으면 전환하지 않는다.

projectIpc는 awaited ProjectOperations를 받는다. 일반 main.ts는 ProjectService를 주입하며 worker_threads의 고정 projectWorker가 허용된 list/create/open/save/history/recover/copy만 실행한다. worker에 Electron 세션/인증을 넘기지 않는다. 기존 동기 ProjectStore는 코어 검사와 파일 원자성/잠금 정책을 유지한다. 실행 중 main 전송 타이머와 프로젝트 I/O를 같은 스레드에서 돌리지 않는다.

ProjectCloseCoordinator가 native close를 보류하고 승인된 메인 문서의 프로젝트 결정/V3 저장 완료 응답을 기다린다. 요청은 workspace-close-request, 응답은 trusted finish/cancel이다. 새 창 생성 때 승인 상태를 reset한다. App의 전체 입력 영역은 저장/닫기 준비 중 inert이고 dialog는 그 바깥에 있다. 앱 종료 준비 실패는 창을 유지하며 임의 timeout 종료나 자동 잠금 해제는 없다. 모바일의 기존 backend close 동작은 유지한다.

PR #19 후속(D-040): worker 생성/종료는 PROJECT_SERVICE_STOPPED로 고정해 UI에서 명시적으로 restartStorage할 수 있다. 기존 pending 호출은 실패로 끝내며 재전송하지 않는다. restart는 과거 worker를 종료한 후 새 worker의 list만 확인한다. native close는 renderer crash/unresponsive 상태에 한해 메인 dialog로 취소/기다리기 또는 버리기를 고르며 타이머 자동 승인은 없다. 정상 trusted finish 경계는 유지한다. Linux 실제 ASAR 패키지에서도 worker 저장/복구/닫기를 검증했으므로 이 환경에서 불필요한 unpack 변경을 하지 않았다.

## 현재 씬 기본1장·PNG 연결 (D-041)

non-mock Electron은 별도 ConnectedWorkspace를 명시적으로 열며 App의 WorkspaceState/ProjectController를 공유한다. mock PreviewWorkspace/메모리 큐는 유지한다. prepare/run/결과 보관은 main WorkspaceGeneration 단일 경로, body는 workspaceBinding의 고정 V4.5 기본 요청, 전송은 기존 createNaiTransport→sendImage다. 암호 토큰·원문 오류·목적지 선택권을 renderer/worker에 넘기지 않는다.

prepare와 run에서 고정 ProjectService worker의 generationSnapshot으로 저장된 manifest/리비전/잠금/한도를 확인한다. D-042부터 준비/실행은 기존 PNG를 전부 읽지 않고 명시적 open/copy/recover에 전체 검사를 남긴다. 정상 PNG는 main-only worker addPNG로 append하며 image 조회는 승인 문서·UUID manifest 참조로 제한한다. 저장 실패는 API 재호출 없이 pending PNG를 저장하거나 입력/이번 결과만 새 프로젝트에 보관한다. generation.status는 main의 active/pending만 알리며 정상 native finish/연결 모드 restart도 main 상태로 거부해 UI 통지 지연을 보완한다.

새 PNG의 binding/versioned body hash 때문에 manifest v2를 명시적으로 쓴다. v1 읽기/이력 복구는 유지한다. 첫 정제 MIME 진단은 파일 단위의 메인 observer이며, 이번 루프백 검증을 실제 NovelAI MIME 확인으로 기록하지 않는다. [상세](WORKSPACE_GENERATION.md), [검증](validation/2026-11-22-workspace-generation.md).


D-042의 main-only worker readManifest/image는 renderer projects IPC를 늘리지 않는다. generation.image는 UUID 참조 검사와 선택 PNG 해시·크기 검사를 worker 안에서 수행한다. ProjectController는 이미 반환된 스냅샷의 imageRecords를 복사해 ConnectedWorkspace에 제공하며 리비전 변경마다 projects.open을 재호출하지 않는다. retrySave가 이미 커밋된 UUID를 발견하면 이 image 경로로 그 파일을 확인한 뒤 pending을 해제한다.


## 선택 씬·반복 기본 생성 (D-043)

WorkspaceGeneration이 main 메모리의 예약 snapshot·확정 시드/body hash·5분 일회용 묶음 ticket·직렬 상태를 소유한다. prepareQueue/prepareRemaining/runQueue/queueStatus/clearQueue의 고정 IPC를 기존 trusted frame 경계 뒤에 추가한다. renderer가 request JSON·모델/목적지·토큰·파일 경로를 넘기지 않는다. run과 runQueue는 공통 execute→sendImage→pending→persist를 사용한다.

ConnectedWorkspace는 별도 ConnectedQueueControls에서 씬 선택·반복·진행/중지·저장 결과 선택을 제공한다. 실행 중 queueStatus의 최신 결과 snapshot은 현재 리비전과 일치할 때만 controller에 반영한다. 멈춘 뒤 과거 snapshot은 상태 폴링으로 다시 보내지 않는다. 준비/확인은 네트워크0, 실행은1건씩·실패 시 중지·자동 재시도 없음이다. 새 PNG worker 저장/단건 읽기는 기존 작업을 사용하며 worker 권한/manifest 형식은 바꾸지 않는다. 입력 보존·충돌·미전송 작업 재확인·close/restart 경계는 [WORKSPACE_QUEUE.md](WORKSPACE_QUEUE.md).


D-044에서 큐의 전체 프로젝트 fingerprint를 제거했다. prepareRemaining/runQueue는 pending/preparing task의 scene ID와 draft deep equality만 같은 helper로 검사한다. metadata-only 변경은 최신 리비전으로 실행하되 각 execute/addPNG의 기대 리비전 검사는 유지한다. 전송 전 실패는 pending+고정 오류로 보존하고, sendImage 진입 뒤 실패는 기존 failed/result-pending으로 남긴다. conflictSceneId는 bounded 로컬 ID이며 generationPresentation에서 로컬 씬 이름으로 표시한다. 이 helper는 삭제된 체크 ID도 렌더/prepare 전에 걸러낸다.


D-045: main의 stoppedItemId와 renderer의 queueOutcome이 현재 중단 원인을 대응시킨다. 현재 오류와 과거 작업 이력을 분리하고 result-pending은 독립적으로 UI에 반영한다. 로컬 작업 세대가 지난 폴링은 버리며 준비 직후/실패 직후 큐 메타데이터를 즉시 갱신한다. 새 trusted generation-exclude-scene IPC는 현재 충돌 씬의 pending만 체크 확인 뒤 skipped로 바꾸는 메모리 조작이며, model/body/목적지/파일 경로·PNG 쓰기 권한은 받지 않는다. pending이 남으면 새 확인 없이는 실행하지 않는다.

## D-061 참조 자산과 공통 생성

공용 workspaceReference는 타입·역할/wire 대응·한도만 제공한다. ConnectedReference는 파일 선택/드롭과 실제 전송 미리보기·편집, generation importReference는 로컬 준비, ProjectStore/직렬 projectWorker는 sharp 전처리와 원본/파생 불변 파일을 담당한다. workspaceBinding은 검증된 파생 바이트만 참조 배열에 넣으며 WorkspaceGeneration의 기존 단일/큐/저장-only를 재사용한다. draft.reference를 저장한 프로젝트는v5이며 새 create의 선택적 원본 UUID는 참조 자산만 복사한다. 현재 범위는 [V5_REFERENCE.md](V5_REFERENCE.md)다.
