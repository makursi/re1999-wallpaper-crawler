// ── One Node error-code test for the storage mechanisms ────────────
//
// The layout's cross-volume check and the Run claim's address-in-use check both
// ask the same question of an unknown thrown value: is it a Node error with this
// `code`? One helper keeps that reading in one place.

/** Whether an unknown thrown value is a Node error with this `code`. */
export function hasErrorCode(error: unknown, code: string): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === code
}
