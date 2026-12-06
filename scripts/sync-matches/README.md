# sync-matches

futsal.or.kr 기록지 크롤 → `matches.json` / players / registrations 반영.

```bash
# 루트에서
pnpm install
pnpm sync -- fk1 --write
pnpm sync -- fk2 --write
pnpm test:parser
pnpm validate
```

옵션: `--write`, `--date YYYY-MM-DD`, `--ids '[m_122,m_123]'`
