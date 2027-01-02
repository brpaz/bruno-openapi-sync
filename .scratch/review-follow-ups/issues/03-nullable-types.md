# 03 — OpenAPI 3.1 nullable types seed null

**Status:** open

**Problem:** `exampleFromSchema` does not handle a type list such as `["string", "null"]`.

**Fix:** Use the first non-null type.
