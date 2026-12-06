# Inside Futsal — GitHub JSON 저장소 구조 (설계)

> 목적: ERD CURRENT 9테이블에 대응하는 **최종 JSON 구조 정의**  
> 기준: [erd-design.md](./erd-design.md), [erd-decisions.md](./erd-decisions.md), [erd-migration-map.md](./erd-migration-map.md), [database-policy.md](../policy/database-policy.md), [database-spec.md](./database-spec.md)  
> 범위: **문서만**. 기존 JSON·앱·DB 변경 없음.

---

## 1. 공통 규칙

### 1.1 파일 형태

- 엔티티 JSON은 **배열**만 사용한다: `[{ ... }, { ... }]`
- 각 객체는 고유한 **숫자** `id`를 가진다 (정수, JSON number).
- 필드명은 **camelCase**.
- 날짜는 `YYYY-MM-DD` 문자열. 시각은 `HH:mm` 문자열(기존 `time`과 동일).
- 타임스탬프(감사)는 ISO-8601 문자열.

**예외:** `id-sequences.json`은 발급 카운터용 **객체**이다 (배열 아님).

### 1.2 폴더 구조 (목표)

```text
data/
  masters/
    divisions.json
    seasons.json
    teams.json
    players.json
    id-sequences.json
  seasons/
    {seasonCode}/                 # 예: 2025-2026 (비즈니스 코드)
      season-divisions.json
      team-seasons.json
      player-registrations.json
      matches.json                # 해당 시즌 전 디비전 통합
      goals.json                  # 해당 시즌 전 디비전 통합
```

- 마스터 ↔ 시즌 분리.
- 시즌 폴더명은 `seasons.json`의 `code`와 동일 (`2025-2026`).
- 디비전별 `division/fk1/matches.json` 경로는 **폐기** (시즌 단위 단일 파일 + `divisionId`).

### 1.3 ID 정책

| 규칙 | 내용 |
|------|------|
| 형식 | 숫자만. 접두사 `m_` / `pl_` / `t_` / `ts_` / `pr_` / UUID **제거** |
| Match | `m_122` → `122` |
| Player | `pl_0086` → `86` |
| Team / Goal | 신규 숫자 발급 |
| Season / Division / 조인 엔티티 | 신규 숫자 PK + Season/Division은 `code` 병행 |
| 재사용 | 삭제된 ID **재사용 금지** (해당 엔티티 시퀀스 기준) |
| 엔티티별 유일 | **동일 엔티티 내**에서만 `id` 중복 금지. **서로 다른 엔티티 간 동일 숫자 허용** (예: Player 86 · Match 86 · Team 86 · Goal 86) |
| 발급 | 엔티티별 `lastIssued + 1`. **다른 엔티티와의 충돌 검사 없음** |
| Match / Player | 기존 숫자 부분 **유지** (`m_122`→`122`, `pl_0086`→`86`) |
| 변환 중 발급 | **순차 발급**. 최우선은 **누락·중복 방지**(엔티티 내) |
| 재실행(멱등) | 중단 후 재실행 시 이미 처리한 레코드는 **중복 생성하지 않음** (레거시키→신규id 매핑으로 skip) |
| PG 이관 후 | JSON 숫자 ID 유지 → DB IDENTITY는 엔티티별 `MAX(id)` 이후 |

### 1.4 공통 감사 필드 (ERD §2.3)

모든 엔티티 객체에 포함 (시퀀스 파일 제외).

| 필드 | 타입 | 필수 | nullable | 설명 |
|------|------|------|----------|------|
| createdAt | string (ISO) | YES | NO | |
| createdBy | number \| null | YES | YES | 관리자 도입 전 null 허용 |
| updatedAt | string (ISO) | YES | NO | |
| updatedBy | number \| null | YES | YES | 관리자 도입 전 null 허용 |

아래 스키마 표에서는 반복을 줄이기 위해 감사 필드를 생략할 수 있다. **스키마상 포함.**

### 1.5 참조 방식

