# 경기 기록 동기화

futsal.or.kr 기록지를 읽어 `matches.json` 스코어·골을 반영합니다.
골 `playerId`는 `pl_*`로 매핑하고, 없는 선수는 masters/registrations에 추가합니다.

## 로컬

```bash
cd scripts/sync-matches
pnpm install

node sync-matches.js fk1                    # 날짜 지났는데 SCHEDULED만
node sync-matches.js fk2 --date 2026-11-21
node sync-matches.js fk1 --date 2026-11-21,2026-11-22 --write
node sync-matches.js fk2 --ids "[m_167]" --write

# (og) 파싱 단위 테스트
node test-own-goal-parse.mjs

# 기존 불일치 31경기 재크롤 비교 (data/ 미수정, 리포트만)
node recrawl-mismatch-31.mjs
```

파싱 핵심: `record-parser.js`
- 득점 셀 `12(og` / `12(og)` → `isOwnGoal: true`
- 비고 행(`비고`) 원문 추출

재크롤 리포트: `migration/stage-masters/reports/recrawl-mismatch-31/`

설정: `sync-matches-config.js` (`SEASON_ID`, `league_seq`, `TEAM_CLUB_IDS`)

### ID / gameNumber 계약

- `--ids`에는 **전역 경기 ID** (`m_N`)를 넣는다. 예: `m_167`
- 외부 API `game_number`는 `matches.json`의 `gameNumber` 필드를 사용한다
- 동기화는 기존 경기 `id`를 유지한 채 score/goals/status만 갱신한다
- 신규 경기 ID 발급은 동기화와 분리한다 (`scripts/lib/issue-match-id.mjs`)

## CI

`.github/workflows/sync-matches.yml` — **매주 월요일 18:00 KST** 자동 실행  
(기록지 업로드가 늦으면 빈 기록은 skip하고 다음 주에 다시 시도)
