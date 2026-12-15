// ── The Run claim: one OS-held object per data directory (#182) ─────
//
// The claim is the mechanism behind "a second Run on one data directory is
// refused". It creates no file, so these tests observe it only through the bind:
// a second claim on one resolved data directory fails with the typed refusal,
// releasing the first frees the name, and two data directories do not conflict.
// Nothing here spawns a process; the OS release when the holder dies is the
// end-to-end test's subject.

import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import type { RunClaim } from '../../../../src/infrastructure/storage/run-claim.js'
import { RunClaimError, claimRun } from '../../../../src/infrastructure/storage/run-claim.js'

/** The temporary roots this test made, and the claims it still holds. */
const roots: string[] = []
const claims: RunClaim[] = []

afterEach(() => {
  for (const claim of claims.splice(0)) claim.release()
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true })
})

/** A data directory path that does not have to exist: the claim is not a file. */
function dataRoot(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'run-claim-'))
  roots.push(root)
  return path.join(root, 'data')
}

/** Claim a directory and keep the claim for `afterEach` to release. */
async function claimed(root: string): Promise<RunClaim> {
  const claim = await claimRun(root)
  claims.push(claim)
  return claim
}

/** The error a second claim met, or `null` when it did not refuse. */
async function refusalOf(root: string): Promise<unknown> {
  try {
    const claim = await claimRun(root)
    claim.release()
    return null
  } catch (error) {
    return error
  }
}

describe('the Run claim', () => {
  it('refuses a second claim on one data directory while the first is held', async () => {
    const root = dataRoot()
    await claimed(root)

    const refusal = await refusalOf(root)

    expect(refusal).toBeInstanceOf(RunClaimError)
    if (!(refusal instanceof RunClaimError)) {
      throw new Error(`a second claim on one data directory did not refuse: ${String(refusal)}`)
    }
    expect(refusal.refusal.code).toBe('run-in-progress')
    expect(refusal.refusal.paths).toEqual([root])
    expect(refusal.message).toContain(root)
  })

  it('releases the claim when its holder closes it', async () => {
    const root = dataRoot()
    const first = await claimRun(root)
    first.release()

    const second = await claimRun(root)
    expect(second.dataRoot).toBe(path.resolve(root))
    second.release()
  })

  it('keeps two data directories independent', async () => {
    const one = dataRoot()
    const other = dataRoot()
    await claimed(one)
    await claimed(other)

    expect(await refusalOf(one)).toBeInstanceOf(RunClaimError)
    expect(await refusalOf(other)).toBeInstanceOf(RunClaimError)
  })

  it('creates nothing at the data directory', async () => {
    const root = dataRoot()
    await claimed(root)

    expect(fs.existsSync(root)).toBe(false)
    expect(fs.readdirSync(path.dirname(root))).toEqual([])
  })

  it('treats two spellings of one data directory as the same claim', async () => {
    const root = dataRoot()
    await claimed(root)

    // A different spelling that resolves to the same directory.
    const otherSpelling = `${root}${path.sep}..${path.sep}${path.basename(root)}`
    expect(await refusalOf(otherSpelling)).toBeInstanceOf(RunClaimError)
  })
})