- FK는 대상 엔티티의 **숫자 id**.
- Season/Division을 가리킬 때도 **숫자 id**를 쓴다. 폴더의 `seasonCode`는 경로용이며, 행의 `seasonId`와 `seasons[].code`가 일치해야 한다.

---

## 2. 마스터 파일

### 2.1 `masters/divisions.json`

**역할:** 디비전 마스터 (`division`)

| 필드 | 타입 | 필수 | nullable | 설명 |
|------|------|------|----------|------|
| id | number | YES | NO | PK |
| code | string | YES | NO | `fk1` / `fk2` / `wk` UNIQUE |
| name | string | YES | NO | 표시명 |
| sortOrder | number | NO | YES | UI 정렬 |

참조: 없음 (피참조: season-divisions, team-seasons, matches)

```json
[
  {
    "id": 1,
    "code": "fk1",
    "name": "FK 1부 리그",
    "sortOrder": 1,
    "createdAt": "2025-11-01T00:00:00Z",
    "createdBy": null,
    "updatedAt": "2025-11-01T00:00:00Z",
    "updatedBy": null
  }
]
```

---

### 2.2 `masters/seasons.json`

**역할:** 시즌 마스터 (`season`). 기존 per-folder `season.json` 루트를 마스터 배열로 승격.

| 필드 | 타입 | 필수 | nullable | 설명 |
|------|------|------|----------|------|
| id | number | YES | NO | PK |
| code | string | YES | NO | `2025-2026` UNIQUE. 폴더명과 동일 |
| name | string | YES | NO | 시즌명 |
| startDate | string | NO | YES | `YYYY-MM-DD` |
| endDate | string | NO | YES | |
| status | string | YES | NO | `draft` / `active` / `finished` 등 |
| applicationStartDate | string | NO | YES | |
| applicationEndDate | string | NO | YES | |
| organizer | string | NO | YES | |
| sponsors | string | NO | YES | 자유 텍스트 |
| contact | string | NO | YES | |

공지·신청방법 필드 **없음**.

**운영 확정 — `status` (원본 JSON에 필드 없음, Inside Futsal 운영 기준):**

| code | status |
|------|--------|
| `2025-2026` | `finished` |
| `2026-2027` | `active` |

이후 시즌은 운영 상태에 맞춰 `draft` / `active` / `finished`를 명시적으로 설정한다.

```json
[
  {
    "id": 1,
    "code": "2025-2026",
    "name": "2025-2026 시즌",
    "startDate": "2025-11-15",
    "endDate": "2026-04-04",
    "status": "finished",
    "applicationStartDate": null,
    "applicationEndDate": null,
    "organizer": null,
    "sponsors": null,
    "contact": null,
    "createdAt": "2025-11-01T00:00:00Z",
    "createdBy": null,
    "updatedAt": "2025-11-01T00:00:00Z",
    "updatedBy": null
  }
]
```

---

### 2.3 `masters/teams.json`

**역할:** 팀 마스터 (`team`)

| 필드 | 타입 | 필수 | nullable | 설명 |
|------|------|------|----------|------|
| id | number | YES | NO | 신규 발급 |
| name | string | YES | NO | |
| shortName | string | NO | YES | |
| teamType | string | YES | NO | `professional` / `amateur` |
| status | string | YES | NO | `ACTIVE` / `INACTIVE` 등 |
| logo | string | NO | YES | |
| foundedOn | string | NO | YES | `YYYY-MM-DD` |
| address | string | NO | YES | |
| location | string | NO | YES | |
| homepage | string | NO | YES | |
| instagram | string | NO | YES | |
| phone | string | NO | YES | |
| fax | string | NO | YES | |
| coachName | string | NO | YES | |
| homeVenue | string | NO | YES | |
| homeVenueAddress | string | NO | YES | |
| color | string | NO | YES | |
| darkColor | string | NO | YES | |

생년월일·레거시 slug 컬럼 없음.

**운영 확정 — `teamType` (원본 JSON에 필드 없음, Inside Futsal 운영 기준):**

- 현재 프로리그 마스터 팀 **전체 21개**는 `professional`로 확정한다.
- 아마추어 팀 도입 시에만 `amateur`를 사용한다.

