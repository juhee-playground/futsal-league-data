# Inside Futsal — ERD 설계 초안 (Phase 1)

> 기준 문서  
> - [database-policy.md](../policy/database-policy.md)  
> - [database-spec.md](./database-spec.md)  
> - [erd-decisions.md](./erd-decisions.md)  
> - [erd-migration-map.md](./erd-migration-map.md)  
>
> 범위: **설계만**. DB 생성 / SQL / JSON·앱 코드 변경 없음.  
> Phase 1 CURRENT 설계 결정은 **§8**에 정리.

---

## 0. 설계 한 줄

**Season ≠ Competition.**  
프로 정규리그는 `Season + Division + TeamSeason + Match + Goal`로 동작한다.  
FK CUP·아마추어는 `Competition` 축을 **옆에 붙이는** 확장으로 둔다.  
순위·통계는 **집계 테이블 없이** `match` + `goal` 원본으로 계산한다.

---

## 1. 기능 → 테이블 도출

| 기능 영역 (spec) | 우선순위 | CURRENT 테이블 | FUTURE / OPTIONAL |
|------------------|----------|----------------|-------------------|
| 01 시즌·리그 | P1 | `season`, `division`, `season_division`, `team_season` | — |
| 02 팀 | P1 | `team`, `team_season` | — |
| 03 선수·소속 | P1 | `player`, `player_registration` | `transfer` (OPTIONAL 로그) |
| 04 경기 | P1 | `match` | `competition` FK nullable |
| 05 득점 | P1 | `goal` | — |
| 06 순위·통계 | P1 | *(테이블 없음 — 원본 계산)* | materialized view (OPTIONAL) |
| 07 대회 | 향후 | — | `competition`, `competition_team`, `stage`, `group`, `group_team`, `competition_player` |
| 08 관리자 | 향후 | — | `admin_user` 등 (OPTIONAL). 상세 감사 로그 테이블 **없음** |

### CURRENT (9)

`division`, `season`, `season_division`, `team`, `player`, `team_season`, `player_registration`, `match`, `goal`

### FUTURE (스케치 5~6)

`competition`, `competition_team`, `stage`, `group`, `group_team` (+ `competition_player`)

### OPTIONAL

- `transfer` — 이적 이벤트 감사 로그 (소속은 registration으로 충분)
- 집계 MV — 트래픽 커질 때만
- `tmp_legacy_map` — 이관 중 임시만, 영구 스키마 아님

---

## 2. ID / URL / 감사 (확정)

### 2.1 ID

| 엔티티 | PK | 업무 식별 | 변환 |
|--------|-----|-----------|------|
| season | BIGINT | `code` UNIQUE (`2025-2026`) | code 유지 + 숫자 PK |
| division | BIGINT | `code` UNIQUE (`fk1`) | 동일 |
| match | BIGINT | `game_number` (**PK 아님**) | `m_122` → **`122`** |
| player | BIGINT | 없음 | `pl_0086` → **`86`** |
| team | BIGINT | 없음 | `t_*` → **신규 발급** |
| goal | BIGINT | 없음 | UUID → **신규 발급** |
| 기타 조인 테이블 | BIGINT | 없음 | 이관 시 신규 발급 |

- 접두사 제거. JSON→PG 시 동일 숫자 ID 유지 후 IDENTITY.
- `id-sequences.json`으로 team/player/match/goal `lastIssued` 통합 (설계 목표).
- 삭제 ID 재사용 금지.

### 2.2 URL — ✅ 확정

- 숫자 ID만 사용: `/matches/122`, `/players/86`, `/teams/{id}`
- **기존 문자열 ID URL 리다이렉트는 지원하지 않음**

### 2.3 기본 감사 필드 — ✅ 확정

CURRENT 업무 테이블에 공통으로 둔다. **상세 감사 로그 테이블은 설계 범위 밖.**  
`data_source` 컬럼도 **만들지 않음**.

| 컬럼 | 타입 | NULL | 설명 |
|------|------|------|------|
| created_at | TIMESTAMPTZ | NO | 생성 시각 |
| created_by | BIGINT | YES | 생성자 (관리자 ID 등, FK는 admin 도입 시) |
| updated_at | TIMESTAMPTZ | NO | 수정 시각 |
| updated_by | BIGINT | YES | 수정자 |

