# 데이터 구조 재설계 — Audit 보고서

> futsal-league-data · 읽기 전용 조사 · 코드/JSON 변경 없음  
> Source: `data/**`, `scripts/**`, public 소비처(읽기)

**이번 단계 범위:** Audit만. ID 발급·마이그레이션·파일 수정 없음.  
목표는 prefix/zero-padding만 조금 고치는 게 아니라, JSON을 RDB처럼 단순·일관되게 관리할 모델을 제안하는 것.

---

## 요약 수치

| 항목 | 값 |
|------|-----|
| 경기 (전역 고유) | 208 |
| 선수 | 445 (`pl_0001`…`pl_0445`, gap 0) |
| 팀 | 21 (`t_*` slug) |
| 골 | 805 (전부 UUID `id`) |

---

## 1. 현재 데이터 구조

JSON 파일을 테이블처럼 쓰고, matches만 시즌·디비전별로 물리 분할.

| 역할 | 경로 | 행 수(대략) | PK 형태 |
|------|------|-------------|---------|
| 디비전 | `masters/divisions.json` | 3 | `fk1` \| `fk2` \| `wk` |
| 팀 | `masters/teams.json` | 21 | `t_goyang` |
| 선수 | `masters/players.json` | 445 | `pl_0001` |
| 시즌 메타 | `seasons/{id}/season.json` | 2 시즌 | `2025-2026` |
| 시즌 참가 | `seasons/{id}/team_seasons.json` | 19 / 13 | `ts_2025-2026_*` |
| 등록·이적 | `seasons/{id}/player_registrations.json` | 401 / 170 | `pr_pl_*_…` |
| 경기+골 | `seasons/{id}/division/{div}/matches.json` | 208 | `m_1`…`m_208` |
| 경기 위치 인덱스 | `masters/matches-index.json` | 208 | id → season+division |
| 경기 ID 시퀀스 | `masters/match-id-seq.json` | 1 | `lastIssued: 208` |
| 구 ID 매핑 | `migrations/match-id-map.json` | 208 | oldId → newId |

### 경기 레코드 필드 (확인됨)

`id`, `gameNumber`, `round`, `date`, `time`, `place`, `homeTeamId`, `awayTeamId`, `status`, `youtube_url`, `goals[]`, `score`

`gameNumber`는 futsal.or.kr 수집용이며 match `id`와 분리됨 (권장 방향과 일치).

---

## 2. 현재 ID 체계의 문제점

같은 “PK”인데 형식이 전부 다름 → RDB로 옮길 때 매핑·인지 비용이 큼.

| 엔티티 | 현재 | 이슈 |
|--------|------|------|
| match | `m_1` | 접두사 |
| player | `pl_0086` | 접두사 + zero-pad |
| team | `t_goyang` | slug (숫자 아님) |
| season | `2025-2026` | 자연키 문자열 |
| division | `fk1` | 코드 문자열 |
| goal | UUID | 중첩인데도 독립 UUID |
| registration | `pr_pl_…` | 복합 문자열 |

### 이미 나아진 점 / 남은 점

- 경기는 전역 순차 ID로 정리됨. 예전 `m_fk2_01` / `m_01` 혼재는 map으로만 남음.
- 선수 숫자는 1…445 연속(gap 0) → 접두사만 떼면 정수 PK로 바로 가능.
- 팀은 slug라 정수 변환 시 별도 매핑 필요.
- 골 UUID는 public UI가 `goal.id`로 링크하지 않음 (highlight는 `playerId`+`half`+`minute`). 종속 값으로 보기 가능.

---

## 3. 엔티티 관계도

| 부모 | 관계 | 자식 / FK | 비고 |
|------|------|-----------|------|
| divisions | 1:N | team_seasons.divisionId, matches 경로 | 코드 PK |
| seasons | 1:N | team_seasons, registrations, matches 폴더 | 문자열 PK |
| teams | 1:N | team_seasons.teamId, matches.*TeamId, goals.teamId | slug |
| players | 1:N | registrations.playerId, goals.playerId | pl_* |
| team_seasons | N:1 | team + season + division | 시즌 구단명·승강 |
| registrations | N:1 | player + team + season | 이적=endDate+새 row |
| matches | 1:N 임베드 | goals[] | 파일은 season/div 분할 |
| goals | N:1 | playerId, teamId (자책 시 득점팀) | match 종속 |

**정규화 메모:** 팀 표시명은 `masters.teams.name`과 `team_seasons.name` 이중. 시즌 중 구단명 변경을 위해 `team_seasons.name` 유지는 의도된 중복. 선수 소속 원천은 masters가 아니라 registrations.

---

## 4. 권장 목표 데이터 모델

JSON은 파일 테이블로 두되, PK는 엔티티별 정수. 접두사/zero-pad 제거.  
시즌·디비전은 소수·의미 있는 코드라 자연키 유지 가능.

| 테이블(파일) | PK | FK | ID 발급 | 비고 |
|--------------|----|----|---------|------|
| divisions | `id: "fk1"` | — | 고정 코드 | 정수 강제 불필요 |
| seasons | `id: "2026-2027"` | — | 고정 문자열 | 또는 정수+code. 현 구조 유지 권장 |
| teams | `id: number` | — | teams-seq | slug는 선택 필드 (필수 아님) |
| players | `id: number` | — | players-seq | `pl_0086` → `86` 매핑 가능 |
| team_seasons | `id: number` | teamId, seasonId, divisionId | seq | 복합 문자열 pk 폐기 |
| player_registrations | `id: number` | playerId, teamId, seasonId | seq | 이적 이력 row |
| matches | `id: number` | seasonId, divisionId, home/awayTeamId | match-id-seq (숫자만) | `m_122` → `122` |
| goals (임베드) | 없음 (권장) | playerId, teamId | — | 배열 순서+half/minute로 구분 |