```json
[
  {
    "id": 301,
    "name": "고양PNL물산",
    "shortName": null,
    "teamType": "professional",
    "status": "ACTIVE",
    "logo": "team_goyang.jpg",
    "foundedOn": null,
    "address": null,
    "location": null,
    "homepage": null,
    "instagram": null,
    "phone": null,
    "fax": null,
    "coachName": null,
    "homeVenue": null,
    "homeVenueAddress": null,
    "color": "#000000",
    "darkColor": "#000000",
    "createdAt": "2025-11-01T00:00:00Z",
    "createdBy": null,
    "updatedAt": "2025-11-01T00:00:00Z",
    "updatedBy": null
  }
]
```

---

### 2.4 `masters/players.json`

**역할:** 선수 마스터 (`player`)

| 필드 | 타입 | 필수 | nullable | 설명 |
|------|------|------|----------|------|
| id | number | YES | NO | `pl_0086` → `86` |
| name | string | YES | NO | |
| position | string | NO | YES | |
| status | string | YES | NO | 기본 `ACTIVE` 등 |
| profileImage | string | NO | YES | |

등번호·소속·생년월일 **없음**.

```json
[
  {
    "id": 86,
    "name": "예시선수",
    "position": null,
    "status": "ACTIVE",
    "profileImage": null,
    "createdAt": "2025-11-01T00:00:00Z",
    "createdBy": null,
    "updatedAt": "2025-11-01T00:00:00Z",
    "updatedBy": null
  }
]
```

---

### 2.5 `masters/id-sequences.json`

**역할:** 엔티티별 `lastIssued` 통합 카운터 (배열 아님)

| 키 | 값 | 설명 |
|----|-----|------|
| division / season / seasonDivision / team / player / teamSeason / playerRegistration / match / goal | `{ "lastIssued": number }` | 해당 엔티티에서 마지막으로 **시도·확정**한 번호 |

```json
{
  "division": { "lastIssued": 3 },
  "season": { "lastIssued": 2 },
  "seasonDivision": { "lastIssued": 6 },
  "team": { "lastIssued": 320 },
  "player": { "lastIssued": 450 },
  "teamSeason": { "lastIssued": 80 },
  "playerRegistration": { "lastIssued": 900 },
  "match": { "lastIssued": 208 },
  "goal": { "lastIssued": 1200 }
}
```

발급 절차:

1. 해당 엔티티의 `candidate = lastIssued + 1`
2. **같은 엔티티** 파일(들)에 `candidate`가 이미 있으면 +1 반복 (**다른 엔티티는 검사하지 않음**)
3. 확정 후 해당 엔티티 `lastIssued = candidate`

기존 `match-id-seq.json`의 `lastIssued`는 `match` 키로 이전 후 파일 제거 (실행은 별도 작업).

---

## 3. 시즌별 파일 (`seasons/{seasonCode}/`)

폴더의 `{seasonCode}` = 해당 시즌 `code`. 파일 내 `seasonId`는 마스터 숫자 id.

### 3.1 `season-divisions.json`

**역할:** `season_division` — 기존 `season.json`의 `divisions[]` 정규화

| 필드 | 타입 | 필수 | nullable | 설명 |
|------|------|------|----------|------|
| id | number | YES | NO | PK |
| seasonId | number | YES | NO | → `seasons.id` |
| divisionId | number | YES | NO | → `divisions.id` |
| name | string | YES | NO | 시즌별 리그명 |
| startDate | string | NO | YES | |
| endDate | string | NO | YES | |
| rounds | number | NO | YES | |
| pointsWin | number | YES | NO | 기본 3 |
| pointsDraw | number | YES | NO | 기본 1 |
| pointsLoss | number | YES | NO | 기본 0 |
| forfeitScoreWinner | number | YES | NO | 기본 3 |
| forfeitScoreLoser | number | YES | NO | 기본 0 |

UNIQUE 논리: `(seasonId, divisionId)`

