# 마이그레이션 결과

## 1) 스키마 마이그레이션 (2025-2026 기준)

| 항목 | 결과 |
|------|------|
| players `uuid` → `id` | 401 → 이후 신규 포함 (현재 masters 기준) |
| registrations 필드 정리 | 2025-2026: 401 |
| goals `playerId` → `pl_*` | 731 (당시) |
| goals `id` 추가 | 누락분 생성 |
| `league.json` 삭제 | fk1/fk2/wk 3개 |
| validation errors | 0 |

## 2) 2026-2027

| 항목 | 결과 |
|------|------|
| FK1 matches | 45 (1~2R FINISHED) |
| FK2 matches | 42 (1~2R FINISHED) |
| player_registrations | 1~2R 출전 기반 (미출전 팀 로스터 미완) |
| 이적 추적 | 25-26 vs 26-27 `teamId` 비교 + 전주→군산 등 |
| 동명이인 | 신규 `pl_*` 분리 (김재훈·김성빈·안성혁 후보 등) |
| 인천 신규 클럽 | `t_incheon`, `t_incheon_zd` (logo/shortName 반영, address 공란) |

## 3) 자동화

- `scripts/sync-matches/` — futsal.or.kr 기록지 크롤 (`pl_*` 매핑)
- GitHub Actions `Sync Match Records` — 매주 월요일 18:00 KST → `develop`
- 빈 기록(0-0·골 없음)은 skip 후 다음 주 재시도

## 4) 경고 (수정하지 않음)

- 2025-2026 score vs goals 불일치 FINISHED 경기 (기존 크롤) — 리포트만
- 상세는 로컬 `reports/validation-*.json` (gitignore)

## 5) 레거시 맵

- `reports/legacy-player-id-map.json` — `p_*` → `pl_*` (gitignore)

## 6) 프런트 (`futsal-league-public`)

- `season.json` + `divisions.json`로 리그 메타 조립
- 선수/골 조인 키: `pl_*`
- 팀 표시명: `team_seasons.name` 우선
- 시즌 목록에 `2026-2027` (fk1/fk2) 추가 (기본 시즌은 아직 2025-2026)

## 7) 배포

- data `main` 머지 완료 (PR #2, #3)
- **이후** public 배포. 순서가 바뀌면 구 public이 `league.json` / `uuid`를 찾다 실패한다.