### 목표 goals 예시

```json
{
  "playerId": 86,
  "teamId": 12,
  "half": 1,
  "minute": 2,
  "isOwnGoal": false
}
```

득점 집계는 현 public과 동일하게 `goals[]` 스캔으로 가능. 자책골은 `teamId`=득점팀, `isOwnGoal=true` 유지.

### 파일 분리

현 분할 `seasons/{season}/division/{div}/matches.json` 유지 권장.  
단일 matches.json도 가능하나 충돌·리뷰 단위가 커짐. 분할 유지 시 위치 인덱스는 계속 필요.

---

## 5. 인덱스·매핑 유지/제거 판단

| 구조 | 역할 | 판단 | 이유 |
|------|------|------|------|
| matches-index.json | 조회 인덱스 | **유지** | 파일이 season/div로 쪼개짐. public `fetchMatchById` 사용 |
| match-id-seq.json | 발급 카운터 | **유지(단순화)** | prefix 필드 제거, lastIssued만. 값은 정수 PK와 동일 |
| match-id-map.json | URL/구ID 호환 | **전환기 유지** | old `m_fk2_*`/`m_0N` → `m_N`. 북마크 정책 확정 전 삭제 금지 |
| goal UUID | 데이터 식별 | **제거 후보** | 앱이 goal.id 미사용. validation만 의존 |
| players/teams prefix | 타입 태그 | **제거 목표** | 정수 PK + 필드 위치로 타입 구분 |

---

## 6. 기존 기능 영향 범위

| 영역 | 영향 | 상세 |
|------|------|------|
| 경기 상세 URL | 높음 | `/matches/m_122` → `/matches/122` (또는 리다이렉트) |
| matches-index 소비자 | 높음 | public `leagueApi.fetchMatchById` + `isGlobalMatchId` |
| 선수/팀 URL | 높음 | `/players/pl_0086`, `/teams/t_*` |
| 득점/순위 집계 | 중간 | playerId/teamId 조인키 변경. 로직 자체는 동일 |
| sync-matches 크롤 | 중간 | pl_* 생성·매핑, goal UUID 발급 코드 수정 |
| validate-all | 중간 | pl_* / m_* / goal.id 필수 검사 전면 개정 |
| Admin GitHub 커밋 | 미확인(상세) | 새 숫자 id 계약 필요 |

**URL 호환:** match-id-map은 구 디비전 로컬 ID 호환용. 숫자 PK로 한 번 더 바꾸면 매핑을 2단(old → m_N → number) 또는 최종 number로 재작성. 삭제 전 public 리다이렉트 정책 결정 필요.

---

## 7. 마이그레이션 단계별 계획 (제안)

| 단계 | 내용 | 산출물 |
|------|------|--------|
| 0. 동결 | 스키마 변경 전 Audit 합의, URL 정책 결정 | 이 보고서 + 결정 로그 |
| 1. 매핑 생성 | player: pl_NNNN→N, team: t_*→1..21, match: m_N→N | migrations/*-id-map.json |
| 2. 데이터 변환 | 모든 FK 일괄 치환, registration/team_season PK 정수화, goal.id 제거 | 새 JSON 트리 (또는 in-place + 백업) |
| 3. 보조 구조 | matches-index 키를 숫자로, seq에서 prefix 제거 | index + seq |
| 4. 스크립트/검증 | sync-matches, validate-all, issue-match-id 개정 | CI green |
| 5. 소비자 | public(및 admin) 파서·URL·리다이렉트 | 배포 순서: data→public |
| 6. 정리 | 레거시 map 보관 기간 후 폐기 | 문서/TODO 갱신 |

### 기존 ID → 신규 대응 (초안)

| 엔티티 | 예: 현재 | 예: 목표 | 변환 |
|--------|----------|----------|------|
| match | `m_122` | `122` | 접두사 제거 (값 동일) |
| player | `pl_0086` | `86` | 접두사+pad 제거 |
| team | `t_goyang` | `7` (예시) | 발급표로 매핑 |
| goal | uuid | (필드 삭제) | 임베드만 |
| season/division | 문자열 | 문자열 유지 | 변경 없음 권장 |

---

## 8. 위험 및 검증

### 위험

- 외부 북마크/공유 링크 404
- 크롤·admin 동시 쓰기 시 시퀀스 충돌 (파일 기반)
- 팀 slug→int 매핑 실수 시 전 경기 FK 오염
- goal.id 제거 후 동분 다중 골 구분 모호 → 배열 인덱스 또는 `(playerId,half,minute,seq)` 검토

### 검증

- 경기/골/등록 행 수 불변 (208 / 805 / …)
- 모든 FK ∈ 부모 PK
- score vs goals 경고 건수 회귀 없음
- matches-index 전 id resolve 성공
- 시즌·디비전별 순위/득점 TOP N 스냅샷 비교
- 백업 디렉터리로 롤백 (git + backups/)

---

## 결론

지금은 “RDB 흉내”를 내지만 ID 문법이 엔티티마다 달라 복잡도가 큼.  
경기는 이미 전역 수열이라 정수 PK로 가장 싸게 수렴 가능. 선수·팀은 접두사 제거(+팀 매핑)가 본게임. 골 UUID는 앱 미사용이라 제거 후보.

- **유지:** 파일 분할 + matches-index + 숫자 시퀀스  
- **전환기 유지:** match-id-map  
- **목표 제거:** `pl_` / `t_` / `m_` 접두사, goal UUID, 복합 문자열 PK  

**다음 액션 (아직 실행 안 함):** URL 호환 정책 결정 → 매핑 스펙 확정 → 마이그레이션 스크립트 설계.
