# 04 — Renamed operationId leaves a suffixed file name

**Status:** open

**Problem:** The name of a file deleted in the same run still counts as taken, so the new request becomes `List pets (GET).yml`.

**Fix:** Plan orphan deletions first and release their names.