```json
[
  {
    "id": 11,
    "seasonId": 1,
    "divisionId": 1,
    "name": "2025-2026 FK 1부 리그",
    "startDate": "2025-11-15",
    "endDate": "2026-04-04",
    "rounds": 14,
    "pointsWin": 3,
    "pointsDraw": 1,
    "pointsLoss": 0,
    "forfeitScoreWinner": 3,
    "forfeitScoreLoser": 0,
    "createdAt": "2025-11-01T00:00:00Z",
    "createdBy": null,
    "updatedAt": "2025-11-01T00:00:00Z",
    "updatedBy": null
  }
]
```

---

### 3.2 `team-seasons.json`

**역할:** `team_season`

| 필드 | 타입 | 필수 | nullable | 설명 |
|------|------|------|----------|------|
| id | number | YES | NO | 신규 발급 |
| teamId | number | YES | NO | → `teams.id` |
| seasonId | number | YES | NO | → `seasons.id` |
| divisionId | number | YES | NO | → `divisions.id` |
| displayName | string | YES | NO | 시즌 구단명 |
| logo | string | NO | YES | 시즌 엠블럼 |
| status | string | YES | NO | |

UNIQUE: `(teamId, seasonId)`

```json
[
  {
    "id": 501,
    "teamId": 301,
    "seasonId": 1,
    "divisionId": 1,
    "displayName": "고양PNL물산",
    "logo": null,
    "status": "ACTIVE",
    "createdAt": "2025-11-01T00:00:00Z",
    "createdBy": null,
    "updatedAt": "2025-11-01T00:00:00Z",
    "updatedBy": null
  }
]
```

---

### 3.3 `player-registrations.json`

**역할:** `player_registration`

| 필드 | 타입 | 필수 | nullable | 설명 |
|------|------|------|----------|------|
| id | number | YES | NO | 신규 발급 |
| playerId | number | YES | NO | → `players.id` |
| teamId | number | YES | NO | → `teams.id` |
| seasonId | number | YES | NO | → `seasons.id` |
| shirtNumber | number | NO | YES | |
| startDate | string | YES | NO | |
| endDate | string | NO | YES | 이적·탈퇴일만. 현 소속 `null`. 시즌 종료 자동마감 없음 |

```json
[
  {
    "id": 701,
    "playerId": 86,
    "teamId": 301,
    "seasonId": 1,
    "shirtNumber": 10,
    "startDate": "2025-11-15",
    "endDate": null,
    "createdAt": "2025-11-01T00:00:00Z",
    "createdBy": null,
    "updatedAt": "2025-11-01T00:00:00Z",
    "updatedBy": null
  }
]
```

경기 당시 등번호: `matchDate` ∈ `[startDate, endDate|∞]` 인 registration의 `shirtNumber`.

---

### 3.4 `matches.json`

**역할:** `match` — 경기만. **goals 배열 없음.**

| 필드 | 타입 | 필수 | nullable | 설명 |
|------|------|------|----------|------|
| id | number | YES | NO | `m_122` → `122` |
| seasonId | number | YES | NO | → `seasons.id` |
| divisionId | number | YES | NO | → `divisions.id` |
| gameNumber | number | NO | YES | 표시/연맹 번호. PK 아님 |
| round | number | NO | YES | |
| matchDate | string | NO | YES | 기존 `date` |
| matchTime | string | NO | YES | 기존 `time` |
| place | string | NO | YES | |
| homeTeamId | number | YES | NO | → `teams.id` |
| awayTeamId | number | YES | NO | → `teams.id` |
| status | string | YES | NO | 예: `SCHEDULED` / `FINISHED` / `CANCELLED` … |
| resultType | string | YES | NO | **확정 enum:** `regular` \| `forfeit` only |
| forfeitReason | string | NO | YES | `forfeit`일 때 사유. `regular`면 null |
| scoreHome | number | NO | YES | 공식 점수 (정규+연장). 몰수패 기본 3:0 |
| scoreAway | number | NO | YES | |
| wentToPenalties | boolean | YES | NO | 기본 `false` |
| penaltyHome | number | NO | YES | 승부차기 성공 수. Goal에 넣지 않음 |
| penaltyAway | number | NO | YES | |
| youtubeUrl | string | NO | YES | 기존 `youtube_url` |

