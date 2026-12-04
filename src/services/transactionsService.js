import { COLLECTIONS } from '../utils/financeModel'
import { validateTransaction } from '../utils/financeValidators'
import { createDomainService } from './domainServiceFactory'
import { manualCategoryUpdate } from '../utils/categoryClassification.js'

const baseService = createDomainService(
  COLLECTIONS.TRANSACTIONS,
  validateTransaction,
)

export const transactionsService = {
  ...baseService,
  create(payload, options) {
    return baseService.create({ ...payload, ...manualCategoryUpdate(null, payload) }, options)
  },
  async update(documentId, payload, options) {
    const previous = await baseService.getById(documentId, options)
    if (!previous) throw new Error('La transacción ya no está disponible.')
    return baseService.update(documentId, { ...payload, ...manualCategoryUpdate(previous, payload) }, options)
  },
}