> 아래 Mermaid·명세 표에서는 반복을 줄이기 위해 생략할 수 있다. **실제 스키마에는 포함.**

---

## 3. 관계 요약

| 관계 | 카디널리티 | 설명 |
|------|------------|------|
| season ↔ division | N:M (`season_division`) | 한 시즌에 FK1/FK2/WFK 복수 |
| team ↔ season(+division) | N:M (`team_season`) | 한 시즌 한 디비전. 시즌 중 이동 불가 |
| player ↔ team | N:M (`player_registration`) | 기간·등번호. 기간 겹침 금지 |
| match → season, division | N:1 | 리그 경기 소속 |
| match → team (home/away) | N:1 ×2 | 두 팀 필수 |
| match → goal | 1:N | 득점 원본 분리 |
| goal → player | N:1 (**nullable**) | 선수 미상 허용. 팀 득점에는 포함 |
| goal → team | N:1 | **득점 인정 팀** (자책 시 상대팀) |

마스터: `team`, `player`, `division`, `season`  
시즌 종속: `season_division`, `team_season`, `player_registration`, `match`, `goal`

---

## 4. Mermaid ERD

### 4.1 CURRENT — 프로리그

```mermaid
erDiagram
  DIVISION ||--o{ SEASON_DIVISION : has
  SEASON ||--o{ SEASON_DIVISION : has
  SEASON ||--o{ TEAM_SEASON : hosts
  DIVISION ||--o{ TEAM_SEASON : classifies
  TEAM ||--o{ TEAM_SEASON : enters
  SEASON ||--o{ PLAYER_REGISTRATION : during
  TEAM ||--o{ PLAYER_REGISTRATION : clubs
  PLAYER ||--o{ PLAYER_REGISTRATION : career
  SEASON ||--o{ MATCH : schedules
  DIVISION ||--o{ MATCH : belongs
  TEAM ||--o{ MATCH : home
  TEAM ||--o{ MATCH : away
  MATCH ||--o{ GOAL : scores
  PLAYER ||--o{ GOAL : scorer
  TEAM ||--o{ GOAL : credited

  DIVISION {
    bigint id PK
    text code UK
    text name
    int sort_order
  }

  SEASON {
    bigint id PK
    text code UK
    text name
    date start_date
    date end_date
    text status
    date application_start_date
    date application_end_date
    text organizer
    text sponsors
    text contact
  }

  SEASON_DIVISION {
    bigint id PK
    bigint season_id FK
    bigint division_id FK
    text name
    date start_date
    date end_date
    int rounds
    int points_win
    int points_draw
    int points_loss
    int forfeit_score_winner
    int forfeit_score_loser
  }

  TEAM {
    bigint id PK
    text name
    text short_name
    text team_type
    text status
    text logo
    date founded_on
    text address
    text location
    text homepage
    text instagram
    text phone
    text fax
    text coach_name
    text home_venue
    text home_venue_address
    text color
    text dark_color
  }

  PLAYER {
    bigint id PK
    text name
    text position
    text status
    text profile_image
  }

  TEAM_SEASON {
    bigint id PK
    bigint team_id FK
    bigint season_id FK
    bigint division_id FK
    text display_name
    text logo
    text status
  }

  PLAYER_REGISTRATION {
    bigint id PK
    bigint player_id FK
    bigint team_id FK
    bigint season_id FK
    int shirt_number
    date start_date
    date end_date "null=active; no auto-close on season end"
  }

  MATCH {
    bigint id PK
    bigint season_id FK
    bigint division_id FK
    int game_number
    int round
    date match_date
    text match_time
    text place
    bigint home_team_id FK
    bigint away_team_id FK
    text status
    text result_type
    text forfeit_reason
    int score_home
    int score_away
    boolean went_to_penalties
    int penalty_home
    int penalty_away
    text youtube_url
  }

  GOAL {
    bigint id PK
    bigint match_id FK
    bigint player_id FK "nullable"
    bigint team_id FK
    smallint half "1|2"
    smallint minute
    boolean is_own_goal
  }
```

### 4.2 FUTURE — 컵·아마추어 (스케치)

