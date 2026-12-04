import assert from 'node:assert/strict'
import test from 'node:test'
import { matchesGmailPreviewFilter } from './gmailPreviewFilters.js'

const activeIds = new Set(['food'])
const preview = (overrides = {}) => ({
  id: 'email', status: 'ready', transaction: { amount: 10, date: '2026-12-04' },
  parser: { confidence: 'low' }, ...overrides,
})
const category = (source, confidence, id = 'food') => ({ id, name: 'Comida', source, confidence })
const matches = (item, filter, selections = {}) =>
  matchesGmailPreviewFilter(item, filter, selections, activeIds)

test('missing category follows selected category and validates availability', () => {
  const item = preview({ category: category('rule', 'high') })
  assert.equal(matches(preview(), 'uncategorized'), true)
  assert.equal(matches(item, 'uncategorized'), false)
  assert.equal(matches(item, 'uncategorized', { email: null }), true)
  assert.equal(matches(item, 'uncategorized', { email: '' }), true)
  assert.equal(matches(item, 'uncategorized', { email: 'deleted' }), true)
  assert.equal(matches(preview(), 'uncategorized', { email: 'food' }), false)
})

test('low confidence requires the explicit category source AI and confidence low', () => {
  assert.equal(matches(preview({ category: category('ai', 'low') }), 'lowAIConfidence'), true)
  for (const source of ['rule', 'manual', 'unknown']) {
    assert.equal(matches(preview({ category: category(source, 'low') }), 'lowAIConfidence'), false)
  }
  for (const confidence of ['medium', 'high', 'unknown', undefined]) {
    assert.equal(matches(preview({ category: category('ai', confidence) }), 'lowAIConfidence'), false)
  }
  assert.equal(matches(preview(), 'lowAIConfidence'), false)
})

test('parser confidence alone does not indicate low category confidence', () => {
  assert.equal(matches(preview({ category: category('ai', 'high') }), 'lowAIConfidence'), false)
})

test('focused filters exclude imported, duplicate and unparsed emails while all preserves them', () => {
  for (const status of ['duplicate', 'imported']) {
    const item = preview({ status, category: category('ai', 'low') })
    assert.equal(matches(item, 'lowAIConfidence'), false)
    assert.equal(matches(item, 'uncategorized', { email: null }), false)
    assert.equal(matches(item, 'all'), true)
  }
  assert.equal(matches(preview({ transaction: null }), 'uncategorized'), false)
  assert.equal(matches(preview({ transaction: null }), 'all'), true)
})

test('switching filters preserves selections and original analysis metadata', () => {
  const item = Object.freeze(preview({ category: Object.freeze(category('ai', 'low')) }))
  const selections = Object.freeze({ email: 'food' })
  assert.equal(matches(item, 'lowAIConfidence', selections), true)
  assert.equal(matches(item, 'uncategorized', selections), false)
  assert.equal(matches(item, 'all', selections), true)
  assert.equal(item.category.confidence, 'low')
  assert.deepEqual(selections, { email: 'food' })
})
