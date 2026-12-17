# #271 태그 자동완성 교체 비교

2026-12-17 Codex가 기준 main `b3168e6`과 같은 앱 코드인 [#274](https://github.com/HyunnJg/NAI-Window-Studio/pull/274)의 `91e7198` Windows x64 패키지를 사용했다. 태그 자료는 `release/app/data/db.csv` 122,870행이며 SHA-256은 `0694958fe1d9383c8a5f7ce34a731ff2e66271aaf68b1c06610176cf1fd71c7c`이다. 프로젝트, 계정, 원격 API를 사용하지 않았다.

## 같은 입력을 넣었을 때

- 실제 DB 질의 146개에서 반환 수가 모두 같았다. 기존 화면 규칙으로 별칭을 합친 상위 8개는 145개 질의에서 순서까지 일치했다. `signed`의 4·5위는 빈도 90, 약어 불일치, 본문 일치 세 덩어리로 동점이었다. 두 후보의 순서만 바뀌었다.
- 총 10,852개 순위 중 670개 위치가 달랐다. 별도로 일치 덩어리 수를 계산하여 비교하니 모두 동점이었다. 43개 질의에서 하위 순위를 포함한 순서가 달랐고 그중 2개에서는 256번째 경계에서 동점 후보의 포함 여부가 달라졌다. 새 엔진은 같은 점수에서 CSV 순서를 유지한다.
- 합성 18개 사례는 반환 수, 상위 목록, 전체 순위별 이름·별칭·분류·빈도·정규화·단축 문자열이 모두 일치했다. 영문 대소문자, 단어 첫 글자, 한글 음절·초성·겹자모, 빈 검색, 이름과 별칭의 UTF-8 64바이트 경계, 1,600개 선취 후 256개 반환을 확인했다. 실제 입력창은 기존처럼 영문이 든 두 글자 이상에서만 추천한다. 한글 태그 자료는 추가하지 않았다.
- `short hair`를 추천하고 `short_hair`는 검색하지 않는 기존 동작을 유지했다. 작업실에 넣는 값은 `sole female` → `1girl`처럼 별칭이 가리키는 태그다.

## 시간 측정

Electron 45.4.1의 Node 모드에서 같은 CSV 문자열로 엔진을 초기화했다. 24개 질의를 한 바퀴 예열하고 같은 순서로 12회, 288번 동기 조회한 한 번의 로컬 측정이다. 초기화에서는 파일 읽기와 모듈 로드를 제외했다. 화면 입력 지연, 워커 기동과 메시지 왕복, 추천 표시 시간은 포함하지 않는다.

| 측정 | C++ | TypeScript |
| --- | ---: | ---: |
| CSV 초기화 | 175.06 ms | 92.97 ms |
| 검색 중앙값 | 5.41 ms | 3.62 ms |
| 검색 95백분위 | 7.43 ms | 5.19 ms |
| 최댓값 | 10.18 ms | 7.71 ms |

측정에 사용한 순서는 다음과 같다.

```json
["sm","smile","short hair","short_hair","long hair","hair","school uniform","school_uniform","sole female","1girls","solo female","1girl","blue eyes","hands","monochrome","open mouth","face","white shirt","window","hair ornament","light smile","full body","upper body","absenttagxyzzz"]
```

146개 질의에는 위 목록과 함께 처음 450행에서 0번부터 4행 간격으로 추린 영문·숫자 태그, 빈 입력, 약어와 경계 입력을 중복 없이 포함했다. `node --test -r ts-node/register/transpile-only src/__tests__/tagSearch.test.cjs`로 대표 사례와 워커 시작·종료·자료 누락을 다시 확인한다. 이전 패키지의 C++ 모듈은 개발·배포 의존성에서 제외했다.