```mermaid
erDiagram
  SEASON ||--o{ COMPETITION : contains
  COMPETITION ||--o{ COMPETITION_TEAM : entries
  TEAM ||--o{ COMPETITION_TEAM : applies
  COMPETITION ||--o{ COMPETITION_PLAYER : roster
  PLAYER ||--o{ COMPETITION_PLAYER : listed
  COMPETITION ||--o{ STAGE : phases
  STAGE ||--o{ GROUP : groups
  GROUP ||--o{ GROUP_TEAM : members
  COMPETITION_TEAM ||--o{ GROUP_TEAM : placed

  COMPETITION {
    bigint id PK
    bigint season_id FK
    text name
    text competition_type
    text level
    text category
    date start_date
    date end_date
    text venue
    boolean allow_pro_players
  }

  COMPETITION_TEAM {
    bigint id PK
    bigint competition_id FK
    bigint team_id FK
    text entry_name
    text entry_status
    text payment_status
  }

  COMPETITION_PLAYER {
    bigint id PK
    bigint competition_id FK
    bigint competition_team_id FK
    bigint player_id FK
  }

  STAGE {
    bigint id PK
    bigint competition_id FK
    text stage_type
    int sequence
  }

  GROUP {
    bigint id PK
    bigint stage_id FK
    text name
  }

  GROUP_TEAM {
    bigint id PK
    bigint group_id FK
    bigint competition_team_id FK
    int seed
  }
```

확장 시 `match`에 nullable `competition_id`, `stage_id` 추가.  
정규리그 경기는 `season_id + division_id`만으로 동작.  
컵에서 승부차기·연장 운영 세부는 **대회 구조 설계 시** 반영 (스키마 필드 `went_to_penalties` / `penalty_*`는 미리 준비).

---

## 5. 테이블 명세서 (CURRENT)

표기: PK / FK / NULL / UNIQUE·INDEX  
공통 감사 컬럼(`created_at`, `created_by`, `updated_at`, `updated_by`)은 각 표에서 생략 — **§2.3 포함**.

### 5.1 `division` — 디비전 마스터

| 컬럼 | 타입 | 키 | NULL | 제약 | 설명 |
|------|------|-----|------|------|------|
| id | BIGINT | PK | NO | GENERATED | |
| code | TEXT | | NO | UNIQUE | `fk1` / `fk2` / `wk` |
| name | TEXT | | NO | | 표시명 |
| sort_order | INT | | YES | | UI 정렬 |

역할: 디비전 정의. 시즌 참가는 `season_division` / `team_season`.

---

### 5.2 `season` — 시즌 마스터

| 컬럼 | 타입 | 키 | NULL | 제약 | 설명 |
|------|------|-----|------|------|------|
| id | BIGINT | PK | NO | GENERATED | |
| code | TEXT | | NO | UNIQUE | `2025-2026` |
| name | TEXT | | NO | | 시즌명 |
| start_date | DATE | | YES | | 시즌 시작일 |
| end_date | DATE | | YES | | 시즌 종료일 |
| status | TEXT | | NO | | `draft` / `active` / `finished` 등 |
| application_start_date | DATE | | YES | | 참가 신청 시작 |
| application_end_date | DATE | | YES | | 참가 신청 종료 |
| organizer | TEXT | | YES | | 주최 |
| sponsors | TEXT | | YES | | 후원 (자유 텍스트) |
| contact | TEXT | | YES | | 문의처 |

역할: 시즌 달력·운영 메타. **대회(Competition)가 아님.**  
공지사항·신청방법 컬럼 **없음**. 별도 season 메타 테이블 **없음**.

---

### 5.3 `season_division` — 시즌×디비전 설정

| 컬럼 | 타입 | 키 | NULL | 제약 | 설명 |
|------|------|-----|------|------|------|
| id | BIGINT | PK | NO | GENERATED | |
| season_id | BIGINT | FK→season | NO | | |
| division_id | BIGINT | FK→division | NO | | |
| name | TEXT | | NO | | 시즌별 리그 표기명 |
| start_date | DATE | | YES | | |
| end_date | DATE | | YES | | |
| rounds | INT | | YES | | |
| points_win | INT | | NO | DEFAULT 3 | |
| points_draw | INT | | NO | DEFAULT 1 | |
| points_loss | INT | | NO | DEFAULT 0 | |
| forfeit_score_winner | INT | | NO | DEFAULT 3 | 몰수패 승자 점수 기본 3 |
| forfeit_score_loser | INT | | NO | DEFAULT 0 | 몰수패 패자 점수 기본 0 |

