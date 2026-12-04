export const gmailPreviewFilters = [
  { value: 'all', title: 'Todos' },
  { value: 'uncategorized', title: 'Sin categoría' },
  { value: 'lowAIConfidence', title: 'Confianza baja (IA)' },
]

export function matchesGmailPreviewFilter(preview, filter, categorySelections, activeCategoryIds) {
  if (filter === 'all') return true
  if (!preview?.transaction || ['duplicate', 'imported'].includes(preview.status)) return false

  if (filter === 'uncategorized') {
    const categoryId = Object.hasOwn(categorySelections, preview.id)
      ? categorySelections[preview.id] : preview.category?.id
    return !activeCategoryIds.has(categoryId)
  }
  if (filter === 'lowAIConfidence') {
    // This is the original category suggestion, not the bank parser's confidence.
    return preview.category?.source?.toLowerCase() === 'ai' &&
      preview.category?.confidence?.toLowerCase() === 'low'
  }
  return false
}
