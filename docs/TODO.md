# TODO

> 기준: masters / seasons (`pl_*`, `season.json`, `league.json` 없음)

## Done

- [x] 선수 `id: pl_*` + 골 `playerId: pl_*` + 골 고유 `id`
- [x] registrations에서 `divisionId` / `legacyPlayerId` 제거
- [x] `league.json` 제거 (`season.json` 원본)
- [x] public 프런트 스키마 대응 (`feature/#1`)
- [x] 2026-2027 FK1/FK2 전체 일정 (fk1 45 / fk2 42)
- [x] 2026-2027 1R 기록지 기반 등록·골·이적 초안
- [x] 2026-2027 2R 경기 기록 반영 (FK1/FK2, 전주→군산 이적 ID 병합)
- [x] 인천 `t_incheon` / `t_incheon_zd` 신규 클럽 + logo/shortName
- [x] 월요일 자동 크롤 GitHub Action (`Sync Match Records`)
- [x] data `main` 머지 (PR #2, #3)
- [x] 문서 동기화 · `docs/` 폴더 정리

## Remaining

### 데이터

- [ ] `matches.json`에 `lineups` 추가 (`pl_*`)
- [ ] score vs goals 불일치 (2025-2026 기존 크롤) 원본 확인 후 보정
- [ ] 2026-2027 3R 이후 기록지 보강 (미출전 팀 로스터 포함)
- [ ] 인천 클럽 `address` 등 프로필 잔여 필드 보강
- [ ] `masters/players` `position` 미기입 보완
- [ ] 시즌 종료 시 `endDate` 닫기 정책 확정·적용
- [ ] 동명이인/이적 후보 수동 확정 (예: 안성혁 노원↔은평)

### 앱

- [ ] Admin(`futsal-league-admin`) `playerUuid` → `playerId` 후속 대응
- [ ] (선택) public 기본 시즌을 `2026-2027`로
- [ ] public `main` 머지·배포 (data 반영 후)
