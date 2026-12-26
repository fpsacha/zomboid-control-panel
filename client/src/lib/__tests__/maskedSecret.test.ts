import { describe, expect, it } from 'vitest'
import { MASKED_SECRET, editMaskedSecret } from '../maskedSecret'

// The server keeps the saved secret for any value that starts with the mask
// (server/utils/sanitize.js), so a password typed after the dots was dropped
// while the panel said "saved".
describe('editMaskedSecret', () => {
  it.each([
    ['after', MASKED_SECRET + 'new-pass'],
    ['before', 'new-pass' + MASKED_SECRET],
    ['inside', MASKED_SECRET.slice(0, 3) + 'new-pass' + MASKED_SECRET.slice(3)],
    ['over some of', MASKED_SECRET.slice(0, 5) + 'new-pass'],
  ])('keeps only what was typed %s the dots', (_where, next) => {
    expect(editMaskedSecret(MASKED_SECRET, next)).toBe('new-pass')
  })

  it('clears the field when a dot is deleted', () => {
    expect(editMaskedSecret(MASKED_SECRET, MASKED_SECRET.slice(1))).toBe('')
  })

  it('leaves an untouched mask and any other field alone', () => {
    expect(editMaskedSecret(MASKED_SECRET, MASKED_SECRET)).toBe(MASKED_SECRET)
    expect(editMaskedSecret('Welcome', 'Welcome ' + MASKED_SECRET[0])).toBe('Welcome ' + MASKED_SECRET[0])
    expect(editMaskedSecret('', 'typed')).toBe('typed')
    expect(editMaskedSecret(null, 'typed')).toBe('typed')
  })
})
