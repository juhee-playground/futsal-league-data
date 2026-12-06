# ERD 설계 결정 및 미확정 사항 (Phase 1)

> 기준: Audit 보고서 + [erd-design.md](./erd-design.md)  
> **A절(ID·URL·레거시)은 사용자 최종 결정으로 확정.**

---

## A. ID 체계 — ✅ 최종 확정

### A1. PK 통일

| | |
|--|--|
| **확정** | **모든 CURRENT 테이블 PK = BIGINT 자동 증가** |
| **예외 없음** | season / division 포함 — BIGINT PK + `code` UNIQUE |
| **대안 (기각)** | Season/Division TEXT 자연키 PK |

| 테이블 | PK | 추가 식별 |
|--------|-----|-----------|
| season | BIGINT | `code` UNIQUE |
| division | BIGINT | `code` UNIQUE |
| team / player / team_season / player_registration / season_division / goal | BIGINT | 없음 |
| match | BIGINT | `game_number` (연맹 번호, **PK 아님**) |

### A2. Team / Player / Match / Goal ID 변환 — ✅ 확정

| 엔티티 | 변환 | PK 유지 방식 | 영구 legacy 컬럼 |
|--------|------|--------------|------------------|
| Match | `m_122` → **`122`** | 기존 **숫자 부분 = 신규 PK** | 없음 |
| Player | `pl_0086` → **`86`** | 기존 **숫자 부분 = 신규 PK** (pad 제거) | 없음 |
| Team | `t_goyang` → 신규 숫자 | 마이그레이션 시 **신규 발급** | 없음 (임시 매핑만) |
| Goal | UUID → 신규 숫자 | 마이그레이션 시 **신규 발급** | 없음 |

접두사 `m_` / `pl_` / `t_`는 제거한다. 내부 식별·URL 모두 숫자만 사용.

### A3. Goal 독립 PK

| | |
|--|--|
| **확정** | `goal` 테이블 + BIGINT PK (UUID 폐기, 신규 숫자) |
| **앱 URL** | goal.id 딥링크 불필요 |

### A4. URL 정책 — ✅ 확정

| | |
|--|--|
| **확정** | 신규 서비스는 **숫자 ID만** |
| 예 | `/matches/122`, `/players/86`, `/teams/{n}` |
| **레거시 URL** | 영구 이중 키 유지 안 함. 필요 시 **전환기 리다이렉트만** (별도 정책) |

### A5. 레거시 데이터 / 임시 매핑 — ✅ 확정

| | |
|--|--|
| **확정** | DB에 `legacy_id` / `legacy_code` **영구 컬럼 두지 않음** |
| **이관 중** | 기존 ID ↔ 신규 BIGINT **임시 매핑** 생성 |
| **제거 시점** | 데이터 이전 + FK 검증 + 앱 숫자 ID 전환 + (선택) URL 호환 처리 **완료 후** 매핑 폐기 |

절차:

1. 기존 ID ↔ 신규 숫자 ID 매핑 생성  
2. 데이터 이전 및 모든 FK 연결  
3. 건수·관계 검증  
4. 앱을 숫자 ID 기반으로 전환  
5. 기존 URL 호환성 처리 여부 확인  
6. 검증 완료 후 **임시 매핑 제거** ← 레거시 ID가 더 이상 필요 없는 시점

상세: [erd-migration-map.md](./erd-migration-map.md) §임시 매핑 수명주기.

### A6. JSON 통합 카운터 · DB IDENTITY — ✅ 확정

