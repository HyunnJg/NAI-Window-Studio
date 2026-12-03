> 현재 휴지통/v6 계약은 [WORKSPACE_TRASH.md](WORKSPACE_TRASH.md)를 함께 따른다. 아래의 최초 v1 구조와 구분한다.

# 새 작업실 프로젝트 저장 기반 — P0-03b2

2026-11-22. 런타임 `a7735f982f7a5fba100d866bf0967149a95cd967`. 기준: PR #17 병합 `30d238181d7c4d48262a40e2d1c8be04554ffd07`. 결정 D-037.

이번 범위는 **독립 저장 형식·메인 저장소·신뢰 프레임 IPC**다. 기존 작업실은 계속 메모리 기반 mock이며 저장/열기 버튼·종료 시 저장·대기열/실제 생성 연결은 다음 단계다. IPC가 있다고 현재 화면의 초안이 자동 저장되는 것은 아니다. V3 파일의 읽기/변환/저장 코드는 바꾸지 않았다.

## 형식과 위치

저장 위치는 포크 userData 아래 `projects-v1/<UUID>/`로 고정한다. IPC는 경로를 받지 않고 소문자 UUIDv4와 SHA-256만 받는다. config.saveLocation·TOKEN.txt·기존 V3 세션을 탐색하거나 자동 복사하지 않는다. 폴더는 목록 조회만으로 생성하지 않고 명시적인 create 때 만든다.

| 파일 | 의미 |
| --- | --- |
| project.json | format=sdstudio-workspace, version=1, id, name, selectedSceneId, scenes, images |
| history/<revision>.json | 수정 직전 유효한 manifest의 원본 바이트. revision은 그 바이트의 SHA-256이며 덮어쓰지 않음 |
| images/<sha256>.png | 검증된 PNG 원본 바이트. 내용 해시로 식별하며 재인코딩·메타데이터 추출/변형 없음 |
| write.lock | 프로젝트별 배타적 저장 잠금. 정상 종료 시 제거, 비정상 종료 후 남으면 자동 삭제하지 않음 |
| .next-<UUID>.json | 원자적 교체용 임시 파일. 정상 실패 경로에서 정리, 프로세스 강제 종료 때 남을 수 있음 |

V3 Session.version=1과 새 format/version은 관계없다. 같은 파일의 자동 승격이나 V3 → 현대 모델 변환을 구현하지 않는다. 포크 버전을 되돌려도 원래 V3 파일은 그대로이며 새 프로젝트는 별도 폴더에 남는다. 새 형식을 모르는 앱이 읽거나 변환한다고 가정하지 않는다.

## 저장할 내용

씬별 편집 초안과 선택 씬을 저장한다. `snapshotWorkspaceScenes`로 현재 편집 초안을 합친 명시적 스냅샷을 호출자가 제공해야 한다. 배열 순서·비활성 캐릭터·논리 격자 칸·무작위/고정 모드·고정 시드 문자열 0을 보존한다. 빈 시드/스텝 등 편집 중인 문자열과 `|`도 저장할 수 있다. **저장 형식 검사와 생성 가능 여부/API 규격 검사는 다르다.** 저장 시 요청 투영·랜덤 시드 생성·와일드카드 전개를 하지 않는다.

이미지 기록에는 명시적인 model/sampler/noiseSchedule, 실제 사용 시드 숫자, 당시 초안, sceneId, PNG 해시/크기를 둔다. 이는 향후 생성 연결이 올바른 최종 전개 초안과 식별값을 넘길 전제이며 현재 코드가 실제 API 요청/모델 의미를 검증했다는 뜻은 아니다. 임의 요청 JSON·인증 헤더·전송 오류 원문을 저장하지 않는다. 전체 모델별 요청 body의 완전한 provenance는 실제 바인딩 단계에서 별도 결정한다. 삭제된 씬의 과거 이미지 기록도 잃지 않도록 manifest 저장은 기존 images를 유지한다.

허용 키만 검사하고 알 수 없는 키·중복 ID·잘못된 enum/격자·넓은 경로 문자열은 거부한다. 텍스트 내용 자체는 사용자가 작성한 프롬프트로, 사람이 자격증명을 프롬프트에 붙여 넣는 행위까지 판별하는 도구는 아니다. 파일은 비공개 데이터로 취급한다.

