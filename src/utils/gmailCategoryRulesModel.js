const MAX_RULE_NAME_LENGTH = 80
const MAX_MATCH_TEXT_LENGTH = 120

export class GmailCategoryRuleValidationError extends Error {
  constructor(message) {
    super(message)
    this.name = 'GmailCategoryRuleValidationError'
  }
}

export function createEmptyGmailCategoryRule() {
  return {
    name: '',
    matchText: '',
    categoryId: null,
    priority: 100,
    isActive: true,
  }
}

export function validateGmailCategoryRule(payload) {
  const name = normalizeRequiredString(payload.name, 'Nombre', MAX_RULE_NAME_LENGTH)
  const matchText = normalizeRequiredString(
    payload.matchText,
    'Texto que debe contener',
    MAX_MATCH_TEXT_LENGTH,
  )
  const categoryId = normalizeRequiredString(payload.categoryId, 'Categoría', 160)
  const priority = Number(payload.priority)

  if (!Number.isInteger(priority) || priority < 1 || priority > 999999) {
    throw new GmailCategoryRuleValidationError(
      'La prioridad debe ser un número entero entre 1 y 999999.',
    )
  }

  return {
    name,
    matchText,
    categoryId,
    priority,
    isActive: payload.isActive !== false,
    source: 'user',
    version: 1,
  }
}

export function compareGmailCategoryRules(first, second) {
  const priorityDifference = Number(first.priority || 999999)
    - Number(second.priority || 999999)

  if (priorityDifference !== 0) return priorityDifference
  return String(first.id || '').localeCompare(String(second.id || ''))
}

function normalizeRequiredString(value, label, maxLength) {
  const normalized = String(value || '').trim().replace(/\s+/g, ' ')

  if (!normalized) {
    throw new GmailCategoryRuleValidationError(`${label} es obligatorio.`)
  }

  if (normalized.length > maxLength) {
    throw new GmailCategoryRuleValidationError(
      `${label} no debe superar ${maxLength} caracteres.`,
    )
  }

  return normalized
}
