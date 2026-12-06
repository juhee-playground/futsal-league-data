# 기존 JSON ↔ 목표 DB 매핑 (Phase 1)

> 기준: Audit + [erd-design.md](./erd-design.md) + ID 최종 정책 ([erd-decisions.md](./erd-decisions.md) A절)  
> 이 문서는 **매핑 설계**다. 데이터 변환은 실행하지 않음.

---

## 1. 파일 → 테이블

| 기존 JSON | 목표 테이블 | 변경 | 이유 |
|-----------|-------------|------|------|
| `masters/divisions.json` | `division` | BIGINT PK + `code` UNIQUE | 조인 일관성 + 업무 코드 유지 |
| `seasons/{id}/season.json` (루트) | `season` | BIGINT PK + `code` UNIQUE | 시즌 마스터 |
| `season.json` → `divisions[]` | `season_division` | 배열 → 행 | 정규화 |
| `masters/teams.json` | `team` | `t_*` → BIGINT (임시 매핑) | slug PK 제거, legacy 컬럼 없음 |
| `masters/players.json` | `player` | `pl_NNNN` → BIGINT | pad/접두사 제거 |
| `team_seasons.json` | `team_season` | 복합 문자열 id → BIGINT | FK 명확화 |
| `player_registrations.json` | `player_registration` | 복합 문자열 id → BIGINT | 동일 |
| `division/*/matches.json` | `match` | 파일 분할 → 단일 테이블 | season/division 컬럼 필터 |
| `matches[].goals[]` | `goal` | 임베드 → 1:N 테이블 | 통계·CRUD |
| `matches[].score` | `match.score_home/away` | 객체 → 컬럼 | 정규화 |
| `masters/matches-index.json` | *(불필요)* | DB에선 제거 | SQL WHERE로 대체 |
| `masters/match-id-seq.json` | → `masters/id-sequences.json`의 `match.lastIssued` | 통합 후 **파일 제거** | 기존 카운터 재사용 |
| `masters/id-sequences.json` *(목표)* | JSON 발급 카운터 | team/player/match/goal `lastIssued` | PG 이전 전까지만. DB는 IDENTITY |
| `migrations/match-id-map.json` 등 | **임시** 매핑 산출물 | 컷오버 후 **삭제** | 영구 테이블 아님 |

---

## 2. ID 대응 규칙 (최종)

| 엔티티 | 기존 예 | 목표 PK | 규칙 |
|--------|---------|---------|------|
| division | `fk1` | BIGINT + code=`fk1` | code 영구. 구 문자열은 PK 아님 |
| season | `2025-2026` | BIGINT + code=`2025-2026` | 동일 |
| player | `pl_0086` | **`86`** | 접두사·pad 제거. **숫자 부분 = PK** |
| match | `m_122` | **`122`** | 접두사 제거. **숫자 부분 = PK**. `game_number`는 별도 |
| team | `t_goyang` | 신규 BIGINT | 문자열 → **신규 발급**. 임시 매핑 |
| team_season | `ts_…` | 신규 BIGINT | 재발급 |
| player_registration | `pr_…` | 신규 BIGINT | 재발급 |
| goal | UUID | 신규 BIGINT | UUID 폐기, **신규 발급**. 값 필드만 이전 |

**Match:** `id`(내부·URL PK) ≠ `game_number`(연맹 번호). 스키마상 항상 분리.

**JSON→PostgreSQL:** JSON에 확정된 숫자 PK(Match/Player 유지분 + Team/Goal 신규 발급분)를 DB INSERT 시 **그대로 유지**한다. 이후 신규 행만 IDENTITY.

---

## 2.1 ID 발급·카운터 (JSON 단계)

### 통합 파일

목표 경로: `masters/id-sequences.json`

```json
{
  "team": { "lastIssued": 0 },
  "player": { "lastIssued": 0 },
  "match": { "lastIssued": 208 },
  "goal": { "lastIssued": 0 }
}
```

