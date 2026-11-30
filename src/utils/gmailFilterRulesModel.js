const ASSOCIATION_TYPES = new Set(['account', 'card'])
const MAX_LIST_ITEMS = 20
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const DOMAIN_PATTERN = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i

export class GmailFilterRuleValidationError extends Error {
  constructor(message) {
    super(message)
    this.name = 'GmailFilterRuleValidationError'
  }
}

export function createEmptyGmailFilterRule() {
  return {
    name: '',
    bank: '',
    enabled: true,
    senderEmails: [],
    senderDomains: [],
    useExactSubject: false,
    exactSubject: '',
    subjectIncludesAny: [],
    subjectExcludesAny: [],
    associationType: null,
    associationId: null,
  }
}

export function validateGmailFilterRule(payload, options = {}) {
  const name = normalizeRequiredString(payload.name, 'Nombre', 80)
  const bank = normalizeOptionalString(payload.bank, 'Banco', 80)
  const senderEmails = normalizeList(payload.senderEmails, 'remitentes', normalizeEmail)
  const senderDomains = normalizeList(payload.senderDomains, 'dominios', normalizeDomain)
  const useExactSubject = payload.useExactSubject === true
  const exactSubject = normalizeOptionalString(payload.exactSubject, 'Asunto exacto', 250)
  const subjectIncludesAny = normalizeList(
    payload.subjectIncludesAny,
    'palabras incluidas',
    normalizeTerm,
  )
  const subjectExcludesAny = normalizeList(
    payload.subjectExcludesAny,
    'palabras excluidas',
    normalizeTerm,
  )

  if (senderEmails.length === 0 && senderDomains.length === 0) {
    throw new GmailFilterRuleValidationError(
      'Agrega al menos un correo remitente o un dominio remitente.',
    )
  }

  if (useExactSubject && !exactSubject) {
    throw new GmailFilterRuleValidationError('El asunto exacto es obligatorio.')
  }

  if (!useExactSubject && subjectIncludesAny.length === 0) {
    throw new GmailFilterRuleValidationError(
      'Agrega al menos una palabra o frase que deba contener el asunto.',
    )
  }

  const associationType = ASSOCIATION_TYPES.has(payload.associationType)
    ? payload.associationType
    : null
  const associationId = associationType
    ? normalizeRequiredString(payload.associationId, 'Tarjeta o cuenta', 160)
    : null
  const priority = normalizePriority(options.priority ?? payload.priority)

  return {
    name,
    bank: bank || null,
    enabled: payload.enabled !== false,
    priority,
    senderEmails,
    senderDomains,
    useExactSubject,
    exactSubject: useExactSubject ? exactSubject : null,
    subjectIncludesAny: useExactSubject ? [] : subjectIncludesAny,
    subjectExcludesAny: useExactSubject ? [] : subjectExcludesAny,
    associationType,
    associationId,
    source: 'user',
    version: 1,
  }
}

export function compareGmailFilterRules(first, second) {
  const priorityDifference = normalizePriority(first.priority) - normalizePriority(second.priority)
  if (priorityDifference !== 0) return priorityDifference

  const specificityDifference = getSpecificity(second) - getSpecificity(first)
  if (specificityDifference !== 0) return specificityDifference

  return String(first.id || '').localeCompare(String(second.id || ''))
}

function getSpecificity(rule) {
  return (rule.useExactSubject ? 2 : 0) + (rule.senderEmails?.length ? 1 : 0)
}

function normalizeRequiredString(value, label, maxLength) {
  const normalized = normalizeOptionalString(value, label, maxLength)

  if (!normalized) {
    throw new GmailFilterRuleValidationError(`${label} es obligatorio.`)
  }

  return normalized
}

function normalizeOptionalString(value, label, maxLength) {
  const normalized = String(value || '').trim().replace(/\s+/g, ' ')

  if (normalized.length > maxLength) {
    throw new GmailFilterRuleValidationError(
      `${label} no debe superar ${maxLength} caracteres.`,
    )
  }

  return normalized
}

function normalizeList(values, label, normalizer) {
  const source = Array.isArray(values) ? values : []

  if (source.length > MAX_LIST_ITEMS) {
    throw new GmailFilterRuleValidationError(
      `Solo puedes agregar hasta ${MAX_LIST_ITEMS} ${label}.`,
    )
  }

  const normalized = source.map((value) => normalizer(value, label)).filter(Boolean)
  const seen = new Set()

  return normalized.filter((value) => {
    const key = value.toLocaleLowerCase('es')
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function normalizeEmail(value) {
  const email = String(value || '').trim().toLowerCase()

  if (!EMAIL_PATTERN.test(email)) {
    throw new GmailFilterRuleValidationError(`El remitente "${email}" no es un correo válido.`)
  }

  return email
}

function normalizeDomain(value) {
  const domain = String(value || '').trim().toLowerCase().replace(/^@/, '').replace(/\.$/, '')

  if (!DOMAIN_PATTERN.test(domain)) {
    throw new GmailFilterRuleValidationError(`El dominio "${domain}" no es válido.`)
  }

  return domain
}

function normalizeTerm(value) {
  const term = String(value || '').trim().replace(/\s+/g, ' ')

  if (!term) return ''
  if (term.length > 120) {
    throw new GmailFilterRuleValidationError(
      `La palabra o frase "${term.slice(0, 30)}…" es demasiado larga.`,
    )
  }

  return term
}

function normalizePriority(value) {
  const priority = Number(value)
  return Number.isInteger(priority) && priority > 0 ? priority : 999999
}