제약: UNIQUE(`season_id`, `division_id`)

---

### 5.4 `team` — 팀 마스터

| 컬럼 | 타입 | 키 | NULL | 제약 | 설명 |
|------|------|-----|------|------|------|
| id | BIGINT | PK | NO | GENERATED | URL `/teams/{id}` |
| name | TEXT | | NO | | 현재 공식명 |
| short_name | TEXT | | YES | | |
| team_type | TEXT | | NO | | `professional` / `amateur` |
| status | TEXT | | NO | | ACTIVE / INACTIVE 등 |
| logo | TEXT | | YES | | |
| founded_on | DATE | | YES | | |
| address | TEXT | | YES | | |
| location | TEXT | | YES | | |
| homepage | TEXT | | YES | | |
| instagram | TEXT | | YES | | |
| phone | TEXT | | YES | | |
| fax | TEXT | | YES | | |
| coach_name | TEXT | | YES | | |
| home_venue | TEXT | | YES | | |
| home_venue_address | TEXT | | YES | | |
| color | TEXT | | YES | | |
| dark_color | TEXT | | YES | | |

역할: 구단 정체성. 시즌 이름/엠블럼 → `team_season`. 레거시 `t_*` 영구 컬럼 없음.

---

### 5.5 `player` — 선수 마스터

| 컬럼 | 타입 | 키 | NULL | 제약 | 설명 |
|------|------|-----|------|------|------|
| id | BIGINT | PK | NO | GENERATED | `pl_0086`→`86` |
| name | TEXT | | NO | | |
| position | TEXT | | YES | | |
| status | TEXT | | NO | | |
| profile_image | TEXT | | YES | | |

역할: 선수 정체성. 등번호·소속은 `player_registration`.  
**생년월일 수집하지 않음.** `player`에 생년월일 컬럼 **추가하지 않음**.

---

### 5.6 `team_season` — 정규리그 시즌 참가

| 컬럼 | 타입 | 키 | NULL | 제약 | 설명 |
|------|------|-----|------|------|------|
| id | BIGINT | PK | NO | GENERATED | |
| team_id | BIGINT | FK→team | NO | | |
| season_id | BIGINT | FK→season | NO | | |
| division_id | BIGINT | FK→division | NO | | |
| display_name | TEXT | | NO | | 그 시즌 구단명 |
| logo | TEXT | | YES | | 그 시즌 엠블럼 |
| status | TEXT | | NO | | |

제약: UNIQUE(`team_id`, `season_id`)  
**≠ CompetitionTeam.**

---

### 5.7 `player_registration` — 소속·등번호 이력

| 컬럼 | 타입 | 키 | NULL | 제약 | 설명 |
|------|------|-----|------|------|------|
| id | BIGINT | PK | NO | GENERATED | |
| player_id | BIGINT | FK→player | NO | | |
| team_id | BIGINT | FK→team | NO | | |
| season_id | BIGINT | FK→season | NO | | |
| shirt_number | INT | | YES | | |
| start_date | DATE | | NO | | |
| end_date | DATE | | YES | | 이적·탈퇴일만. **현 소속은 null** |

인덱스: (`player_id`, `end_date`), (`team_id`, `season_id`)

**end_date 정책 — ✅ 확정**

- 실제 이적 또는 탈퇴한 날짜만 기록
- 현재 소속이면 `null`
- **시즌 종료만으로 end_date를 자동 입력하지 않음**

앱 검증: 동일 player 기간 겹침 금지.  

**경기 당시 등번호 — ✅ 확정:**  
`match.match_date`와 `player_registration.start_date` / `end_date`로 조회.  
별도 snapshot 컬럼·테이블 **만들지 않음**.

---

### 5.8 `match` — 경기

