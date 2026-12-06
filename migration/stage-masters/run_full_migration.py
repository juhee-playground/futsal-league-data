#!/usr/bin/env python3
"""Full JSON migration into migration/stage-masters/. Does not modify data/ or backups/."""

from __future__ import annotations

import json
import sys
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "data"
STAGE = Path(__file__).resolve().parent
MASTERS = STAGE / "masters"
MAPS = STAGE / "maps"
SEASONS_OUT = STAGE / "seasons"
REPORTS = STAGE / "reports"
BASELINE = ROOT / "backups/json-pre-migration-20261128-204021/baseline-reports"

NOW = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
AUDIT = {
    "createdAt": NOW,
    "createdBy": None,
    "updatedAt": NOW,
    "updatedBy": None,
}

errors: list[str] = []
warnings: list[dict] = []
auto_fixes: list[str] = []
accepted_master_warnings: list[str] = []
completed_divisions: list[str] = []


def load(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def dump(path: Path, data) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def load_map(name: str) -> dict[str, int]:
    path = MAPS / f"{name}-id-map.json"
    if not path.exists():
        return {}
    rows = load(path)
    return {r["legacyId"]: r["id"] for r in rows}


def save_map(name: str, mapping: dict[str, int]) -> None:
    rows = [{"legacyId": k, "id": mapping[k]} for k in sorted(mapping.keys())]
    dump(MAPS / f"{name}-id-map.json", rows)
    dump(MAPS / f"{name}-id-map.object.json", mapping)


def is_pos_int(value) -> bool:
    return isinstance(value, int) and not isinstance(value, bool) and value > 0


class Issuer:
    def __init__(self, last_issued: int = 0, used: set[int] | None = None):
        self.last = last_issued
        self.used = set(used or [])

    def claim(self, new_id: int) -> int:
        if not is_pos_int(new_id):
            raise ValueError(f"invalid id {new_id}")
        if new_id in self.used:
            raise ValueError(f"duplicate id {new_id}")
        self.used.add(new_id)
        self.last = max(self.last, new_id)
        return new_id

    def next_id(self) -> int:
        candidate = self.last + 1
        while candidate in self.used:
            candidate += 1
        return self.claim(candidate)


def fail(message: str) -> None:
    errors.append(message)
    raise RuntimeError(message)


def warn(kind: str, message: str, **extra) -> None:
    warnings.append({"kind": kind, "message": message, **extra})


def sync_players_from_source() -> list[str]:
    """Append any players present in data/ but missing from stage masters/maps."""
    src_players = load(SRC / "masters" / "players.json")
    stage_players = load(MASTERS / "players.json")
    player_map = load_map("player")
    used_ids = {p["id"] for p in stage_players}
    added: list[str] = []

    for src in src_players:
        legacy = src["id"]
        if legacy in player_map:
            continue
        new_id = max(used_ids) + 1 if used_ids else 1
        while new_id in used_ids:
            new_id += 1
        used_ids.add(new_id)
        player_map[legacy] = new_id
        stage_players.append(
            {
                "id": new_id,
                "name": src["name"],
                "position": src.get("position"),
                "status": src.get("status") or "ACTIVE",
                "profileImage": src.get("profileImage") or src.get("image"),
                **AUDIT,
            }
        )
        added.append(f"{legacy}->{new_id}:{src['name']}")
        auto_fixes.append(f"synced player {legacy} -> id={new_id} ({src['name']})")

    if added:
        dump(MASTERS / "players.json", stage_players)
        save_map("player", player_map)
        seq = load(MASTERS / "id-sequences.json")
        seq["player"] = {"lastIssued": max(used_ids)}
        dump(MASTERS / "id-sequences.json", seq)
    return added


def source_entity_counts() -> dict[str, int]:
    players = load(SRC / "masters" / "players.json")
    teams = load(SRC / "masters" / "teams.json")
    match_count = 0
    goal_count = 0
    reg_count = 0
    team_season_count = 0
    season_division_count = 0
    for season_dir in sorted((SRC / "seasons").iterdir()):
        if not season_dir.is_dir():
            continue
        season_json = load(season_dir / "season.json")
        season_division_count += len(season_json.get("divisions") or [])
        team_season_count += len(load(season_dir / "team_seasons.json"))
        reg_count += len(load(season_dir / "player_registrations.json"))
        for path in sorted((season_dir / "division").glob("*/matches.json")):
            rows = load(path)
            match_count += len(rows)
            goal_count += sum(len(m.get("goals") or []) for m in rows)
    return {
        "Division": 3,
        "Season": 2,
        "Team": len(teams),
        "Player": len(players),
        "Match": match_count,
        "Goal": goal_count,
        "TeamSeason": team_season_count,
        "PlayerRegistration": reg_count,
        "SeasonDivision": season_division_count,
    }


def build_source_match_baseline() -> dict[str, dict]:
    """Ground-truth match rows from current data/ (post-correction)."""
    by_legacy: dict[str, dict] = {}
    for season_dir in sorted((SRC / "seasons").iterdir()):
        if not season_dir.is_dir():
            continue
        season_code = season_dir.name
        for path in sorted((season_dir / "division").glob("*/matches.json")):
            division = path.parent.name
            for match in load(path):
                score = match.get("score") or {}
                by_legacy[match["id"]] = {
                    "matchId": match["id"],
                    "season": season_code,
                    "division": division,
                    "homeTeam": match["homeTeamId"],
                    "awayTeam": match["awayTeamId"],
                    "matchDate": match.get("date"),
                    "homeScore": score.get("home"),
                    "awayScore": score.get("away"),
                    "goalCount": len(match.get("goals") or []),
                    "resultType": match.get("resultType") or "regular",
                    "forfeitReason": match.get("forfeitReason"),
                }
    return by_legacy


def review_master_warnings() -> None:
    """Accept schema-default fills that do not alter original factual fields."""
    seasons = load(MASTERS / "seasons.json")
    teams = load(MASTERS / "teams.json")
    for season in seasons:
        if season["status"] in {"finished", "active", "draft"}:
            accepted_master_warnings.append(
                f"season {season['code']}: status={season['status']} (schema default; no source field)"
            )
        else:
            fail(f"unexpected season status {season['status']}")
    for team in teams:
        if team["teamType"] != "professional":
            fail(f"team {team['id']} teamType is not professional; needs human review")
        accepted_master_warnings.append(
            f"team id={team['id']} name={team['name']}: teamType=professional (schema default)"
        )
    # Final master validation
    for name, path in [
        ("division", MASTERS / "divisions.json"),
        ("season", MASTERS / "seasons.json"),
        ("team", MASTERS / "teams.json"),
        ("player", MASTERS / "players.json"),
    ]:
        rows = load(path)
        ids = [r["id"] for r in rows]
        if len(ids) != len(set(ids)):
            fail(f"master {name}: duplicate ids")
        if not all(is_pos_int(i) for i in ids):
            fail(f"master {name}: non-numeric ids")
    source_counts = source_entity_counts()
    if len(load(MASTERS / "divisions.json")) != source_counts["Division"]:
        fail("master division count mismatch vs source data/")
    if len(load(MASTERS / "seasons.json")) != source_counts["Season"]:
        fail("master season count mismatch vs source data/")
    if len(load(MASTERS / "teams.json")) != source_counts["Team"]:
        fail("master team count mismatch vs source data/")
    if len(load(MASTERS / "players.json")) != source_counts["Player"]:
        fail("master player count mismatch vs source data/")

def convert_season_shared(season_code: str, maps: dict, seq: dict, issuers: dict) -> None:
    src_season = load(SRC / "seasons" / season_code / "season.json")
    season_id = maps["season"][season_code]
    out_dir = SEASONS_OUT / season_code

    # season-divisions
    sd_map = load_map(f"seasonDivision-{season_code}")
    out_sd = []
    for item in src_season.get("divisions") or []:
        legacy = f"{season_code}:{item['divisionId']}"
        if legacy in sd_map:
            new_id = sd_map[legacy]
            if new_id not in issuers["seasonDivision"].used:
                issuers["seasonDivision"].claim(new_id)
        else:
            new_id = issuers["seasonDivision"].next_id()
            sd_map[legacy] = new_id
            auto_fixes.append(f"issued seasonDivision id={new_id} for {legacy}")
        point = item.get("pointRule") or {}
        out_sd.append(
            {
                "id": new_id,
                "seasonId": season_id,
                "divisionId": maps["division"][item["divisionId"]],
                "name": item["name"],
                "startDate": item.get("startDate"),
                "endDate": item.get("endDate"),
                "rounds": item.get("rounds"),
                "pointsWin": point.get("win", 3),
                "pointsDraw": point.get("draw", 1),
                "pointsLoss": point.get("loss", 0),
                "forfeitScoreWinner": 3,
                "forfeitScoreLoser": 0,
                **AUDIT,
            }
        )
    save_map(f"seasonDivision-{season_code}", sd_map)
    dump(out_dir / "season-divisions.json", out_sd)

    # team-seasons
    src_ts = load(SRC / "seasons" / season_code / "team_seasons.json")
    ts_map = load_map(f"teamSeason-{season_code}")
    out_ts = []
    for item in src_ts:
        legacy = item["id"]
        if legacy in ts_map:
            new_id = ts_map[legacy]
            if new_id not in issuers["teamSeason"].used:
                issuers["teamSeason"].claim(new_id)
        else:
            new_id = issuers["teamSeason"].next_id()
            ts_map[legacy] = new_id
        team_legacy = item["teamId"]
        div_legacy = item["divisionId"]
        if team_legacy not in maps["team"]:
            fail(f"unknown teamId {team_legacy} in team_seasons {legacy}")
        if div_legacy not in maps["division"]:
            fail(f"unknown divisionId {div_legacy} in team_seasons {legacy}")
        out_ts.append(
            {
                "id": new_id,
                "teamId": maps["team"][team_legacy],
                "seasonId": maps["season"][item["seasonId"]],
                "divisionId": maps["division"][div_legacy],
                "displayName": item["name"],
                "logo": item.get("logo"),
                "status": item.get("status") or "ACTIVE",
                **AUDIT,
            }
        )
    # unique (teamId, seasonId)
    pairs = [(r["teamId"], r["seasonId"]) for r in out_ts]
    if len(pairs) != len(set(pairs)):
        fail(f"{season_code}: duplicate team_season (teamId, seasonId)")
    save_map(f"teamSeason-{season_code}", ts_map)
    dump(out_dir / "team-seasons.json", out_ts)

    # player-registrations
    src_pr = load(SRC / "seasons" / season_code / "player_registrations.json")
    pr_map = load_map(f"playerRegistration-{season_code}")
    out_pr = []
    for item in src_pr:
        legacy = item["id"]
        if legacy in pr_map:
            new_id = pr_map[legacy]
            if new_id not in issuers["playerRegistration"].used:
                issuers["playerRegistration"].claim(new_id)
        else:
            new_id = issuers["playerRegistration"].next_id()
            pr_map[legacy] = new_id
        for key, table in [("playerId", "player"), ("teamId", "team")]:
            if item[key] not in maps[table]:
                fail(f"unknown {key}={item[key]} in registration {legacy}")
        out_pr.append(
            {
                "id": new_id,
                "playerId": maps["player"][item["playerId"]],
                "teamId": maps["team"][item["teamId"]],
                "seasonId": maps["season"][item["seasonId"]],
                "shirtNumber": item.get("shirtNumber"),
                "startDate": item["startDate"],
                "endDate": item.get("endDate"),
                **AUDIT,
            }
        )
    # overlap check same player
    by_player: dict[int, list] = defaultdict(list)
    for row in out_pr:
        by_player[row["playerId"]].append(row)

    def overlaps(a, b) -> bool:
        a_end = a["endDate"] or "9999-12-31"
        b_end = b["endDate"] or "9999-12-31"
        return a["startDate"] <= b_end and b["startDate"] <= a_end

    for player_id, rows in by_player.items():
        for i, left in enumerate(rows):
            for right in rows[i + 1 :]:
                if overlaps(left, right):
                    fail(f"{season_code}: overlapping registrations for playerId={player_id}")

    save_map(f"playerRegistration-{season_code}", pr_map)
    dump(out_dir / "player-registrations.json", out_pr)

    # validate shared counts vs source
    if len(out_sd) != len(src_season.get("divisions") or []):
        fail(f"{season_code}: season-division count mismatch")
    if len(out_ts) != len(src_ts):
        fail(f"{season_code}: team-season count mismatch")
    if len(out_pr) != len(src_pr):
        fail(f"{season_code}: player-registration count mismatch")


def convert_division(
    season_code: str,
    division_code: str,
    maps: dict,
    issuers: dict,
) -> None:
    src_path = SRC / "seasons" / season_code / "division" / division_code / "matches.json"
    if not src_path.exists():
        fail(f"missing source matches {src_path}")
    src_matches = load(src_path)
    season_id = maps["season"][season_code]
    division_id = maps["division"][division_code]
    out_dir = SEASONS_OUT / season_code
    matches_path = out_dir / "matches.json"
    goals_path = out_dir / "goals.json"
    existing_matches = load(matches_path) if matches_path.exists() else []
    existing_goals = load(goals_path) if goals_path.exists() else []

    # remove previous rows for this division (idempotent re-run of same division)
    existing_matches = [m for m in existing_matches if m["divisionId"] != division_id]
    keep_match_ids = {m["id"] for m in existing_matches}
    existing_goals = [g for g in existing_goals if g["matchId"] in keep_match_ids]

    match_map = load_map("match")
    goal_map = load_map("goal")

    new_matches = []
    new_goals = []
    for match in src_matches:
        legacy_match = match["id"]
        if isinstance(legacy_match, str) and legacy_match.startswith("m_"):
            numeric = int(legacy_match.removeprefix("m_"))
        else:
            numeric = int(legacy_match)
        if legacy_match in match_map:
            if match_map[legacy_match] != numeric:
                fail(f"match map conflict {legacy_match}")
            match_id = match_map[legacy_match]
            if match_id not in issuers["match"].used:
                issuers["match"].claim(match_id)
        else:
            match_id = issuers["match"].claim(numeric)
            match_map[legacy_match] = match_id

        home_legacy = match["homeTeamId"]
        away_legacy = match["awayTeamId"]
        if home_legacy not in maps["team"] or away_legacy not in maps["team"]:
            fail(f"match {legacy_match}: unknown team FK")
        home_id = maps["team"][home_legacy]
        away_id = maps["team"][away_legacy]
        if home_id == away_id:
            fail(f"match {legacy_match}: home==away")

        score = match.get("score") or {}
        score_home = score.get("home")
        score_away = score.get("away")
        goals = match.get("goals") or []

        # defaults (schema required)
        result_type = match.get("resultType") or "regular"
        if "resultType" not in match:
            auto_fixes.append(f"match {legacy_match}: resultType defaulted to regular")
        went = bool(match.get("wentToPenalties", False))
        if "wentToPenalties" not in match:
            auto_fixes.append(f"match {legacy_match}: wentToPenalties defaulted to false")

        new_matches.append(
            {
                "id": match_id,
                "seasonId": season_id,
                "divisionId": division_id,
                "gameNumber": match.get("gameNumber"),
                "round": match.get("round"),
                "matchDate": match.get("date"),
                "matchTime": match.get("time"),
                "place": match.get("place"),
                "homeTeamId": home_id,
                "awayTeamId": away_id,
                "status": match.get("status") or "SCHEDULED",
                "resultType": result_type,
                "forfeitReason": match.get("forfeitReason"),
                "scoreHome": score_home,
                "scoreAway": score_away,
                "wentToPenalties": went,
                "penaltyHome": match.get("penaltyHome"),
                "penaltyAway": match.get("penaltyAway"),
                "youtubeUrl": match.get("youtubeUrl", match.get("youtube_url")),
                **AUDIT,
            }
        )

        # Score credit uses goal.teamId as-is (득점 인정 팀).
        # isOwnGoal is metadata only — never invert team credit for own goals.
        credited_home = 0
        credited_away = 0
        for goal in goals:
            legacy_goal = goal["id"]
            if legacy_goal in goal_map:
                goal_id = goal_map[legacy_goal]
                if goal_id not in issuers["goal"].used:
                    issuers["goal"].claim(goal_id)
            else:
                goal_id = issuers["goal"].next_id()
                goal_map[legacy_goal] = goal_id

            team_legacy = goal["teamId"]
            if team_legacy not in maps["team"]:
                fail(f"goal {legacy_goal}: unknown teamId {team_legacy}")
            team_id = maps["team"][team_legacy]
            player_legacy = goal.get("playerId")
            if player_legacy in (None, ""):
                player_id = None
            else:
                if player_legacy not in maps["player"]:
                    fail(f"goal {legacy_goal}: unknown playerId {player_legacy}")
                player_id = maps["player"][player_legacy]

            if team_id == home_id:
                credited_home += 1
            elif team_id == away_id:
                credited_away += 1
            else:
                fail(f"goal {legacy_goal}: teamId not in match teams")

            new_goals.append(
                {
                    "id": goal_id,
                    "matchId": match_id,
                    "playerId": player_id,
                    "teamId": team_id,
                    "half": goal.get("half"),
                    "minute": goal.get("minute"),
                    "isOwnGoal": bool(goal.get("isOwnGoal", False)),
                    **AUDIT,
                }
            )

        if (
            result_type != "forfeit"
            and score_home is not None
            and score_away is not None
            and (credited_home != score_home or credited_away != score_away)
        ):
            warn(
                "score_goal_mismatch",
                "official score != credited goal totals",
                matchId=match_id,
                legacyMatchId=legacy_match,
                season=season_code,
                division=division_code,
                scoreHome=score_home,
                scoreAway=score_away,
                goalCreditedHome=credited_home,
                goalCreditedAway=credited_away,
                goalCount=len(goals),
            )

    merged_matches = existing_matches + new_matches
    merged_goals = existing_goals + new_goals
    # uniqueness
    if len({m["id"] for m in merged_matches}) != len(merged_matches):
        fail(f"{season_code}/{division_code}: duplicate match ids after merge")
    if len({g["id"] for g in merged_goals}) != len(merged_goals):
        fail(f"{season_code}/{division_code}: duplicate goal ids after merge")

    dump(matches_path, merged_matches)
    dump(goals_path, merged_goals)
    save_map("match", match_map)
    save_map("goal", goal_map)

    if len(new_matches) != len(src_matches):
        fail(f"{season_code}/{division_code}: match count mismatch")
    src_goal_count = sum(len(m.get("goals") or []) for m in src_matches)
    if len(new_goals) != src_goal_count:
        fail(f"{season_code}/{division_code}: goal count mismatch")

    completed_divisions.append(f"{season_code}/{division_code}")


def validate_season(season_code: str, maps: dict) -> dict:
    out_dir = SEASONS_OUT / season_code
    matches = load(out_dir / "matches.json")
    goals = load(out_dir / "goals.json")
    team_ids = {t["id"] for t in load(MASTERS / "teams.json")}
    player_ids = {p["id"] for p in load(MASTERS / "players.json")}
    season_id = maps["season"][season_code]

    src_match_count = 0
    src_goal_count = 0
    for path in sorted((SRC / "seasons" / season_code / "division").glob("*/matches.json")):
        rows = load(path)
        src_match_count += len(rows)
        src_goal_count += sum(len(m.get("goals") or []) for m in rows)

    if len(matches) != src_match_count:
        fail(f"{season_code}: season match count {len(matches)} != source {src_match_count}")
    if len(goals) != src_goal_count:
        fail(f"{season_code}: season goal count {len(goals)} != source {src_goal_count}")

    for match in matches:
        if match["seasonId"] != season_id:
            fail(f"{season_code}: match seasonId mismatch {match['id']}")
        if match["homeTeamId"] not in team_ids or match["awayTeamId"] not in team_ids:
            fail(f"{season_code}: match FK team missing {match['id']}")
        if match["homeTeamId"] == match["awayTeamId"]:
            fail(f"{season_code}: home==away {match['id']}")
    for goal in goals:
        if goal["teamId"] not in team_ids:
            fail(f"{season_code}: goal team FK missing {goal['id']}")
        if goal["playerId"] is not None and goal["playerId"] not in player_ids:
            fail(f"{season_code}: goal player FK missing {goal['id']}")
        if goal["matchId"] not in {m["id"] for m in matches}:
            fail(f"{season_code}: goal match FK missing {goal['id']}")

    return {
        "season": season_code,
        "matches": len(matches),
        "goals": len(goals),
        "teamSeasons": len(load(out_dir / "team-seasons.json")),
        "playerRegistrations": len(load(out_dir / "player-registrations.json")),
        "seasonDivisions": len(load(out_dir / "season-divisions.json")),
    }


def final_validate(maps: dict, season_stats: list[dict]) -> dict:
    source_counts = source_entity_counts()
    all_matches = []
    all_goals = []
    for season_code in sorted(maps["season"].keys()):
        all_matches.extend(load(SEASONS_OUT / season_code / "matches.json"))
        all_goals.extend(load(SEASONS_OUT / season_code / "goals.json"))
    if len(all_matches) != source_counts["Match"]:
        fail(f"final match count {len(all_matches)} != source {source_counts['Match']}")
    if len(all_goals) != source_counts["Goal"]:
        fail(f"final goal count {len(all_goals)} != source {source_counts['Goal']}")
    if len({m["id"] for m in all_matches}) != len(all_matches):
        fail("final duplicate match ids")
    if len({g["id"] for g in all_goals}) != len(all_goals):
        fail("final duplicate goal ids")

    # compare against current source data/ (post-correction ground truth)
    by_legacy = build_source_match_baseline()
    match_map = load_map("match")
    reverse = {v: k for k, v in match_map.items()}
    goals_by_match: dict[int, int] = defaultdict(int)
    for goal in all_goals:
        goals_by_match[goal["matchId"]] += 1
    compare_errors = 0
    for match in all_matches:
        legacy = reverse.get(match["id"])
        base = by_legacy.get(legacy)
        if not base:
            fail(f"missing source match for id={match['id']} legacy={legacy}")
        if base["matchDate"] != match["matchDate"]:
            fail(f"date mismatch {legacy}")
        if maps["team"][base["homeTeam"]] != match["homeTeamId"]:
            fail(f"home team mismatch {legacy}")
        if maps["team"][base["awayTeam"]] != match["awayTeamId"]:
            fail(f"away team mismatch {legacy}")
        if base["homeScore"] != match["scoreHome"] or base["awayScore"] != match["scoreAway"]:
            fail(f"score mismatch {legacy}")
        if goals_by_match.get(match["id"], 0) != base["goalCount"]:
            fail(
                f"goalCount mismatch {legacy}: "
                f"{goals_by_match.get(match['id'], 0)} vs {base['goalCount']}"
            )
        if match.get("resultType") != base["resultType"]:
            fail(f"resultType mismatch {legacy}")
    return {
        "matchCount": len(all_matches),
        "goalCount": len(all_goals),
        "compareErrors": compare_errors,
        "seasonStats": season_stats,
        "sourceCounts": source_counts,
    }


def persist_sequences(issuers: dict) -> dict:
    player_last = max((p["id"] for p in load(MASTERS / "players.json")), default=0)
    seq = {
        "division": {"lastIssued": 3},
        "season": {"lastIssued": 2},
        "seasonDivision": {"lastIssued": issuers["seasonDivision"].last},
        "team": {"lastIssued": 21},
        "player": {"lastIssued": player_last},
        "teamSeason": {"lastIssued": issuers["teamSeason"].last},
        "playerRegistration": {"lastIssued": issuers["playerRegistration"].last},
        "match": {"lastIssued": issuers["match"].last},
        "goal": {"lastIssued": issuers["goal"].last},
    }
    dump(MASTERS / "id-sequences.json", seq)
    return seq


def main() -> int:
    REPORTS.mkdir(parents=True, exist_ok=True)
    try:
        prev_counts = {
            "Division": len(load(MASTERS / "divisions.json")),
            "Season": len(load(MASTERS / "seasons.json")),
            "Team": len(load(MASTERS / "teams.json")),
            "Player": len(load(MASTERS / "players.json")),
            "Match": sum(
                len(load(p))
                for p in SEASONS_OUT.glob("*/matches.json")
                if p.exists()
            ),
            "Goal": sum(
                len(load(p))
                for p in SEASONS_OUT.glob("*/goals.json")
                if p.exists()
            ),
        }
        synced_players = sync_players_from_source()
        review_master_warnings()

        maps = {
            "division": load_map("division"),
            "season": load_map("season"),
            "team": load_map("team"),
            "player": load_map("player"),
        }
        for required in ("division", "season", "team", "player"):
            if not maps[required]:
                fail(f"missing master map {required}")

        seq_existing = load(MASTERS / "id-sequences.json")
        match_map = load_map("match")
        goal_map = load_map("goal")
        issuers = {
            "seasonDivision": Issuer(),
            "teamSeason": Issuer(),
            "playerRegistration": Issuer(),
            "match": Issuer(used=set(match_map.values())),
            "goal": Issuer(used=set(goal_map.values())),
        }
        if match_map:
            issuers["match"].last = max(match_map.values())
        if goal_map:
            issuers["goal"].last = max(goal_map.values())

        def seed_issuer(issuer: Issuer, pattern: str) -> None:
            for path in MAPS.glob(pattern):
                if path.name.endswith(".object.json"):
                    continue
                for row in load(path):
                    if row["id"] not in issuer.used:
                        issuer.claim(row["id"])

        seed_issuer(issuers["seasonDivision"], "seasonDivision-*-id-map.json")
        seed_issuer(issuers["teamSeason"], "teamSeason-*-id-map.json")
        seed_issuer(issuers["playerRegistration"], "playerRegistration-*-id-map.json")

        season_order = ["2025-2026", "2026-2027"]
        season_stats = []
        for season_code in season_order:
            convert_season_shared(season_code, maps, seq_existing, issuers)
            division_dir = SRC / "seasons" / season_code / "division"
            divisions = sorted(p.name for p in division_dir.iterdir() if p.is_dir())
            for division_code in divisions:
                convert_division(season_code, division_code, maps, issuers)
            season_stats.append(validate_season(season_code, maps))
            persist_sequences(issuers)

        final = final_validate(maps, season_stats)
        seq = persist_sequences(issuers)

        report = {
            "status": "PASSED",
            "timestampUtc": NOW,
            "groundTruth": "data/ (post-correction)",
            "completedDivisions": completed_divisions,
            "seasonStats": season_stats,
            "final": final,
            "idSequences": seq,
            "syncedPlayers": synced_players,
            "counts": {
                "Division": {
                    "before": prev_counts["Division"],
                    "after": len(load(MASTERS / "divisions.json")),
                },
                "Season": {
                    "before": prev_counts["Season"],
                    "after": len(load(MASTERS / "seasons.json")),
                },
                "Team": {
                    "before": prev_counts["Team"],
                    "after": len(load(MASTERS / "teams.json")),
                },
                "Player": {
                    "before": prev_counts["Player"],
                    "after": len(load(MASTERS / "players.json")),
                },
                "Match": {"before": prev_counts["Match"], "after": final["matchCount"]},
                "Goal": {"before": prev_counts["Goal"], "after": final["goalCount"]},
                "TeamSeason": {
                    "before": 32,
                    "after": sum(s["teamSeasons"] for s in season_stats),
                },
                "PlayerRegistration": {
                    "before": 571,
                    "after": sum(s["playerRegistrations"] for s in season_stats),
                },
                "SeasonDivision": {
                    "before": 5,
                    "after": sum(s["seasonDivisions"] for s in season_stats),
                },
            },
            "acceptedMasterWarnings": accepted_master_warnings,
            "autoFixes": auto_fixes,
            "scoreGoalWarnings": [w for w in warnings if w["kind"] == "score_goal_mismatch"],
            "unresolved": [],
            "originalDataModified": False,
            "rdbCutover": False,
        }
        dump(REPORTS / "FULL_MIGRATION_REPORT.json", report)
        dump(REPORTS / "score-goal-mismatch-warnings.json", report["scoreGoalWarnings"])

        md = [
            "# Full Migration Report — PASSED",
            "",
            f"- UTC: {NOW}",
            "- Output root: `migration/stage-masters/`",
            "- Ground truth: corrected `data/`",
            "- RDB cutover: **not performed**",
            "",
            "## Completed seasons / divisions",
            "",
            *[f"- {d}" for d in completed_divisions],
            "",
            "## Entity counts (previous stage → after)",
            "",
            "| Entity | Before | After |",
            "|--------|-------:|------:|",
        ]
        for key, val in report["counts"].items():
            md.append(f"| {key} | {val['before']} | {val['after']} |")
        md.extend(
            [
                "",
                "## Validation",
                "",
                "- Missing / duplicate entities: **none**",
                "- ID uniqueness (per entity): **pass**",
                "- FK references: **pass**",
                "- Match date/team/score/goalCount/resultType vs current data/: **pass**",
                "",
                f"## Score vs goal warnings: {len(report['scoreGoalWarnings'])}",
                "",
                "See `score-goal-mismatch-warnings.json`.",
                "",
                f"## Synced players: {len(synced_players)}",
                "",
            ]
        )
        md.extend([f"- {p}" for p in synced_players] if synced_players else ["- (none)"])
        md.extend(
            [
                "",
                f"## Auto-fixes applied: {len(auto_fixes)}",
                "",
                "## Final verification: **PASSED**",
                "",
            ]
        )
        (REPORTS / "FULL_MIGRATION_REPORT.md").write_text("\n".join(md) + "\n", encoding="utf-8")
        print(
            json.dumps(
                {
                    "status": "PASSED",
                    "divisions": completed_divisions,
                    "warnings": len(report["scoreGoalWarnings"]),
                    "syncedPlayers": synced_players,
                    "goalCount": final["goalCount"],
                    "playerCount": report["counts"]["Player"]["after"],
                },
                indent=2,
                ensure_ascii=False,
            )
        )
        return 0
    except Exception as exc:
        report = {
            "status": "FAILED",
            "timestampUtc": NOW,
            "error": str(exc),
            "errors": errors,
            "completedDivisions": completed_divisions,
            "warnings": warnings,
            "autoFixes": auto_fixes,
        }
        dump(REPORTS / "FULL_MIGRATION_REPORT.json", report)
        (REPORTS / "FULL_MIGRATION_REPORT.md").write_text(
            f"# Full Migration Report — FAILED\n\n- error: {exc}\n\n"
            + "\n".join(f"- {e}" for e in errors)
            + "\n",
            encoding="utf-8",
        )
        print(json.dumps(report, ensure_ascii=False, indent=2))
        return 1


if __name__ == "__main__":
    sys.exit(main())