로컬 한도: manifest 2 MiB, 씬 60개, 씬당 비활성 포함 캐릭터 32개, 휴지통 포함 이미지 기록 640개, PNG 하나 32 MiB·16,777,216픽셀, 개발판의 프로젝트별 결과 PNG·참조 자산 합계 2,560 MiB(2.5 GiB), 공개 rc.6은 120개·256 MiB. create 프로젝트 수/한 프로젝트 이력은 최대 1000개 정책이다. 이력·PNG를 자동 정리하거나 삭제하지 않는다. 보관 이력을 포함한 디스크 총용량 제한이나 압축 저장은 구현하지 않았다. 변경 전 텍스트 양을 제한하고 최종 UTF-8 JSON 바이트 수도 검사한다.

## 쓰기·충돌·복구

1. UUID/리비전/내용을 검사하고 `wx` 잠금을 얻는다. 다른 저장이나 남은 잠금이 있으면 PROJECT_BUSY다.
2. 현재 manifest를 검사하고 호출자가 읽은 리비전과 비교한다. 다르면 PROJECT_CONFLICT로 거부한다. D-039/D-042의 일반 save·생성 준비는 기존 PNG 본문을 다시 검사하지 않는다. 목록은 manifest 메타데이터만 검사하며 모든 PNG 무결성은 명시적 open/copy/recover 때 검사한다.
3. 수정 전 manifest를 history에 동일 바이트로 보존하고 새 manifest를 임시 파일에 `wx`/0600으로 쓴 뒤 fsync·rename한다. 정상 실패 경로는 원본·이력을 유지하고 잠금/임시 파일을 정리한다.
4. Linux에서 신규 폴더와 이력/이미지/manifest 디렉터리도 fsync한다. Windows는 이 방식의 디렉터리 fsync를 건너뛴다. Windows rename/ACL과 전원 차단 내구성은 실측하지 않았다. rename 뒤 디렉터리 fsync/잠금 정리 등이 실패하면 오류여도 교체됐을 수 있으므로 다시 읽어 리비전을 확인해야 한다.
5. 손상·미지원 버전·한도 위반이면 읽기/저장을 거부하고 원본을 보존한다. 자동 이력 선택·자동 파일 교체는 없다. `recover(id, revision)`은 사용자가 고른 유효한 이력과 PNG를 검증해 **새 UUID의 복사본**을 만든다. 손상/상위 버전인 원본은 그대로 둔다.

PNG는 기존 응답 해석기의 PNG 구조/CRC/크기 검사를 재사용하고 원본 바이트를 저장한다. 같은 내용 해시 파일이 있으면 바이트 동일성을 확인한다. open/recovery는 참조 파일의 해시와 크기를 확인한다. 이미지가 손상/분실됐으면 manifest 이력만으로 복원할 수 없고 명시적 오류가 난다. PNG 픽셀·IDAT 전체 디코딩이나 이미지 품질/메타데이터 의미 확인은 하지 않는다.

파일은 같은 fd에서 lstat/fstat 대응·일반 파일/최종 심볼릭 링크 거부·상한 읽기를 한다. 관리하는 profile/projects/project/images/history 경로의 링크도 거부한다. 이미 실행된 포크 프로필 보호에 더하는 경계이며 같은 사용자 권한의 악성 프로세스와 경로 교체 경쟁 전체를 봉쇄하는 파일시스템 샌드박스라는 뜻은 아니다. 쓰기 실패/강제 종료 때 참조되지 않는 이미지·임시 파일/부분 이력이 남을 수 있다. 원본 보호를 위해 자동 제거/잠금 강제 해제는 제공하지 않는다. 별도 복사·복구 UI를 붙일 때 안내한다.

## IPC와 후속 화면

`window.electron.projects`의 list/create/open/save/history/recover만 제공한다. 기존 인증과 같은 현재 메인 창·최상위 프레임·승인 문서 검사를 재사용한다. 로컬 파일 기능이라 오프라인에서도 허용한다. 반환 오류는 고정 PROJECT_* 코드이며 OS 예외 원문/절대 경로를 반환하지 않는다. 기존 범용 파일 IPC까지 이 정책으로 전환한 것은 아니다.