| 컬럼 | 타입 | 키 | NULL | 제약 | 설명 |
|------|------|-----|------|------|------|
| id | BIGINT | PK | NO | GENERATED | `m_122`→`122` |
| season_id | BIGINT | FK→season | NO | | |
| division_id | BIGINT | FK→division | NO | | |
| game_number | INT | | YES | | 표시/연맹 번호. PK 아님 |
| round | INT | | YES | | |
| match_date | DATE | | YES | | |
| match_time | TEXT | | YES | | |
| place | TEXT | | YES | | |
| home_team_id | BIGINT | FK→team | NO | | |
| away_team_id | BIGINT | FK→team | NO | | |
| status | TEXT | | NO | | scheduled / live / finished / cancelled / rescheduled 등 |
| result_type | TEXT | | NO | | **확정 enum:** `regular` \| `forfeit` only |
| forfeit_reason | TEXT | | YES | | `forfeit`일 때 사유 (예: 홈팀 몰수패). `regular`면 null |
| score_home | INT | | YES | | 공식 경기 점수 (정규+연장). 몰수패 시 기본 3:0 |
| score_away | INT | | YES | | |
| went_to_penalties | BOOLEAN | | NO | DEFAULT false | 승부차기 진행 여부 |
| penalty_home | INT | | YES | | 승부차기 성공 수 (일반 점수와 **분리**) |
| penalty_away | INT | | YES | | |
| youtube_url | TEXT | | YES | | |

인덱스: (`season_id`,`division_id`,`round`), home/away, `match_date`, `game_number`  
CHECK: `home_team_id <> away_team_id`  
CHECK: `result_type IN ('regular','forfeit')`  
FUTURE(대회 설계 시): nullable `competition_id`, `stage_id` — **CURRENT에 선도입하지 않음**

**일정·상태 — ✅ 확정:** 별도 경기 변경 이력 테이블 **없음**.  
`match`에 현재 일정(`match_date`/`match_time`/`place`)과 `status`만 저장. 일정 변경·재편성 시 **기존 값을 갱신**.

**result_type — ✅ 확정 (2026-11-29):** 허용 값 **`regular` | `forfeit` 두 개만**.  
승부차기·연장 여부는 `result_type`에 넣지 않는다 (`went_to_penalties` / 점수 필드로 분리).

**몰수패 — ✅ 확정:** `result_type=forfeit` + `score_home`/`score_away`에 공식 점수(기본 3:0). Goal row 생성 안 함. 디비전 기본값은 `season_division.forfeit_score_*`. `forfeit_reason`에 사유 문자열(예: `홈팀 몰수패`).

**승부차기 — ✅ 확정:** `went_to_penalties` + `penalty_home` / `penalty_away`만. 선수별 성공·실패 **관리하지 않음**. 일반 점수·골 랭킹에 합산하지 않음.  
컵에서 언제 승부차기를 쓰는지는 **대회 구조 설계 시** 반영.

---

### 5.9 `goal` — 득점 원본

| 컬럼 | 타입 | 키 | NULL | 제약 | 설명 |
|------|------|-----|------|------|------|
| id | BIGINT | PK | NO | GENERATED | 신규 발급 |
| match_id | BIGINT | FK→match | NO | ON DELETE CASCADE | |
| player_id | BIGINT | FK→player | **YES** | | NULL = 선수 미상. **팀 득점에는 포함** |
| team_id | BIGINT | FK→team | NO | | 득점 인정 팀 |
| half | SMALLINT | | YES | | **1=전반, 2=후반**. 과거 누락 NULL 허용 |
| minute | SMALLINT | | YES | | **숫자만** 저장. 과거 누락 NULL 허용 |
| is_own_goal | BOOLEAN | | NO | DEFAULT false | 자책: 개인 랭킹 제외 |

인덱스: (`match_id`), (`player_id`), (`team_id`)

**득점 시간 — ✅ 확정:** `half` + `minute`. 구간을 minute만으로 인코딩하지 않음.  
**player_id NULL — ✅ 확정:** 미상 득점도 팀 점수·골 합계에 포함. 개인 랭킹에서는 제외 (`player_id IS NOT NULL`).  
승부차기는 Goal에 넣지 않음.

---

## 6. 순위·통계 계산 기준 (테이블 없음)

집계 테이블 **CURRENT에 없음**.

