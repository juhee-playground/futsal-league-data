# Release Notes — 2026-12-06

**대상:** `futsal-league-data`  
**범위:** 전역 match ID + 승인된 Goal/OG/몰수패 보정 + RDB 설계 문서  
**연동:** `futsal-league-public` — **match `id` 형식 변경** 대응 필요  
**RDB 적재 / 컷오버:** 이번 배포에 **포함하지 않음**

---

## Highlights

1. **경기 ID 전역 순차화** — `m_fk2_*` / `m_w_*` 폐기 → `m_N` + `gameNumber` 분리
2. **2025-2026 Goal 데이터 보정** — 기록지 재파싱·OG·몰수패·운영자 확인분 반영
3. **크롤 파서 개선** — `og(N)` / 비고 득점 파싱
4. **RDB 설계 문서** — ERD·스키마·정책 초안 추가 (적재는 미실시)

---

## Breaking Changes

| 이전 | 이후 |
|------|------|
| FK2 `m_fk2_*`, WK `m_w_*`, 시즌별 중복 가능 ID | 전 시즌·디비전 고유 `m_1` … `m_N` (제로 패딩 없음) |
| ID에 연맹 경기번호 혼재 | `id` = 내부 PK, `gameNumber` = 외부(futsal.or.kr) 번호 |
| (없음) | `masters/match-id-seq.json`, `masters/matches-index.json` |
| (없음) | `data/migrations/match-id-map.json` (구 ID → 신 ID) |

public/admin이 `m_fk2_*` / `m_w_*` 또는 ID에서 번호를 파싱하면 깨집니다.  
**`matches-index` 또는 `seasonId`+`divisionId`로 위치를 찾고, 연맹 번호는 `gameNumber`를 쓰세요.**

---

## Data corrections (2025-2026)

승인분만 `data/`에 반영. 변경 기록:  
`backups/json-data-correction-20261129-000907/reports/DATA_CORRECTION_CHANGELOG.md` (로컬 백업, git 미포함)

| 구분 | 경기 | 처리 |
|------|------|------|
| Goal 재파싱 (기존 0골) | m_54~m_69, m_71~m_77 등 | 반영 |
| OG 파싱 보정 | m_34, m_35, m_40, m_95 | 반영 |
| 몰수패 | m_28 | `resultType=forfeit`, goals 없음 |
| 신규 선수 | m_71 정민우 `pl_0449` | 마스터 + 등록 + OG 연결 (자동동기화와 ID 충돌로 `pl_0446` 아님) |
| 운영자 확인 | m_51, m_94, m_104 | 반영 |
| **미확정 유지** | **m_48, m_81, m_103** | 팀별 credit ≠ 공식 점수 (±1). 손대지 않음 |

**자책골 규칙:** `goal.teamId` = 득점 인정 팀. `isOwnGoal`은 메타데이터만. 뒤집지 않음.

---

## Added

### 문서

- `docs/database/` — ERD, json-schema, database-spec, migration-map
- `docs/policy/database-policy.md`
- `docs/RDB_JSON_MODEL_AUDIT.md`

### Match ID 인프라

- `data/masters/match-id-seq.json` — 발급 카운터
- `data/masters/matches-index.json` — `id` → season/division
- `data/migrations/match-id-map.json` — 구 ID 매핑
- `scripts/lib/match-id.mjs`, `issue-match-id.mjs`, `matches-index.mjs`
- `scripts/migration/migrate-match-ids.mjs`
- `scripts/build-matches-index.mjs`

### 크롤·검증

- `scripts/sync-matches/record-parser.js` — OG·비고 파싱
- `recrawl-mismatch-31.mjs`, `apply-recrawl-fixes.mjs`, 파서 테스트
- `scripts/validation/validate-all.mjs` — ID·인덱스·점수/Goal 정합 강화

### (임시) RDB 스테이징

- `migration/stage-masters/` — JSON→RDB 형태 변환 산출물 + `run_full_migration.py`
- **배포 후 정리 대상.** 서비스 런타임에 필요 없음. RDB 컷오버 전까지 보관용.

---

## Entity counts (보정 후)

| Entity | Before | After |
|--------|-------:|------:|
| Player | 445 | 449 |
| Match | 208 | 208 |
| Goal | 805 | 982 |
| PlayerRegistration | 571 | 572 |

---

## Known Issues / Not done

- [ ] **m_48 / m_81 / m_103** score vs team credit 불일치 (미확정)
- [ ] RDB 적재·컷오버
- [ ] `migration/stage-masters/` 배포 후 정리 (gitignore 또는 삭제)
- [ ] 일회성 재크롤 스크립트 정리 여부
- [ ] `lineups` 미포함
- [ ] public 기본 시즌 `2026-2027` 전환 (별도)

---

## Upgrade checklist

1. [ ] data `develop` → `main` 머지·배포
2. [ ] public: match `id` / `gameNumber` / index 조회 대응 후 배포
3. [ ] `node scripts/validation/validate-all.mjs` errors 0 (미확정 3경기는 warning 허용)
4. [ ] (배포 후) `migration/stage-masters` 산출물·일회성 스크립트 정리
5. [ ] (이후) 미확정 3경기 기록지/영상 확인 후 보정
6. [ ] (이후) RDB 적재는 별도 릴리즈