PNG add/read는 **메인 내부 메서드**뿐이다. 렌더러가 임의 PNG·파일 경로·이미지 바이트를 올리는 IPC를 열지 않았다. 일반 앱은 준비된 IPC를 등록하지만 자동 저장/생성/수집은 하지 않는다. mock의 SVG 예제 결과를 실제 PNG로 저장하지 않는다.

다음 화면 PR: 현재 초안 저장·목록 열기·명시적 이력 복구, 저장 전환 중 새 작업 차단, 미저장 편집 덮어쓰기 확인, 손상/미지원/충돌/남은 잠금 안내, 화면 왕복·프로세스 재시작 후 복원. 재시작 준비와 종료 저장은 이 UI 연결 후 함께 검증한다. 실제 생성 PNG/최종 요청 기록·대기열 복원은 P1-02와 별도 연결한다.

[실행 검증](validation/2026-11-22-project-storage.md).

## PR #18 후속: 실제 저장 화면과 비동기 운영 호출 (D-039)

위 문서는 저장 기반을 도입한 당시의 범위를 설명한다. 이번에는 **Electron mock 작업실**에 프로젝트 이름·저장·열기/이력 복구·새 입력·새 복사본/입력만 저장을 연결했다. 저장은 명시적이며 키 입력 자동 저장은 없다. 결과 SVG·예제 기록·대기열은 저장하지 않는다. 기존 V3 화면과 왕복해도 App의 프로젝트 바인딩/미저장 상태는 유지된다.

일반 save는 PNG 전체 검사 없이 manifest·리비전을 검사한다. 저장 성공 표시는 입력/씬에 대한 것이고 PNG 기록 개수는 파일 존재의 증명이 아니다. open/copy/recover는 전체 PNG 검사, addPNG는 새 PNG 구조/CRC 검사를 유지한다. 변경 없는 저장은 리비전/이력을 늘리지 않는다.

이력 한도·잔류 잠금은 **새 복사본으로 계속**할 수 있다. 이 copy는 현재 편집을 전달하되 기대 리비전과 원본 PNG를 검증해 새 UUID를 만든다. 잠금/이력은 지우지 않는다. PNG 손상/충돌로 복사도 안 되면 현재 편집을 “입력만 새로 저장”할 수 있으며, 원본의 분실 이미지를 복구했다고 주장하지 않는다. 열지 못한 손상 프로젝트에서 입력을 자동 추출하는 기능은 아니다. 이력 목록의 해시 ID는 시간순 표시가 아니다.

운영 앱의 프로젝트 IPC는 ProjectService → 고정 worker entry → 기존 ProjectStore를 호출한다. 디스크/해시 작업은 별도 Node worker에서 직렬 실행하고 메인 이벤트 루프를 점유하지 않는다. worker 큐는16건이며 오류/종료 후 자동 재전송하지 않는다. unit 도구/메인 전용 addPNG는 여전히 동기 코어를 직접 호출할 수 있다. 실제 생성 PNG 쓰기를 붙일 때도 worker 경계를 확장하고 검증해야 한다. 이 D-039 시점의 미연결 생성 I/O는 후속 D-041에서 worker addPNG로 연결했다.

공유 프로젝트 대화상자는 V3 화면에서도 표시된다. 다른 프로젝트로 전환할 때나 실제 창 닫기/연결 모드 재시작 전에는 미저장 입력의 저장·저장하지 않기·취소를 묻는다. 프로젝트 작업/예약·실행 중에는 전환하지 않는다. 저장 후 새 편집이 들어왔다면 계속 미저장이다. native close는 V3 saveAll까지 기다린 뒤 신뢰 프레임의 finish가 있어야 진행한다. 사용자 확인을 거친 재시작만 기존 networkMode.restarting 우회를 사용한다.

production은 dist/main/projectWorker.js, 개발 시작은 기존 TS hook의 별도 worker를 사용한다. 새 production 파일은 webpack 고지 inventory에 포함되지만 이번에는 패키지/ASAR 안에서 실행하지 않았다. 개발 TS worker는 Node 단위 검사로 확인했으며 전체 개발 서버의 실제 재시작은 이번에 실행하지 않았다. [검증·성능 측정·미실행 범위](validation/2026-11-22-project-controls.md).

## PR #19 후속: 중지된 저장 기능과 화면 중단 (D-040)

