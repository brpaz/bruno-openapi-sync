# 02 — Form fields get made-up values

**Status:** open

**Problem:** A form or multipart field with no declared example is seeded enabled with `0` or `false`, which is sent as a real value.

**Fix:** Seed only declared values, as `seedParamValue` does, or disable optional fields.
