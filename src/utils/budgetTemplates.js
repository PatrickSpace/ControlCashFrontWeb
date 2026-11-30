// A category has one monthly configuration, including copies from older periods.
function modifiedAt(budget) {
  const value = budget.updatedAt ?? budget.createdAt
  if (typeof value?.toMillis === 'function') return value.toMillis()
  if (value instanceof Date) return value.getTime()
  return Number(value?.seconds || 0) * 1000 + Number(value?.nanoseconds || 0) / 1e6
}

export function getMonthlyBudgetTemplates(budgets) {
  const latest = new Map()
  for (const budget of budgets) {
    if ((budget.period || 'monthly') !== 'monthly') continue
    const previous = latest.get(budget.categoryId)
    if (!previous || modifiedAt(budget) > modifiedAt(previous) ||
        (modifiedAt(budget) === modifiedAt(previous) && String(budget.id) > String(previous.id))) {
      latest.set(budget.categoryId, budget)
    }
  }
  return [...latest.values()].sort((a, b) =>
    String(a.name).localeCompare(String(b.name)) || String(a.id).localeCompare(String(b.id)))
}
