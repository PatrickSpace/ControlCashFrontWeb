import { COLLECTIONS } from '../utils/financeModel'
import {
  compareGmailFilterRules,
  validateGmailFilterRule,
} from '../utils/gmailFilterRulesModel'
import {
  createUserDocument,
  deleteUserDocument,
  listUserDocuments,
  updateUserDocument,
} from './firestoreService'

const PRIORITY_STEP = 10

async function list(options) {
  const rules = await listUserDocuments(COLLECTIONS.GMAIL_FILTER_RULES, options)
  return rules.sort(compareGmailFilterRules)
}

async function create(payload, options) {
  const rules = await list(options)
  const lastPriority = rules.reduce(
    (highest, rule) => Math.max(highest, Number(rule.priority) || 0),
    0,
  )
  const rule = validateGmailFilterRule(payload, {
    priority: lastPriority + PRIORITY_STEP,
  })

  return createUserDocument(COLLECTIONS.GMAIL_FILTER_RULES, rule, options)
}

async function update(documentId, payload, options) {
  const rule = validateGmailFilterRule(payload)
  return updateUserDocument(COLLECTIONS.GMAIL_FILTER_RULES, documentId, rule, options)
}

function remove(documentId, options) {
  return deleteUserDocument(COLLECTIONS.GMAIL_FILTER_RULES, documentId, options)
}

async function reorder(orderedRules, options) {
  await Promise.all(orderedRules.map((rule, index) =>
    updateUserDocument(
      COLLECTIONS.GMAIL_FILTER_RULES,
      rule.id,
      { priority: (index + 1) * PRIORITY_STEP },
      options,
    ),
  ))

  return list(options)
}

export const gmailFilterRulesService = {
  create,
  list,
  remove,
  reorder,
  update,
}
