import assert from 'node:assert/strict'
import test from 'node:test'
import { getClassificationSource, getClassificationLabel, manualCategoryUpdate } from './categoryClassification.js'
import { validateTransaction } from './financeValidators.js'

const record = (data = {}) => ({ type: 'expense', categoryId: 'food', ...data })

test('uses stored provenance and does not guess the origin of legacy records', () => {
  assert.equal(getClassificationSource(record({ gmailCategorySource: 'ai' })), 'ai')
  assert.equal(getClassificationSource(record({ gmailCategorySource: 'user' })), 'manual')
  assert.equal(getClassificationSource(record({ gmailCategorySource: 'rule' })), 'rule')
  assert.equal(getClassificationSource(record({ source: 'ios_widget' })), 'manual')
  assert.equal(getClassificationSource(record({ gmailCategorySource: 'ai', gmailCategoryReviewed: true })), 'unknown')
  assert.equal(getClassificationSource(record({ categorySource: 'ai', gmailCategorySource: 'ai', gmailCategoryReviewed: true })), 'ai')
  assert.equal(getClassificationSource(record({ description: 'NETFLIX', source: 'gmail' })), 'unknown')
  assert.equal(getClassificationSource(record({ categorySource: 'manual', gmailCategorySource: 'ai' })), 'manual')
})

test('shows the applied rule name and AI confidence when recorded', () => {
  assert.equal(getClassificationLabel(record({ gmailCategorySource: 'rule', gmailCategoryRuleName: 'Restaurante' })), 'Regla por nombre: Restaurante')
  assert.equal(getClassificationLabel(record({ gmailCategorySource: 'ai', gmailCategoryConfidence: 'low' })), 'IA · confianza baja')
  assert.equal(getClassificationSource(record({ categoryId: null, gmailCategorySource: 'rule' })), 'uncategorized')
  assert.equal(getClassificationSource(record({ type: 'transfer' })), 'notApplicable')
})

test('manual corrections override origin while unrelated edits preserve it', () => {
  const before = record({ gmailCategorySource: 'ai', gmailCategoryConfidence: 'low' })
  assert.deepEqual(manualCategoryUpdate(before, { amount: 100 }), {})
  assert.deepEqual(manualCategoryUpdate(before, { categoryId: 'food' }), {})
  const change = manualCategoryUpdate(before, { categoryId: 'transport' })
  assert.equal(change.categorySource, 'manual')
  assert.equal(change.gmailCategoryReviewed, true)
  assert.equal(before.gmailCategorySource, 'ai')
  assert.deepEqual(manualCategoryUpdate(before, { categoryId: null }), { categorySource: null })
  assert.equal(manualCategoryUpdate(null, record()).categorySource, 'manual')
})

test('Firestore transaction validation preserves new origin metadata on updates', () => {
  const result = validateTransaction({ categoryId: 'food', categorySource: 'manual', gmailCategoryReviewed: true }, { partial: true })
  assert.equal(result.categorySource, 'manual')
  assert.equal(result.gmailCategoryReviewed, true)
  assert.deepEqual(validateTransaction({ amount: 20 }, { partial: true }), { amount: 20 })
  assert.throws(() => validateTransaction({ categorySource: 'invented' }, { partial: true }))
})
