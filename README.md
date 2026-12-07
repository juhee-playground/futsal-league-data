# Futsal League Data

FK1 / FK2 / WK 리그 경기·선수·팀 JSON 데이터입니다.

순위표와 득점 순위는 `matches.json`의 `goals`를 기준으로 계산합니다.  
자책골은 `isOwnGoal`만 표시하고, `teamId`는 **득점 인정 팀**입니다.

## 구조

```
data/
  masters/
    divisions.json
    teams.json
    players.json
    match-id-seq.json      # 전역 경기 ID 발급 카운터
    matches-index.json     # m_N → seasonId + divisionId
  migrations/
    match-id-map.json      # 구 ID → 신 ID (참고용)
  seasons/{seasonId}/
    season.json
    team_seasons.json
    player_registrations.json
    division/{fk1|fk2|wk}/matches.json

scripts/
  lib/                     # match id / index 유틸
  sync-matches/            # 기록지 크롤
  validation/              # 데이터 검증
  build-matches-index.ts
```

### ID

| 대상 | 형식 | 비고 |
|------|------|------|
| 선수 | `pl_*` | goals.`playerId`도 동일 |
| 경기 | `m_1`, `m_2`, … | 시즌·디비전 전역 고유. 제로 패딩 없음 |
| 연맹 경기번호 | `gameNumber` | `id`와 분리. futsal.or.kr 조회용 |

## 스크립트

TypeScript (`tsx`). 루트에서:

```bash
pnpm install
pnpm validate
pnpm build-index
pnpm test:parser

# 경기 기록 크롤
pnpm sync -- fk1 --write
pnpm sync -- fk2 --write
```

주간 자동 동기화: GitHub Actions `Sync Match Records` (매주 월요일 18:00 KST → `develop` 후 `main`에도 반영)

## 문서

| 문서 | 용도 |
|------|------|
| [docs/DATA_STRUCTURE.md](./docs/DATA_STRUCTURE.md) | 현재 구조·이적/승강 |
| [docs/ADMIN_DATA_FORMAT.md](./docs/ADMIN_DATA_FORMAT.md) | 필드 스키마 |
| [docs/database/](./docs/database/) | RDB ERD·스키마 (설계) |
| [docs/policy/database-policy.md](./docs/policy/database-policy.md) | DB 정책 |
| [docs/RELEASE_NOTES_2026-12-06.md](./docs/RELEASE_NOTES_2026-12-06.md) | 최근 릴리즈 (match ID·Goal 보정) |
| [docs/TODO.md](./docs/TODO.md) | 남은 작업 |

## 승격·강등 / 이적

| 이벤트 | 처리 |
|--------|------|
| 승격·강등 | 다음 시즌 `team_seasons`에 다른 `divisionId` |
| 구단명 변경 | `teamId` 유지, `team_seasons.name`에 시즌명 |
| 이적 | `player_registrations` endDate 종료 후 새 row |
