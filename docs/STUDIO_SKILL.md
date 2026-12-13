# NAI Window Studio 스킬 설치

작업 폴더 한 곳에서만 사용한다면 [SKILL.md 한 파일](https://github.com/HyunnJg/NAI-Window-Studio/blob/main/skills/nai-window-studio/SKILL.md?raw=1)만 설치해도 됩니다. 플러그인을 쓰려면 아래 ZIP 방식만 사용하세요. 두 가지를 모두 설치하면 같은 스킬이 두 번 보일 수 있습니다.

## ZIP으로 설치

1. ZIP을 비어 있는 전용 폴더에 풉니다. `.agents`, `.claude-plugin`, `plugins`와 이 안내문이 함께 있어야 합니다. 등록 후에도 폴더를 유지하세요.
2. 해당 폴더에서 터미널을 열고 **사용할 도구의 명령만** 실행합니다. `.`과 `./`는 모두 압축을 푼 폴더입니다. Claude Code에서는 `./`의 슬래시까지 입력하세요.
3. 새 대화를 열고 `nai-window-studio` 스킬을 선택합니다. MCP를 연결하지 않아도 와일드카드 JSON 작성이나 게임 자산 ZIP의 누락 검사를 요청할 수 있습니다.

### [Codex CLI](https://developers.openai.com/plugins/build/plugins)

```sh
codex plugin marketplace add .
codex plugin add nai-window-studio@nai-studio-tools
```

### [Claude Code](https://code.claude.com/docs/en/plugins/create-marketplace)

```sh
claude plugin marketplace add ./
claude plugin install nai-window-studio@nai-studio-tools
```

설치된 스킬의 이름은 `nai-window-studio:nai-window-studio`입니다.

### [Antigravity CLI](https://antigravity.google/docs/build-plugins/)

```sh
agy plugin install ./plugins/nai-window-studio
```

### 플러그인 명령이 없는 버전

ZIP의 `plugins/nai-window-studio/skills/nai-window-studio` 폴더를 통째로 복사하거나, 아래 위치에 단일 파일을 넣으세요. 경로는 AI 도구에서 열 작업 폴더 기준입니다. 기존 사용자 설정 폴더는 그대로 두세요.

| 도구 | 파일 위치 |
| --- | --- |
| [Codex](https://developers.openai.com/codex/skills) · [Antigravity](https://antigravity.google/docs/skills) | `.agents/skills/nai-window-studio/SKILL.md` |
| [Claude Code](https://code.claude.com/docs/en/skills) | `.claude/skills/nai-window-studio/SKILL.md` |

## 열린 작업실로 첫 예약 검토

작업실에 기쁨·슬픔·당황 씬을 각각 저장합니다. **설정 → API 관리 → AI 도구 연결(MCP)**을 켜고 **설정 복사**를 누르세요. [연결 안내](https://github.com/HyunnJg/NAI-Window-Studio/blob/main/docs/STUDIO_MCP.md)에 따라 해당 PC의 명령·인수·환경변수를 로컬 클라이언트에 등록합니다. 설치 경로와 프로필은 사용자마다 달라 ZIP에는 MCP 설정이 없습니다.

> 기쁨·슬픔·당황 씬을 두 장씩 예약 검토만 해 줘. 생성은 시작하지 마.

작업실에서 세 씬이 한 번씩 나온 뒤 같은 순서로 한 바퀴 더 표시되는지 확인하세요. 예약 검토에서는 총 6장과 요청 간격을 볼 수 있습니다. 실제 촬영은 Anlas가 들 수 있습니다.

한국어·English・日本語 예시는 ZIP 안의 `plugins/nai-window-studio/skills/nai-window-studio/references/examples.md`에서 볼 수 있습니다.

## 확인 범위

Windows에서 Codex CLI 0.177.1, Claude Code 2.1.346, Antigravity CLI 1.5.30을 각각 빈 프로필로 열어 로컬 등록과 스킬 파일 설치를 확인했습니다. Antigravity에서 기본 아이콘이 보일 수 있습니다. 설치본 검사는 동봉된 MCP 도구를 사용해 한국어·영어·일본어별로 6장 예약 검토 화면까지 확인하며 촬영은 시작하지 않습니다. 각 클라이언트의 실제 모델이 자연어 요청을 해석하는 과정이나 유료 촬영은 검사하지 않았습니다.
