# 01 — Request in a symlinked folder can be overwritten

**Status:** open

**Problem:** The collection walk does not follow symlinked directories, so the file names in one are never reserved. A new operation with the same summary as a hand-written request there replaces it.

**Fix:** Follow symlinked directories in `scanExistingFiles`, guarding against loops.
