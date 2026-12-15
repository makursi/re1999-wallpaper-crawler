// ── The Run claim: one Run per data directory (#182) ────────────────
//
// A second `wallpaper run` on the same resolved data directory would share one
// Run log and lose a Gallery-state update, so it is refused before it writes
// anything. The claim is an operating-system object rather than a file: a
// Windows named pipe, or on Linux the abstract Unix socket, whose name carries a
// hash of the resolved data directory. Binding it is exclusive, and the name is
// free again the moment its holder closes the handle or dies — so there is no
// file to delete and no "is this lock old enough" judgement to get wrong.
//
// The name is derived from `path.resolve(dataRoot)`, so two spellings of one
// directory make the same name and two data directories make two names. Windows
// named pipes and Linux abstract sockets both exist without a filesystem path
// and are released by the kernel when the process ends; other POSIX systems are
// out of scope because a pathname socket would persist after a kill. The
// platform-specific naming lives here and nowhere else.
//
// `check` never takes a claim: it writes nothing, and asking "what happened"
// must keep working while a Run is in flight.

import { createHash } from 'node:crypto'
import * as net from 'node:net'
import * as path from 'node:path'
import process from 'node:process'

/** The claim's name prefix; the data directory's hash follows it. */
const CLAIM_NAME_PREFIX = 're1999-wallpaper-run-'

/** A refusal to start, with the Chinese explanation the user sees. */
export type RunClaimRefusalCode = 'run-in-progress'

export interface RunClaimRefusal {
  code: RunClaimRefusalCode
  /** One user-facing explanation; it is what the entry point prints. */
  message: string
  /** The resolved data directory the refusal is about. */
  paths: string[]
}

/** The error a second Run throws for a data directory another Run holds. */
export class RunClaimError extends Error {
  constructor(public readonly refusal: RunClaimRefusal) {
    super(refusal.message)
    this.name = 'RunClaimError'
  }
}

/** The claim a Run holds for its lifetime. */
export interface RunClaim {
  /** The resolved data directory this claim names. */
  dataRoot: string
  /**
   * Release the claim. Closing the listening handle frees the name at once; an
   * OS kill does the same without this call, which is why no cleanup exists.
   */
  release: () => void
}

/** Whether an unknown thrown value is a Node error with this `code`. */
function hasErrorCode(error: unknown, code: string): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === code
}

/** The OS object's name: the prefix and a hash of the resolved data directory. */
function claimNameOf(resolvedDataRoot: string): string {
  const digest = createHash('sha256').update(resolvedDataRoot).digest('hex').slice(0, 32)
  return `${CLAIM_NAME_PREFIX}${digest}`
}

/**
 * The address of the OS object for a resolved data directory: a Windows named
 * pipe, or a Linux abstract Unix socket (a leading NUL names the abstract
 * namespace, where no filesystem path is created). Any other platform is
 * refused: it has no such pathless object, and a pathname socket would leave a
 * file behind after a kill.
 */
function claimAddressOf(resolvedDataRoot: string): string {
  const name = claimNameOf(resolvedDataRoot)
  if (process.platform === 'win32') return `\\\\.\\pipe\\${name}`
  if (process.platform === 'linux') return `\0${name}`
  throw new Error(
    `the Run claim has no pathless OS object on ${process.platform}: it is defined on Windows (named pipe) and Linux (abstract Unix socket)`,
  )
}

function runInProgressRefusal(resolvedDataRoot: string): RunClaimRefusal {
  return {
    code: 'run-in-progress',
    paths: [resolvedDataRoot],
    message:
      `数据目录正被另一个 Run 占用：\n` +
      `数据目录：${resolvedDataRoot}\n` +
      '请等那个 Run 结束，或关闭启动它的窗口后再运行；本次启动没有写入任何数据。',
  }
}

/**
 * Claim one resolved data directory for this Run, or refuse.
 *
 * The bind is the whole mechanism: a second bind on the same name fails with
 * `EADDRINUSE`, which becomes the typed refusal. The listening handle is
 * unref'd so it can never keep the Node process alive after the Run ends; the
 * caller still releases it honestly when the Run ends, and the OS releases it if
 * the process dies.
 */
export async function claimRun(dataRoot: string): Promise<RunClaim> {
  const resolvedDataRoot = path.resolve(dataRoot)
  const server = net.createServer()
  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error): void => {
      server.removeListener('listening', onListening)
      reject(error)
    }
    const onListening = (): void => {
      server.removeListener('error', onError)
      resolve()
    }
    server.once('error', onError)
    server.once('listening', onListening)
    server.listen(claimAddressOf(resolvedDataRoot))
  }).catch((error: unknown) => {
    if (hasErrorCode(error, 'EADDRINUSE')) {
      throw new RunClaimError(runInProgressRefusal(resolvedDataRoot))
    }
    throw error
  })
  server.unref()

  let released = false
  return {
    dataRoot: resolvedDataRoot,
    release() {
      if (released) return
      released = true
      server.close()
    },
  }
}