| | |
|--|--|
| **통합 카운터** | `masters/id-sequences.json`에서 `team` / `player` / `match` / `goal`의 `lastIssued`를 **한곳에서 관리** |
| **발급 규칙** | `lastIssued + 1`. **삭제 후 재사용 금지** |
| **기존 카운터** | `masters/match-id-seq.json` + `scripts/lib/issue-match-id.mjs` 패턴을 **재사용·확장** 가능. 통합 이전 완료 후 `match-id-seq.json` **제거** |
| **JSON→PG** | JSON에 발급된 숫자 ID를 DB로 옮길 때 **가능한 한 동일 ID 유지** (Match/Player 숫자 부분, Team/Goal 신규 발급분 포함) |
| **PG 이후** | 신규 ID는 테이블 **IDENTITY**가 발급. 시퀀스는 이관 후 `MAX(id)` 이상으로 설정 |

예시 `id-sequences.json` 형태 (설계안, 파일 미생성):

```json
{
  "team": { "lastIssued": 0 },
  "player": { "lastIssued": 0 },
  "match": { "lastIssued": 208 },
  "goal": { "lastIssued": 0 }
}
```

`match.lastIssued` 초기값은 현 `match-id-seq.json`의 `208`을 이전한다.  
player는 기존 `pl_*` 숫자 max, team/goal은 일괄 발급 후 max로 맞춘다.

---

## B. 팀과 대회

### B1. 필드 분리 (혼합 금지)

| 개념 | 위치 | 값 예 |
|------|------|--------|
| 팀 성격 | `team.team_type` | professional / amateur |
| 대회 형식 | `competition.competition_type` | league / cup / tournament |
| 대회 수준 | `competition.level` | professional / amateur |
| 참가 카테고리 | `competition.category` | adult_men / adult_women / youth |

한 컬럼에 “아마추어컵”처럼 뭉치지 않음.

### B2. Season vs Competition

| | |
|--|--|
| **추천안** | **분리**. Season = 시즌 기간. Competition = 그 안(또는 독립)의 대회 |
| **추천 이유** | “2026-27 시즌에 FK1 리그 + FK CUP” 동시 존재 요구와 일치 |
| **CURRENT** | Competition 테이블 **미도입**. Match는 `season_id + division_id` |
| **FUTURE** | Competition 추가 후 Match에 nullable `competition_id` |

### B3. TeamSeason vs CompetitionTeam

| | TeamSeason | CompetitionTeam |
|--|------------|-----------------|
| 의미 | 정규리그 시즌 소속·디비전·시즌 구단명 | 특정 대회 참가(신청/승인/결제) |
| 중복? | **역할 다름** — 통합하지 않음 | |
| CURRENT | 필수 | 없음 |
| FUTURE | 유지 | 컵/아마추어 때 추가 |

프로팀이 컵에 나가도: `team_season`(리그) + `competition_team`(컵) **둘 다** 가능.

---

## C. 선수 소속

### C1. PlayerRegistration으로 충분한가?

| | |
|--|--|
| **추천안** | **충분 (CURRENT)**. end_date + 새 row = 이적. `team_player` 불필요 |
| **추천 이유** | 현 JSON과 동일 모델. Audit·운영 방식과 연속 |
| **대안** | 별도 `transfer` 이벤트 테이블 (감사 로그용 OPTIONAL) |
| **결정 필요** | 시즌 종료 시 end_date 일괄 마감 정책 |

### C2. TeamSeason 관계

- Registration은 **클럽 소속** (team_id + 기간).
- TeamSeason은 **그 시즌 리그 참가**.
- 선수가 리그 경기에 나오려면: 해당 시점에 registration.team이 team_season.team과 맞는지 앱/검증에서 확인 (DB CHECK로 강제하지 않아도 됨 — 제안).

### C3. 대회별 명단

| | |
|--|--|
| **추천안** | FUTURE `competition_player` (또는 registration 재사용 + 대회 엔트리 플래그) |
| **CURRENT** | 불필요 |

---

## D. 경기와 득점

### D1. Goal 테이블 분리

| | |
|--|--|
| **추천안** | **분리 (CURRENT)** |
| **JSON 대비** | 파일에서는 임베드, DB에서는 1:N 테이블 |

### D2. 홈/원정