일정 변경 시 필드 덮어쓰기. 이력 배열/파일 **없음**.

```json
[
  {
    "id": 122,
    "seasonId": 1,
    "divisionId": 1,
    "gameNumber": 45,
    "round": 15,
    "matchDate": "2026-03-29",
    "matchTime": "14:00",
    "place": "춘천호반체육관",
    "homeTeamId": 310,
    "awayTeamId": 301,
    "status": "FINISHED",
    "resultType": "regular",
    "forfeitReason": null,
    "scoreHome": 3,
    "scoreAway": 6,
    "wentToPenalties": false,
    "penaltyHome": null,
    "penaltyAway": null,
    "youtubeUrl": "",
    "createdAt": "2025-11-01T00:00:00Z",
    "createdBy": null,
    "updatedAt": "2025-11-01T00:00:00Z",
    "updatedBy": null
  }
]
```

---

### 3.5 `goals.json`

**역할:** `goal` — 기존 `matches[].goals[]` 분리

| 필드 | 타입 | 필수 | nullable | 설명 |
|------|------|------|----------|------|
| id | number | YES | NO | 신규 발급 (UUID 폐기) |
| matchId | number | YES | NO | → `matches.id` |
| playerId | number \| null | YES | **YES** | 미상 `null`. 팀 득점에는 포함 |
| teamId | number | YES | NO | 득점 인정 팀 → `teams.id` |
| half | number \| null | NO | YES | `1` 전반 / `2` 후반. 과거 누락 null |
| minute | number \| null | NO | YES | 숫자만. 과거 누락 null |
| isOwnGoal | boolean | YES | NO | 기본 `false` |

승부차기 기록 **금지** (경기의 `penalty*`만).

```json
[
  {
    "id": 1001,
    "matchId": 122,
    "playerId": 86,
    "teamId": 310,
    "half": 2,
    "minute": 9,
    "isOwnGoal": false,
    "createdAt": "2025-11-01T00:00:00Z",
    "createdBy": null,
    "updatedAt": "2025-11-01T00:00:00Z",
    "updatedBy": null
  },
  {
    "id": 1002,
    "matchId": 122,
    "playerId": null,
    "teamId": 301,
    "half": 1,
    "minute": 12,
    "isOwnGoal": false,
    "createdAt": "2025-11-01T00:00:00Z",
    "createdBy": null,
    "updatedAt": "2025-11-01T00:00:00Z",
    "updatedBy": null
  }
]
```

#### Goal 필드 매핑 (기존 → 신규)

| 기존 (`matches[].goals[]`) | 신규 (`goals.json`) |
|----------------------------|---------------------|
| `id` (UUID) | 신규 number `id` (UUID 미이전) |
| (부모 match.id) | `matchId` (숫자화된 match id) |
| `playerId` (`pl_*`) | `playerId` number 또는 `null` |
| `teamId` (`t_*`) | `teamId` number |
| `half` | `half` |
| `minute` | `minute` |
| `isOwnGoal` | `isOwnGoal` |
| — | 감사 필드 추가 |

---

## 4. 관계 요약

```text
divisions 1──N season-divisions N──1 seasons
divisions 1──N team-seasons N──1 teams
seasons 1──N team-seasons
seasons 1──N player-registrations N──1 players / teams
seasons 1──N matches N──1 divisions
teams 1──N matches (home / away)
matches 1──N goals N──1 players? (nullable) / teams
```

---

## 5. 검증 규칙

