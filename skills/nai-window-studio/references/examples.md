# 예약 검토 · Queue review · 予約の確認

## 한국어

**설정 → API 관리 → AI 도구 연결(MCP)**에서 **AI 연결 켜기 → 설정 복사**를 누르고 설정을 로컬 클라이언트에 등록한다. 각 언어의 예시는 같은 프로젝트를 사용한다.

> 현재 프로젝트에서 기쁨·슬픔·당황을 두 장씩 예약 검토해 줘. 시작하지 마.

씬이 이 순서로 있고 간격이 20초라면 “기쁨 → 슬픔 → 당황 순서로 두 바퀴, 총 6장입니다. 간격은 20초입니다. 검토 화면을 열었고 촬영은 시작하지 않았습니다.”

- 기쁨이 두 개라면 “기쁨 씬이 두 개입니다. `joy-1`과 `joy-2` 중 어느 쪽인가요?”
- 당황이 없다면 “당황 씬을 찾지 못해 예약을 만들지 않았습니다. 사용할 씬 이름이나 ID를 알려 주세요.”
- 실행 요청에 2장만 남았다면 “6장 중 4장이 부족합니다. 시작하지 않았습니다.”
- “이번 예약에서 내가 고르지 않은 컷만 알려 줘.” → 완료된 컷의 ID에서 선별한 ID를 빼고, 대기·실패 컷은 제외한다.

## English

In **Settings → API → AI tools (MCP)**, choose **Connect AI** and **Copy settings**. Register the copied settings locally in your client. Keep the original scene names even when the interface is in English.

> Review two shots each for the existing scenes 기쁨, 슬픔 and 당황 in the open project. Do not start generation.

For that project order and a 20-second interval, reply “Six shots are ready for review. The queue runs through 기쁨 → 슬픔 → 당황 twice, with 20 seconds between requests. Generation has not started.”

- Duplicate name — “Two scenes are named 기쁨. Which ID should I use, `joy-1` or `joy-2`?”
- Missing scene — “I couldn't find 당황, so I haven't prepared a queue. Which scene name or ID should I use?”
- Asked to start with two shots left — “This queue needs six shots and only two remain. We're four short. I haven't started it.”
- “Which shots from this queue did I leave unpicked?” → List completed image IDs absent from the picks. Exclude pending and failed shots.

## 日本語

**設定 → API管理 → AIツール接続（MCP）** で **AI接続オン** を選び、**設定をコピー** で取得した内容をクライアントに登録します。表示言語を変えてもシーン名は翻訳せずに使います。

> 開いているプロジェクトの「기쁨」「슬픔」「당황」を各2枚ずつ予約して、確認画面まで進めてください。生成は開始しないでください。

シーンがこの順で、間隔が20秒の場合は「기쁨 → 슬픔 → 당황 の順に2周、合計6枚です。リクエストの間隔は20秒です。確認画面を開きました。生成は開始していません。」

- 同名のシーンがある場合は「기쁨 が2つあります。`joy-1` と `joy-2` のどちらを使いますか？」
- シーンが足りない場合は「당황 が見つからないため、予約していません。使うシーン名かIDを教えてください。」
- 残り2枚で開始を頼まれた場合は「6枚必要ですが、残りは2枚で4枚足りません。生成は開始していません。」
- 「今回の予約で選んでいない画像だけ教えてください」→ 保存済みの画像IDから選別済みのIDを除く。待機中や失敗したものは含めない。

## MCP

1. `workspace_status` → `projectId`, `revision`, `scenes`, `remainingShots`
2. `prepare_shots` → `items`, `total`, `intervalSeconds`, `queueId`

| 요청 / Request / 依頼 | 호출 / Calls / 呼び出し |
| --- | --- |
| 예약 검토 / Review / 予約の確認 | `workspace_status` → `prepare_shots` × 1 · `start_shots` × 0 |
| 동명·누락 / Ambiguous or missing / 同名・不足 | `workspace_status` × 1 |
| 선별 확인 / Check picks / 選別の確認 | `workspace_status` × 1 |

예시 ID와 간격은 실제 응답에서 읽은 값으로 바꾼다. Use the IDs and interval in the actual responses. IDと間隔は実際の応答に従う。
