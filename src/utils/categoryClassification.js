export const classificationOptions = [
  { value: 'ai', title: 'IA' },
  { value: 'manual', title: 'Manual' },
  { value: 'rule', title: 'Regla por nombre' },
  { value: 'unknown', title: 'Sin información' },
  { value: 'uncategorized', title: 'Sin categoría' },
  { value: 'notApplicable', title: 'No aplica' },
]

const hasCategory = (item) => typeof item.categoryId === 'string' && item.categoryId.trim() !== ''
const acceptsCategory = (item) => ['income', 'expense', 'card_purchase', 'cardPurchase'].includes(item.type)
const normalizeSource = (source) => {
  const value = String(source).toLowerCase()
  if (['user', 'manual'].includes(value)) return 'manual'
  return ['ai', 'rule'].includes(value) ? value : 'unknown'
}

export function getClassificationSource(item) {
  if (!acceptsCategory(item)) return 'notApplicable'
  if (!hasCategory(item)) return 'uncategorized'
  if (item.categorySource != null) return normalizeSource(item.categorySource)
  if (item.gmailCategorySource != null) {
    const legacy = normalizeSource(item.gmailCategorySource)
    // Old review flags do not distinguish corrections from confirmations.
    return item.gmailCategoryReviewed && ['ai', 'rule'].includes(legacy) ? 'unknown' : legacy
  }
  return item.source === 'ios_widget' ? 'manual' : 'unknown'
}

export function getClassificationLabel(item) {
  const source = getClassificationSource(item)
  if (source === 'rule' && item.gmailCategoryRuleName) return `Regla por nombre: ${item.gmailCategoryRuleName}`
  const confidence = { high: 'alta', medium: 'media', low: 'baja' }[item.gmailCategoryConfidence?.toLowerCase()]
  if (source === 'ai' && confidence) return `IA · confianza ${confidence}`
  return classificationOptions.find((option) => option.value === source).title
}

export function manualCategoryUpdate(previous, payload) {
  const next = { ...previous, ...payload }
  const changed = Object.hasOwn(payload, 'categoryId') &&
    (previous?.categoryId || null) !== (payload.categoryId || null)
  if (previous && !changed) return {}
  return acceptsCategory(next) && hasCategory(next)
    ? { categorySource: 'manual', gmailCategoryReviewed: true }
    : { categorySource: null }
}