| 산출물 | 원본 | 규칙 |
|--------|------|------|
| 리그 순위 | `match` (finished) | 승점 = season_division. 몰수패 공식 점수 반영. 취소·예정 미반영 |
| 동률 — ✅ | — | **승점 → 골득실 → 승자승**. 여기까지 같으면 **공동 순위**. 화면 표시 순서는 **팀 이름순** |
| 팀 통계 | `match` | 경기수·W/D/L·득실·승률·평균 등 |
| 선수 골 랭킹 | `goal` | `player_id IS NOT NULL` AND `NOT is_own_goal`. 승부차기·몰수패 점수 제외 |
| 팀별 누적 득점(이력) | `goal` + `player_registration` | 소속 기간과 매칭 |
| 대회 랭킹 | FUTURE | 리그 골과 합산하지 않음 |

검증: `score_*` vs Goal 합계 불일치는 경고만 (강제 수정 안 함).

---

## 7. FUTURE 테이블 역할

| 테이블 | 역할 | TeamSeason / Registration과의 차이 |
|--------|------|-------------------------------------|
| competition | 시즌 안(또는 독립) 대회 | Season의 하위 이벤트 |
| competition_team | 신청·승인·결제 | TeamSeason = 리그 참가 |
| competition_player | 대회 엔트리 명단 | Registration = 클럽 소속 |
| stage / group / group_team | 조별·토너먼트 | — |

필드 혼합 금지: `team_type` ≠ `competition_type` ≠ `level` ≠ `category`.  
**Competition은 CURRENT 프로리그 설계에 선도입하지 않음.** 대회 기능 구현 시 별도 설계.

---

## 8. 확정된 설계 결정 (참고)

Phase 1 CURRENT 범위에서 미확정 항목은 **없음**. 주요 확정 요약:

| 주제 | 결정 |
|------|------|
| PK / ID | 전부 BIGINT. Match/Player는 기존 숫자 유지. Team/Goal 신규 발급. Season/Division은 `code` 병행 |
| URL | 숫자 ID만. 문자열 URL 리다이렉트 **없음** |
| 감사 | `created_at` / `created_by` / `updated_at` / `updated_by`만. 상세 로그·`data_source` 없음 |
| Season 메타 | season 컬럼에 신청기간·주최·후원·문의. 공지·신청방법·별도 메타 테이블 없음 |
| registration `end_date` | 이적·탈퇴만. 현 소속 null. 시즌 종료 자동마감 **없음** |
| 득점 시간 | `half` + `minute` |
| 몰수패 | `result_type` + 공식 점수(기본 3:0). Goal 미생성 |
| 승부차기 | `went_to_penalties` + `penalty_home`/`penalty_away`. 선수별 기록 없음 |
| `goal.player_id` | NULL 허용. 팀 득점 포함, 개인 랭킹 제외 |
| 동률 순위 | 승점 → 골득실 → 승자승 → 공동. 표시는 팀 이름순 |
| 경기 일정 변경 (구 U4) | 이력 테이블 **없음**. match의 일정·상태만 갱신 |
| 경기 당시 등번호 (구 U7) | registration 기간 ∩ match_date. snapshot **없음** |
| Competition (구 U11) | CURRENT 선도입 **안 함**. 대회 기능 시 별도 설계 |
| 생년월일 (구 U12) | 수집·컬럼 **없음** |
| 통계 | 집계 테이블 없음. match + goal 원본 계산 |

---

## 9. 설계 위험 요소

1. 문자열 URL 리다이렉트 없음 → 기존 북마크·외부 링크는 깨짐 (의도된 정책).  
2. score vs goals 불일치 이관 시 통계 정의 고정 필요.  
3. 일정 변경 이력을 남기지 않으므로 과거 연기 전 일시는 DB에서 복구 불가.  
4. JSON 병행 기간의 ID 카운터와 앱 숫자 URL 전환 타이밍.

---

## 10. 다음 단계 (실행은 별도 요청 시)

1. DDL / Supabase 스키마 (요청 시에만)  
2. JSON → DB 마이그레이션  
3. public/admin 숫자 URL 전환 (리다이렉트 없음)

**이 문서는 ERD 초안이다. DB·JSON·애플리케이션은 변경하지 않는다.**