- **한 파일**에서 `team` / `player` / `match` / `goal`의 `lastIssued`를 통합 관리한다.
- 신규 ID = 해당 키의 `lastIssued + 1` 후 카운터 갱신.
- **삭제된 ID는 재사용하지 않는다.**

### 기존 `match-id-seq.json` → 통합 → 제거

| 단계 | 내용 |
|------|------|
| 현황 | `masters/match-id-seq.json` — `{ "prefix": "m_", "lastIssued": 208 }` |
| 재사용 | `scripts/lib/issue-match-id.mjs` + `match-id.mjs`의 **발급·저장 패턴**을 일반화해 team/player/goal에도 적용 가능 |
| 이전 | `match.lastIssued` ← 기존 `208` (및 prefix 필드 폐기). player는 기존 `pl_*` 숫자 max, team/goal은 일괄 발급 후 max |
| 제거 | `id-sequences.json`이 단일 소스가 되고 발급 스크립트가 통합 파일을 읽으면 **`match-id-seq.json` 삭제** |
| PG 이후 | JSON 카운터 역할 종료. 각 테이블 IDENTITY가 발급. 시퀀스 = `MAX(id)` 이상 |

> 이번 Phase는 **문서만**. `id-sequences.json` 생성·스크립트 변경·`match-id-seq.json` 삭제는 실행하지 않음.

---

## 3. 임시 매핑 수명주기

레거시 문자열 ID는 **영구 DB 컬럼으로 보관하지 않는다.**  
이관·검증·앱 전환 동안에만 임시 매핑을 쓴다.

### 3.1 절차

| 단계 | 내용 | 매핑 상태 |
|------|------|-----------|
| 1 | 기존 ID ↔ 신규 BIGINT 매핑 생성 | 생성 |
| 2 | 데이터 이전 + 모든 FK를 신규 ID로 연결 | 사용 |
| 3 | 건수·관계 검증 | 사용 |
| 4 | 앱을 숫자 ID / 숫자 URL로 전환 | 사용 (리다이렉트 시) |
| 5 | 기존 URL 호환 처리 여부 확인 | 사용 또는 앱 리다이렉트만 |
| 6 | 마이그레이션 검증 완료 | **매핑 제거** |

### 3.2 “레거시 ID가 더 이상 필요 없는 시점” (정의)

다음이 **모두** 만족될 때:

1. DB 내 모든 FK가 신규 BIGINT만 참조한다.  
2. public / admin / sync 스크립트가 레거시 ID를 읽지 않는다.  
3. (선택) 구 URL 리다이렉트가 앱·CDN에 고정되었거나, 호환을 **하지 않기로** 결정했다.  
4. 검증 체크리스트(§5) 통과.

이 시점에 임시 매핑 파일/테이블/시트를 **삭제**한다.  
운영 DB 스키마에는 `legacy_*` 컬럼이 남지 않는다.

### 3.3 임시 매핑 형태 (제안 — 실행은 나중)

이관 작업용으로만, 예:

- `tmp_legacy_map(entity, legacy_key, new_id)`  
- 또는 저장소 `migrations/tmp/*-id-map.json`

**OPTIONAL이지만 영구 스키마가 아님.** CURRENT 9테이블에 포함하지 않음.

---

## 4. 컬럼 매핑 상세

### team

| JSON | DB |
|------|-----|
| id `t_goyang` | → **임시 매핑**으로 BIGINT id. 컬럼으로 보존하지 않음 |
| name | name |
| shortName | short_name |
| status | status |
| (없음) | team_type DEFAULT `professional` |
| color, darkColor | color, dark_color |
| logo, address, location, homepage | 동명 |

### player

| JSON | DB |
|------|-----|
| id `pl_0086` | id `86` (임시 매핑으로 검증 후 매핑 폐기) |
| name | name |
| position | position |

