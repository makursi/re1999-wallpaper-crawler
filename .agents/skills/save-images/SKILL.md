---
name: save-images
description: Run the wallpaper scraper for the Bluepoch gallery. Use when the user wants to save or re-scrape wallpapers, or asks whether the newest Run was clean.
---

# Save Images

1. Use the repository root. For setup or configuration errors see
   [README](../../../README.md). Check the intended data root and overrides.
2. For a requested download run `pnpm wallpaper run` and wait for completion.
   For a status request go directly to the check. If the directory is busy,
   wait for the existing Run. Check actual permission errors before requesting
   additional access.
3. Run `pnpm wallpaper check`. Report the Run id, saved, skipped and failed
   counts and verdict. `clean` and `explained` exit 0. Describe any explained
   differences. `defect` exits 1. Inspect [the report](references/run-report.md)
   when the summary needs investigation.
4. For local integrity questions run `pnpm wallpaper check --deep` after
   downloads finish. Report the verdict separately from verified, unverified
   and failed files. A failed file also sets exit 1. Structural checks alone
   cannot verify an older file without a reference hash.

For damaged files or confirmed historical names see
[archive recovery](references/archive-recovery.md). Preserve unknown images.
