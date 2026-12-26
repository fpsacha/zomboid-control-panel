/**
 * What the server sends in place of a saved secret (server/utils/sanitize.js).
 * Sent back unchanged it means "keep the saved one", and the server reads
 * anything that starts with it the same way.
 */
export const MASKED_SECRET = '••••••••'

/**
 * The new value of a field after an edit. When it held the mask, the dots are
 * dropped: they are not part of the secret, and a password typed or pasted
 * next to them would otherwise be ignored by the server (dots first) or saved
 * with dots in it. Deleting one dot clears the field, as a mask can't be
 * shortened. Any other field's value passes through as typed.
 */
export function editMaskedSecret(previous: string | null | undefined, next: string): string {
  if (previous !== MASKED_SECRET || next === MASKED_SECRET) return next
  return next.replace(/•/g, '')
}