### team_season

| JSON | DB |
|------|-----|
| teamId | team_id (mapped) |
| seasonId | season_id (mapped via code→id) |
| divisionId | division_id (mapped via code→id) |
| name | display_name |
| status | status |

### player_registration

| JSON | DB |
|------|-----|
| playerId | player_id |
| teamId | team_id |
| seasonId | season_id |
| shirtNumber | shirt_number |
| startDate / endDate | start_date / end_date |

### match

| JSON | DB |
|------|-----|
| id `m_122` | id `122` (URL 키). legacy 컬럼 없음 |
| gameNumber | game_number (**PK와 별개**, 연맹 번호) |
| round | round |
| date | match_date |
| time | match_time |
| place | place |
| homeTeamId / awayTeamId | home_team_id / away_team_id |
| status | status |
| youtube_url | youtube_url |
| score.home / score.away | score_home / score_away |
| (경로의 season/division) | season_id / division_id |

### goal

| JSON | DB |
|------|-----|
| id (UUID) | 신규 숫자 id (`id-sequences.goal` 발급). UUID는 이전하지 않음 |
| playerId | player_id |
| teamId | team_id |
| half, minute, isOwnGoal | half, minute, is_own_goal |
| (부모 match) | match_id |

---

## 5. 통합·분리 요약

| 항목 | 조치 |
|------|------|
| 여러 `matches.json` | **통합** → `match` 한 테이블 |
| `goals[]` | **분리** → `goal` |
| `season.divisions[]` | **분리** → `season_division` |
| matches-index | **폐기** (DB) |
| Competition 계열 | **신규 (FUTURE)** — 현재 JSON에 없음 |
| legacy_id 컬럼 | **도입하지 않음** |
| 임시 ID 매핑 | **이관 중만** → 검증 후 제거 |
| `match-id-seq.json` | **통합** → `id-sequences.json` 후 **제거** |
| JSON 숫자 PK | PG로 **동일 ID 유지** 후 IDENTITY |

---

## 6. URL 전환 영향 (매핑 관점)

| 경로 | 변경 | 위험 |
|------|------|------|
| `/matches/m_122` | `/matches/122` | 북마크·외부 공유 링크. Player와 달리 숫자 추출이 직관적 |
| `/players/pl_0086` | `/players/86` | pad 제거 실수(`0086` vs `86`) 검증 필요 |
| `/teams/t_goyang` | `/teams/{n}` | **의미 없는 숫자** → SEO·북마크 깨짐 최대. 리다이렉트 없으면 404 |

기존 URL 호환은 **별도 전환 정책**으로 검토한다 (영구 dual-key 스키마는 쓰지 않음).

---

## 7. 이관 시 검증 (실행은 나중)

- 행 수: match / player / goal 등 Audit 수치와 대조  
- 모든 FK ∈ 부모 PK  
- 임시 매핑: 누락 0, 중복 legacy_key 0  
- 샘플 시즌 FK1 순위·득점왕 스냅샷 일치  
- score vs goals 불일치 건수는 “개선하지 않음” 전제 시 동일 경고 유지  
- 앱 전환 후 레거시 ID 참조 코드/쿼리 0건  
- Match/Player: JSON 숫자 PK = DB PK 샘플 전수(또는 전수) 일치  
- Team/Goal: 임시 매핑 ↔ DB id 일치, `id-sequences` lastIssued ≥ MAX(id)  
- PG IDENTITY 다음 값 > MAX(id)  
- **그 다음** 임시 매핑 삭제 · (JSON 병행 종료 시) 카운터 파일 역할 종료

---

## 8. 롤백

- JSON git 태그 / `backups/` 유지가 원본  
- DB는 스키마 drop 또는 마이그레이션 down  
- 앱은 숫자 URL 배포 전으로 되돌리기  
- 임시 매핑이 남아 있으면 재이관에 재사용 가능 (삭제 전)