worker 생성/오류/종료는 일반 PROJECT_IO와 구분한 PROJECT_SERVICE_STOPPED다. 화면의 “저장 기능 다시 시작”은 앱 전체 재시작이 아니라 별도 저장 worker만 명시적으로 복구한다. 종료 확인창 안에서도 사용할 수 있다. 이전 worker 종료를 기다린 뒤 새 list로 준비를 확인하며 실패한 쓰기는 다시 보내지 않는다. 이전 저장이 완료됐을 가능성은 남으므로 목록/열기로 상태를 확인한다. 현재 입력·미저장 상태와 기존 파일/lock은 그대로다. core 작업7개 외에 trusted `restartStorage` 서비스 IPC가 하나 추가됐다.

renderer crash/unresponsive 상태에서는 프로젝트 dialog에 의존하지 않고 native close 때 메인 dialog로 취소/기다리기 또는 버리고 닫기를 고른다. 후자는 미저장 입력을 복구한다는 뜻이 아니다. 진행 중 저장은 다음 실행에서 확인하고 남은 부분 기록/lock을 자동 수리하지 않는다. 시간 초과로 닫기를 승인하지 않는다. 정상 화면으로 돌아오면 기존 미저장 확인/저장 경로를 다시 사용한다.

PR19 기준과 변경 후의 실제 Linux 패키지에서 ASAR 내부 worker가 정상 실행됨을 확인했다. unpack 설정은 바꾸지 않았다. 개발 TS worker는 hook과 tsconfig를 모듈 기준 절대 경로로 고정했다. [패키지/실패 주입 검증과 한계](validation/2026-11-22-project-resilience.md).

## 기본1장 결과와 manifest v2 (D-041)

실제 생성이 연결된 현재 범위/실패 복구는 [WORKSPACE_GENERATION.md](WORKSPACE_GENERATION.md)에 정리했다. 프로젝트를 읽거나 입력만 저장한다고 v1을 자동 승격하지 않는다. 생성 결과의 `binding={id, requestHash}`를 처음 명시적으로 추가할 때 v2로 쓰며 reader는 v1/v2를 함께 지원한다. 이전 v1-only reader는 v2에 PROJECT_VERSION을 반환한다. 직전 v1 스냅샷은 기존 불변 이력에 남고 새 복사본으로 복구할 수 있다. PNG/메타데이터·binding은 copy/recover에 함께 보존한다. 기존 물리 projects-v1 경로는 바꾸지 않는다.

ProjectService worker는 main-only generationSnapshot/addPNG/readPNG를 추가로 실행하며 D-042에서 readManifest/image를 확장했다. generationSnapshot은 manifest·리비전/잠금/이력·이미지/JSON 한도를 전송 전에 검사하고 실제 write 시에도 다시 검사한다. 기존 PNG 전체를 읽는 검사는 명시적 open/copy/recover에 유지한다. addPNG의 stable image UUID는 저장 응답이 유실/모호해도 동일 결과를 중복 추가하지 않기 위한 것이다. renderer projects IPC에 PNG 쓰기를 열지 않는다. generation image IPC는 manifest 참조 image UUID만 받아 읽고 PNG 바이트를 반환한다. 로컬 PNG 읽기는 오프라인에서도 가능하다.

새 결과의 draft는 논리 편집 초안이며 실제 픽셀 수의 유일한 근거가 아니다. 고정 binding.id와 body hash 및 전송 seed로512px 요청을 구분한다. PNG 안의 모델·seed 의미를 추출/검증하거나 서버가 요청을 어떻게 해석했는지 증명한 것은 아니다. 메모리 pending 결과는 프로세스 종료를 견디는 journal이 아니므로 저장-only 복구/명시적 새 프로젝트 저장으로 먼저 보관한다.


## 작업별 읽기 경계 (D-042)

| 동작 | manifest 검사 | 기존 PNG 본문 검사 |
| --- | --- | --- |
| 명시적 open/copy/recover | 전체 schema·버전·경로 | 모든 참조 파일의 해시·크기 |
| list/save/readManifest | 해당 manifest·필요한 리비전/잠금/한도 | 전체 재검사 없음 |
| generationSnapshot (prepare/run) | schema·리비전·잠금·이력/이미지/JSON 한도 | 0개 |
| image(UUID, UUID) | manifest 안의 실제 이미지 참조 | 선택 파일 1개 해시·기록 크기 |
| addPNG | 기대 리비전·잠금·한도 | 새 PNG 구조/CRC/한도, 같은 해시의 기존 파일이 있으면 동일성 검사 |
| retrySave의 이미 커밋된 결과 | 최신 manifest·결과 UUID/해시 대응 | 그 결과 파일 1개를 검사한 뒤에만 pending 해제 |