`match.home_team_id` / `away_team_id` 유지.  
스코어는 `score_home` / `score_away` (JSON `score` 객체 정규화).

### D2b. result_type — ✅ 확정 (2026-11-29)

| | |
|--|--|
| **확정** | **`regular` \| `forfeit` only** |
| **제외** | 승부차기·연장 등을 `result_type`에 넣지 않음 |
| **몰수** | `forfeit` + 공식 점수 + `forfeit_reason` (선택) + Goal 없음 |
| **승부차기** | `went_to_penalties` / `penalty_*` 필드 분리 |

### D3. 자책골

현행 유지: `is_own_goal=true`, `team_id` = **득점 인정 팀**, `player_id` = 기록상 선수.

### D4. 조별·토너먼트

| | |
|--|--|
| **추천안** | FUTURE: `stage` / `group` + match.stage_id |
| **CURRENT** | round 정수만 |

---

## E. 통계

| | |
|--|--|
| **확정 방향** | **집계 테이블 없음 (CURRENT)** |
| **추천 이유** | 데이터 규모(경기 수백)에서 원본 계산으로 대시보드·순위·득점왕 충분 |
| **OPTIONAL** | 트래픽·리포트 고정 시 materialized view |

---

## 설계상 동의하는 점 (작성자 의견)

1. **Phase를 나눈 것** — Audit → ERD → 이관. 지금 방식이 맞음.  
2. **Season ≠ Competition** — 컵 확장의 핵심. CURRENT에 Competition을 억지로 넣지 않은 것도 맞음.  
3. **집계 테이블 보류** — 대시보드 초안이 이미 원본 조회로 잘 나옴.  
4. **TeamSeason / CompetitionTeam 분리** — 참가 신청·결제까지 가면 반드시 갈라야 함.  
5. **레거시 ID 영구 보관 안 함** — 스키마가 깨끗해짐. 대신 컷오버 전 매핑·리다이렉트 계획이 필수.

## 주의하면 좋은 점

1. FUTURE 테이블을 ERD에만 스케치하고, CURRENT DDL에 넣지 말 것.  
2. `team_type`을 넣더라도 지금은 전원 professional로 채워도 됨 (스키마만 준비).  
3. Goal을 DB에서 분리해도, JSON 병행 기간에는 임베드↔테이블 변환 레이어가 필요.  
4. URL 숫자 전환은 public/admin과 data 이관이 **같은 릴리즈 트레인**이어야 함.  
5. Team은 숫자 의미가 없어 북마크·외부 링크 깨짐 위험이 Match/Player보다 큼 → 리다이렉트 정책이 중요.

---

## 미확정 체크리스트 (사용자 결정)

### 확정됨 ✅

- [x] Season/Division PK: BIGINT + `code` UNIQUE  
- [x] Match/Player/Team URL → 숫자만 (신규 서비스)  
- [x] Team slug 등 **영구** `legacy_code` 컬럼 **두지 않음**  
- [x] 임시 매핑 → 검증 후 제거  
- [x] Match/Player: 기존 **숫자 부분 = PK** (`m_122`→`122`, `pl_0086`→`86`)  
- [x] Team/Goal: 마이그레이션 시 **신규 숫자 발급**  
- [x] JSON→PG: 발급된 숫자 ID **동일 유지**  
- [x] `id-sequences.json`으로 team/player/match/goal `lastIssued` 통합  
- [x] `match-id-seq.json` → 통합 카운터 이전 후 제거  
- [x] 삭제 ID 재사용 금지 · PG 이후 IDENTITY  

### 아직 열림

- [ ] 기존 URL 호환: 리다이렉트 기간·301 여부·구현 위치 (앱 vs CDN)  
- [ ] 시즌 종료 시 registration `end_date` 정책  
- [ ] CURRENT에 `competition`을 “리그도 competition row”로 선도입할지 (비추천)  
- [ ] Admin CRUD 범위에 goal 단건 편집을 넣을지  
