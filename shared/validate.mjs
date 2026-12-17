export function validQuestion(q) {
  return (
    !!q &&
    ['single', 'multiple', 'boolean'].includes(q.kind) &&
    typeof q.stem === 'string' &&
    q.stem.trim().length > 0 &&
    q.stem.length <= 8000 &&
    Array.isArray(q.options) &&
    q.options.length >= 2 &&
    q.options.length <= 26 &&
    (q.kind !== 'boolean' || q.options.length === 2) &&
    q.options.every(
      (o, i) =>
        o?.id === String.fromCharCode(65 + i) &&
        typeof o.text === 'string' &&
        o.text.trim().length > 0 &&
        o.text.length <= 3000,
    )
  )
}

export function validAnswer(q, answer) {
  if (!validQuestion(q) || typeof answer?.explanation !== 'string' || answer.explanation.length > 4000)
    return false
  const ids = answer.selectedIds
  if (!Array.isArray(ids)) return false
  if (answer.status === 'uncertain') return ids.length === 0
  return (
    answer.status === 'answered' &&
    ids.length > 0 &&
    (q.kind === 'multiple' || ids.length === 1) &&
    new Set(ids).size === ids.length &&
    ids.every((id) => q.options.some((o) => o.id === id))
  )
}
