// ── The `wallpaper` command: one name, two subcommands (#160) ───────
//
// `pnpm wallpaper run` starts a Run and `pnpm wallpaper check` prints the newest
// Run's verdict. This is the whole dispatcher: read the first word and await the
// named entry's completion. No CLI framework, no `--help` table, no third entry
// and no new dependency — ADR 0026 supersedes ADR 0008's rejection of a
// dispatcher for exactly this small a door.
//
// An invocation with no subcommand is refused rather than starting a Run: a bare
// `pnpm wallpaper` is a question this program can answer without touching the
// site or the data directory.

import process from 'node:process'

const USAGE = `Usage: pnpm wallpaper <run|check>

  run    Ask the Gallery list and download its Wallpapers.
  check  Read the newest Run log and print its verdict.`

const COMMANDS = {
  run: async () => (await import('../src/interfaces/cli/main.js')).finished,
  check: async () => (await import('../src/interfaces/cli/check-run.js')).finished,
}

type Subcommand = keyof typeof COMMANDS

function isSubcommand(value: string | undefined): value is Subcommand {
  return value !== undefined && Object.hasOwn(COMMANDS, value)
}

const subcommand = process.argv[2]
if (!isSubcommand(subcommand)) {
  console.error(USAGE)
  process.exitCode = 1
} else {
  await COMMANDS[subcommand]()
}