| ID | 검사 | 심각도 |
|----|------|--------|
| V1 | 파일 루트가 배열 (단, id-sequences 제외) | error |
| V2 | 각 `id` 타입 number, 정수, 양수 | error |
| V3 | **동일 엔티티 내** `id` 중복 없음 (엔티티 간 동일 숫자는 허용) | error |
| V4 | 파일 내 필수 필드 존재·타입 | error |
| V5 | FK ∈ 대상 파일 id 집합 (`playerId` null 예외) | error |
| V6 | `divisions.code` / `seasons.code` UNIQUE | error |
| V7 | 시즌 폴더명 = 해당 `seasons.code` | error |
| V8 | 시즌 파일의 `seasonId`가 폴더 시즌과 일치 | error |
| V9 | `(seasonId, divisionId)` UNIQUE in season-divisions | error |
| V10 | `(teamId, seasonId)` UNIQUE in team-seasons | error |
| V11 | 동일 `playerId`의 registration 기간 겹침 금지 | error |
| V12 | `homeTeamId !== awayTeamId` | error |
| V12b | `resultType` ∈ {`regular`,`forfeit`} only | error |
| V13 | `resultType === forfeit` 이면 Goal 없어야 함 (권장) | warning |
| V13b | `resultType === regular` 이면 `forfeitReason`은 null | warning |
| V14 | finished 경기: team별 Goal 합 vs `scoreHome`/`scoreAway` 불일치 | **warning만**. **자동 수정 금지**. 운영자가 원본 확인 후 판단 |
| V15 | `wentToPenalties === false` 이면 penalty*는 null/0 | warning |
| V16 | Goal에 승부차기성 데이터 금지 | error |
| V17 | `id-sequences.*.lastIssued` ≥ 해당 엔티티 max(id) | error |
| V18 | 신규 발급 시 **해당 엔티티 내** 중복만 검사 (타 엔티티 충돌 검사 없음) | error |

동률·순위 계산은 JSON 파일이 아니라 조회 레이어 (ERD §6).

---

## 6. 기존 JSON → 목표 구조 매핑표

| 기존 경로 | 목표 경로 | 변환 요약 |
|-----------|-----------|-----------|
| `masters/divisions.json` | `masters/divisions.json` | `id` 문자열 code → `code`. 숫자 `id` 신규. `leagueId` 폐기(ERD 없음) |
| *(없음, season.json 루트)* | `masters/seasons.json` | 시즌마다 1행. `code`←기존 season.id. 숫자 id 신규. `status`는 운영 확정값(`2025-2026`=`finished`, `2026-2027`=`active`). 기타 메타 없으면 null |
| `seasons/{code}/season.json` → `divisions[]` | `seasons/{code}/season-divisions.json` | 배열 행 분리. `pointRule.*` → `pointsWin/Draw/Loss`. forfeit 기본값 채움. divisionId 문자열→숫자 |
| `seasons/{code}/season.json` | **폐기** (마스터+season-divisions로 분해) | |
| `masters/teams.json` | `masters/teams.json` | `t_*`→신규 숫자. `darkColor` 유지. `teamType`=**`professional` (운영 확정, 21팀)**. 추가 ERD 필드 없으면 null |
| `masters/players.json` | `masters/players.json` | `pl_0086`→`86`. `status` 없으면 `ACTIVE` |
| `seasons/{code}/team_seasons.json` | `seasons/{code}/team-seasons.json` | id 신규. FK 숫자화. `name`→`displayName`. `logo` null 가능 |
| `seasons/{code}/player_registrations.json` | `seasons/{code}/player-registrations.json` | id 신규. FK 숫자화. endDate 정책 유지 |
| `seasons/{code}/division/{div}/matches.json` | `seasons/{code}/matches.json` | 디비전 파일 **병합**. `m_*`→숫자. `date`→`matchDate`, `time`→`matchTime`. `score.home/away`→`scoreHome/Away`. `youtube_url`→`youtubeUrl`. `goals` **제거**. `resultType`/`wentToPenalties`/`penalty*` 기본값 |
| `matches[].goals[]` | `seasons/{code}/goals.json` | 임베드 분리. UUID→신규 숫자. FK 숫자화. `playerId` null 허용 |
| `masters/match-id-seq.json` | `masters/id-sequences.json` (`match`) | 통합 후 **제거** |
| `masters/matches-index.json` | **폐기** | 시즌 matches 배열로 대체 |
| `migrations/match-id-map.json` | 임시 매핑만 (컷오버 후 삭제) | ERD 정책 |

