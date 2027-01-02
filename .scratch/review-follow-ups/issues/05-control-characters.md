# 05 — Newlines from the spec end up in file names

**Status:** open

**Problem:** A multi-line summary, tag or server description puts control characters into file and folder names.

**Fix:** Replace them in `sanitizeFileName`.
