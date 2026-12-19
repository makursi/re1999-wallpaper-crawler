# Diagnosing a Run

Start with `pnpm wallpaper check`. Match its Run id and log path to the Run
being investigated. Inspect JSONL records by `type`. The `run_meta` record
identifies the configuration and start time. The `run_report` event can be
followed by terminal summary lines. Older files use `save-wallpapers-<runId>.jsonl`.

| Reading | Interpretation |
| --- | --- |
| All outcomes skipped | With no attempts, successRate can be zero. Inspect ok, skipped and failed together. |
| `gallery.officialTotal` is null | The list was unavailable. Missing counts cannot establish coverage. |
| `gallery.newSinceLastRun` is null | Check whether there was a previous comparable state. Zero means no new IDs. |
| `gallery.mirror.missingFromDisk` | Today's list names these files. Check download failures and write permissions. |
| `extraOnDisk` | Includes retained retired files. The difference after subtracting `retiredOnDisk` is unknown. |
| `retiredMissingFromDisk` | History has the name and today's list does not. Recovery may need a backup. |
| No `run_report` | Check log readability and the state's Run id before inferring whether the Run completed. |

For a failure, inspect the recorded class, URL, status and retry flag.
`http` identifies a response status, `network` a request failure and `timeout`
an exhausted deadline. `write` points to storage. For `not-an-image` inspect
the response format and end markers before concluding the server returned
bad bytes. See [compatibility notes](../../../../CONTEXT.md#gotchas) when
reading older reports.

When comparing Runs, check the source and directories first. Compare official
totals, new IDs, skipped counts, failure groups and timings across similar
workloads. A small download count alone says little about list completeness.
