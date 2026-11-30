import assert from 'node:assert/strict'
import test from 'node:test'
import { getMonthlyBudgetTemplates } from './budgetTemplates.js'
import { validateBudget } from './financeValidators.js'

const budget = (id, categoryId, amount, month, seconds, isActive = true) => ({
  id, name: id, categoryId, limitAmount: amount, month, year: 2026,
  period: 'monthly', isActive, updatedAt: { seconds },
})

test('old month and year never prevent an active budget from being assigned', () => {
  const all = [budget('food', 'food', 800, 1, 1), budget('transport', 'transport', 300, 2, 1)]
  assert.equal(getMonthlyBudgetTemplates(all).reduce((total, b) => total + b.limitAmount, 0), 1100)
})

test('legacy category copies use the latest edit only, regardless of period', () => {
  const all = [budget('old', 'food', 100, 12, 1), budget('new', 'food', 800, 1, 2)]
  assert.deepEqual(getMonthlyBudgetTemplates(all).map((b) => b.id), ['new'])
  assert.equal(getMonthlyBudgetTemplates(all)[0].limitAmount, 800)
})

test('an inactive latest copy never revives an older active budget', () => {
  const all = [budget('old', 'food', 100, 1, 1), budget('new', 'food', 800, 2, 2, false)]
  assert.equal(getMonthlyBudgetTemplates(all).filter((b) => b.isActive).length, 0)
})

test('tied updates resolve consistently independently of input order', () => {
  const a = budget('a', 'food', 100, 1, 1)
  const z = budget('z', 'food', 200, 2, 1)
  assert.deepEqual(getMonthlyBudgetTemplates([a, z]), getMonthlyBudgetTemplates([z, a]))
  assert.equal(getMonthlyBudgetTemplates([a, z])[0].id, 'z')
})

test('budget creation and updates do not require or preserve month and year scope', () => {
  const payload = { name: 'Comida', categoryId: 'food', limitAmount: 800, isActive: true }
  const saved = validateBudget(payload)
  assert.equal(saved.period, 'monthly')
  assert.equal(saved.limitAmount, 800)
  assert.equal(saved.month, undefined)
  assert.equal(saved.year, undefined)
  assert.deepEqual(validateBudget({ limitAmount: 900, month: 1, year: 2026 }, { partial: true }), { limitAmount: 900 })
})