### ID 변환 요약

| 엔티티 | 기존 | 목표 |
|--------|------|------|
| division | `"fk1"` | `{ id: N, code: "fk1" }` |
| season | `"2025-2026"` | `{ id: N, code: "2025-2026" }` |
| team | `"t_goyang"` | 신규 number |
| player | `"pl_0086"` | `86` |
| match | `"m_122"` | `122` |
| goal | UUID | 신규 number |
| team_season / player_registration / season_division | 문자열 복합 id | 신규 number |

---

## 7. 폐기·비대상

| 항목 | 처리 |
|------|------|
| Competition / stage / group JSON | CURRENT 비포함 (FUTURE) |
| 집계·순위 JSON | 만들지 않음 |
| 경기 변경 이력 / 등번호 snapshot / 생년월일 | 만들지 않음 |
| `data_source` / 상세 audit log 파일 | 만들지 않음 |

---

## 8. 설계 참고 (스키마 외 운영 디테일)

| 항목 | 비고 |
|------|------|
| `status` 문자열 대소문자 | 현 JSON은 `FINISHED` 등 대문자. 앱 전환 시 정규화 여부 별도 |
| `sponsors` 복수 후원사 구조 | ERD TEXT → 단일 string 유지 |
| 감사 필드 마이그레이션 시각 | 일괄 epoch vs 파일 mtime — 이관 스크립트에서 결정 |
| Team 신규 id 순차 발급 순서 | 변환 시 안정적 순회 순서(예: 기존 배열 순) + 레거시→신규 매핑 고정 |

---

## 9. 변환 실행 정책 — ✅ 최종 확정

### 9.1 ID 발급

- 변환 작업 중 ID는 **엔티티별 순차 발급**한다.
- 중복 방지는 **동일 엔티티 내**만 적용한다. 엔티티 간 동일 숫자는 허용한다.
- Player / Match는 기존 숫자 ID를 유지한다.
- 최우선 목표는 **데이터 누락 방지**와 **엔티티 내 중복 방지**다.
- 중단 후 재실행해도 이미 처리한 데이터는 **중복 생성하지 않는다**.
  - 레거시 키 → 신규 `id` 임시 매핑을 유지하고, 매핑에 있으면 skip / 동일 id 유지.

### 9.2 점수와 득점 불일치 (V14)

- **자동 수정하지 않는다.**
- 검증 결과 **경고**로만 표시한다.
- 운영자가 원본 JSON을 직접 확인한 뒤 판단한다.

### 9.3 데이터 비교·검증 범위

변환·검증 시 최소 확인:

1. 변환 전후 **데이터 건수** 비교  
2. 경기별 **날짜·팀·점수** 비교  
3. **득점자·득점 팀** 비교 (goals 분리 후)  
4. **ID 참조 관계** 검증 (V5 등)  
5. **전체 시즌** 변환 완료 후 최종 검증  

### 9.4 작업 순서

| 단계 | 내용 |
|------|------|
| 1 | 원본 JSON **백업** 및 기준 데이터 집계 |
| 2 | **마스터** 데이터 변환 및 검증 |
| 3 | 시즌 선택 후 **디비전 하나씩** 변환 (matches/goals) |
| 4 | 디비전별 검증 통과 후 다음 디비전 |
| 5 | **시즌 전체** 검증 |
| 6 | 모든 시즌 완료 후 **전체** 데이터 검증 |
| 7 | Next.js 앱에 새 JSON 구조 적용 |

시즌 공통 파일(`team-seasons`, `player-registrations`, `season-divisions`)은 해당 시즌 변환 시작 시 마스터 검증 이후·디비전 matches 전에 처리한다.

---

## 10. 다음 단계 (실행은 요청 시)

1. 백업 + 기준 집계  
2. 이관 스크립트(멱등 매핑) + §9 순서 실행  
3. public/admin 숫자 ID·새 경로 적용  
4. 구 경로·구 id 파일 제거  

**본 문서는 JSON 구조·변환 정책 설계이다. 실제 데이터·코드·DB는 변경하지 않는다.**