파일을 외부에서 바꿨는지 추적하는 전체 무결성 캐시는 도입하지 않았다. 열어 둔 프로젝트의 다른 PNG가 삭제되면 선택/준비는 계속할 수 있으나 해당 참조를 제거하거나 복구하지 않고, 다음 전체 open/copy/recover에서 오류가 난다. 선택한 파일의 오류는 계속 거부한다. renderer는 기존 스냅샷의 이미지 기록을 복사해 사용하고, 기록 표시 때문에 별도 open을 하지 않는다. [파일 읽기 횟수 검증](validation/2026-11-23-project-reads.md).


D-043의 실제 반복 큐는 같은 addPNG를 직렬로 호출한다. 유효한 응답은 먼저 메모리 pending에 두며, 큐 결과는 최신 manifest 리비전으로 결과만 append해 최신 입력을 보존한다. 그 읽기~쓰기 사이 충돌이면 RESULT_SAVE_FAILED로 중지해 명시적 저장-only 복구를 제공한다. 다음 요청 전 저장 입력 fingerprint가 달라지면 전송하지 않는다. v2 결과/원본 PNG·내용 해시 이력과 D-042 검사 범위는 유지하며, 큐 자체는 프로젝트 manifest에 저장하지 않는다.


## V5 설정과 manifest v3 (D-048)

현재 reader는 v1/v2/v3다. v3는 draft의 optional qualityTags/ucPreset(없을 때 요청에 추가 안 함) 또는 nai-v5-full-v1 binding을 보관한다. 새 입력은 기본 선택을 명시해 생성 전 입력 저장부터 v3다. 기존 v1/v2 입력은 자동 전환하지 않으며 새 선택을 명시적으로 저장할 때만 올린다. 저장된 프로젝트 버전은 일반 저장에서 내려가지 않는다. v3 필드를 v1/v2로 표기한 manifest는 거부해 구버전 reader가 해석하지 못하는 필드를 조용히 지우는 일을 막는다.

create/save/addPNG/copy/recover의 최소 필요 버전 계산을 공통화했고, 현재 씬에서 옵션을 지웠더라도 과거 결과 draft/binding이 필요하면 v3를 유지한다. 이전 v1/v2 reader는 v3를 PROJECT_VERSION으로 거부하고 원본은 보존한다. 변경 직전 manifest 이력은 그대로 남아 새 UUID로 복사 복구할 수 있다. 물리 projects-v1 경로·전체 열기/복사/복구 PNG 검사·단건 선택/생성 준비의 읽기 경계는 그대로다.

## D-054 — 캐릭터 결과의 manifest v4

reader는 v1~v4를 허용한다. `nai-v5-characters-auto-v1` binding 결과가 생기면 v4가 필요하며 이전 이미지/입력의 v1/v2/v3 구분은 유지한다. 기존 필드/미완성·비활성 캐릭터·cell을 바꾸거나 옛 PNG를 다시 쓰지 않는다. v4 복사·재열기와 직전 v3 이력의 새 UUID 복구를 지원한다. 이전 reader는 v4를 PROJECT_VERSION으로 거부한다. 입력만 저장한 프로젝트를 이유 없이 v4로 올리지 않는다. [검증](validation/2026-11-25-v5-characters.md).

## D-061 — 참조 자산과 version5

참조 필드를 저장한 프로젝트만version5로 구분한다. 원본과 전송 파생본은 `references/<sha256>.png`이며 결과 `images/`와 별도다. 기존v1~v4 읽기/이력 복구를 유지하고, 참조 원본/파생은 열기·복사·복구·해당 생성 전 검사한다. 선택적 `create(content, referenceSourceId)`는 현재 프로필의 UUID에서 참조 자산만 복사한다(이전 결과 PNG 제외). generation의 새 importReference는 경로 없이 한정된 PNG 바이트를 로컬 worker에서 준비하며 referenceImage는 manifest 씬 참조만 읽는다. 역할/파일·요청·총량 한도와 무참조/실계정 미확인 범위는 [V5_REFERENCE.md](V5_REFERENCE.md)를 따른다.
