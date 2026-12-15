// ── The download budget's own promise (#179) ───────────────────────
//
// One download attempt's budget is a pure function of the length its response
// declares. The corners are tested here directly, without a clock or a socket;
// `download.test.ts` proves the wiring: the header wait is spent from the one
// budget and the body timer receives what remains.

import { describe, expect, it } from 'vitest'

import { downloadBudgetMs } from '../../../../src/core/download/download-budget.js'

describe('downloadBudgetMs (#179)', () => {
  it('gives a small response the one-minute floor', () => {
    // 100 KB needs about 4 s at 25 KB/s: well inside the floor, because
    // connection setup and a slow first byte are not a stalled download.
    expect(downloadBudgetMs(100 * 1024)).toBe(60_000)
    expect(downloadBudgetMs(0)).toBe(60_000)
  })

  it('derives the budget from the declared length between the corners', () => {
    // The ticket's readings: a 2 MB Wallpaper gets about 80 s and an 8 MB one
    // about 5.5 min, so a slow link is not refused as a broken one.
    expect(downloadBudgetMs(2 * 1024 * 1024)).toBe(81_920)
    expect(downloadBudgetMs(8 * 1024 * 1024)).toBe(327_680)
  })

  it('gives a large response the ten-minute ceiling', () => {
    // 100 MB at 25 KB/s would need 68 min; the ceiling caps the worst case a
    // download can cost.
    expect(downloadBudgetMs(100 * 1024 * 1024)).toBe(600_000)
  })

  it('gives a response that declares no length the flat five-minute cap', () => {
    // A chunked response has no size to derive a budget from.
    expect(downloadBudgetMs(null)).toBe(300_000)
  })
})
