import { COLLECTIONS } from '../utils/financeModel'
import {
  compareGmailCategoryRules,
  validateGmailCategoryRule,
} from '../utils/gmailCategoryRulesModel'
import {
  createUserDocument,
  deleteUserDocument,
  getUserDocument,
  listUserDocuments,
  updateUserDocument,
} from './firestoreService'

async function list(options) {
  const rules = await listUserDocuments(COLLECTIONS.GMAIL_CATEGORY_RULES, options)
  return rules.sort(compareGmailCategoryRules)
}

function create(payload, options) {
  return createUserDocument(
    COLLECTIONS.GMAIL_CATEGORY_RULES,
    validateGmailCategoryRule(payload),
    options,
  )
}

function update(documentId, payload, options) {
  return updateUserDocument(
    COLLECTIONS.GMAIL_CATEGORY_RULES,
    documentId,
    validateGmailCategoryRule(payload),
    options,
  )
}

function remove(documentId, options) {
  return deleteUserDocument(COLLECTIONS.GMAIL_CATEGORY_RULES, documentId, options)
}

function getById(documentId, options) {
  return getUserDocument(COLLECTIONS.GMAIL_CATEGORY_RULES, documentId, options)
}

export const gmailCategoryRulesService = {
  create,
  getById,
  list,
  remove,
  update,
}
