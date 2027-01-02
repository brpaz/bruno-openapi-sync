# A renamed request file is found again by its content

Sync state maps an `operationId` to a path, so renaming a request file in Bruno or on disk used to make the next sync create it a second time. Each state entry now also records a hash of the file's content as of the last sync, excluding `info.name` and `info.seq`, which Bruno may change on a rename. When the tracked path is gone, sync adopts the one untracked request file with that exact hash.

This is not the fuzzy adoption ruled out in ADR-0002: the file is one sync has already tracked, matched on its whole content rather than on method and URL. Zero or several matches are not guessed at: sync warns and creates the request again.

## Consequences

- A file edited and renamed between two syncs is not followed.
- A state written before content hashes existed cannot follow renames until one sync has run.
