/**
 * Count the words in a piece of text: runs of non-whitespace characters.
 * Keep in sync with frontend/composables/useWordCount.ts.
 * @param {string | null | undefined} text
 * @returns {number}
 */
export function countWords(text) {
  if (!text) return 0
  const trimmed = String(text).trim()
  return trimmed ? trimmed.split(/\s+/).length : 0
}
