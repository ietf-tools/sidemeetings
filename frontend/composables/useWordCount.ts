// Counts the words in a piece of text: runs of non-whitespace characters.
// Keep in sync with backend/lib/words.js, which enforces the same minimum.
export function countWords(text: string | null | undefined): number {
  const trimmed = (text ?? '').trim()
  return trimmed ? trimmed.split(/\s+/).length : 0
}
