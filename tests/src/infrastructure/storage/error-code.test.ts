// ── The one Node error-code test the storage mechanisms share ──────
//
// The layout's cross-volume check and the Run claim's address-in-use check both
// read an unknown thrown value for a Node error `code`. One helper answers that
// question; this file pins its reading of the values it can meet.

import { describe, expect, it } from 'vitest'

import { hasErrorCode } from '../../../../src/infrastructure/storage/error-code.js'

describe('hasErrorCode', () => {
  it('recognises a Node error with the named code', () => {
    const error = Object.assign(new Error('address in use'), { code: 'EADDRINUSE' })

    expect(hasErrorCode(error, 'EADDRINUSE')).toBe(true)
  })

  it('rejects another code, a missing code and a non-object', () => {
    const error = Object.assign(new Error('cross-device'), { code: 'EXDEV' })

    expect(hasErrorCode(error, 'ENOENT')).toBe(false)
    expect(hasErrorCode(new Error('plain'), 'ENOENT')).toBe(false)
    expect(hasErrorCode(null, 'ENOENT')).toBe(false)
    expect(hasErrorCode('ENOENT', 'ENOENT')).toBe(false)
  })
})
