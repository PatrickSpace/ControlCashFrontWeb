import { COLLECTIONS } from '../utils/financeModel'
import { FinanceValidationError, validateBudget } from '../utils/financeValidators'
import { createDomainService } from './domainServiceFactory'
import { updateUserDocuments, deleteUserDocuments } from './firestoreService'

const baseBudgetsService = createDomainService(COLLECTIONS.BUDGETS, validateBudget)

async function assertUniqueCategory(categoryId, options, budgetId) {
  if (!categoryId) {
    return
  }

  const budgets = await baseBudgetsService.list(options)
  const categoryHasBudget = budgets.some(
    (budget) => budget.id !== budgetId && budget.categoryId === categoryId,
  )

  if (categoryHasBudget) {
    throw new FinanceValidationError('Esta categoría ya pertenece a otro presupuesto.')
  }
}

export const budgetsService = {
  ...baseBudgetsService,

  async create(payload, options) {
    const budget = validateBudget(payload)

    await assertUniqueCategory(budget.categoryId, options)

    return baseBudgetsService.create(budget, options)
  },

  async update(documentId, payload, options) {
    const budget = validateBudget(payload, { partial: true })
    const all = await baseBudgetsService.list(options)
    const current = all.find((item) => item.id === documentId)
    const copies = all.filter((item) => item.id === documentId ||
      (current && item.categoryId === current.categoryId))
    if (budget.categoryId && all.some((item) =>
      item.categoryId === budget.categoryId && !copies.some((copy) => copy.id === item.id))) {
      throw new FinanceValidationError('Esta categoría ya pertenece a otro presupuesto.')
    }
    await updateUserDocuments(COLLECTIONS.BUDGETS, copies.length ? copies.map((item) => item.id) : [documentId], budget, options)
    return documentId
  },

  async remove(documentId, options) {
    const all = await baseBudgetsService.list(options)
    const current = all.find((item) => item.id === documentId)
    const copies = all.filter((item) => item.id === documentId ||
      (current && item.categoryId === current.categoryId))
    await deleteUserDocuments(COLLECTIONS.BUDGETS, copies.map((item) => item.id), options)
    return documentId
  },
}
