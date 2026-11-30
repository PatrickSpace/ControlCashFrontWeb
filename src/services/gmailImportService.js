import { httpsCallable } from 'firebase/functions'

import { functions } from '../firebase'

const importGmailCreditCardTransactionsCallable = httpsCallable(
  functions,
  'importGmailCreditCardTransactions',
)
const importGmailExpenseTransactionsCallable = httpsCallable(
  functions,
  'importGmailExpenseTransactions',
)

export async function importGmailCreditCardTransactions(options = {}) {
  const result = await importGmailCreditCardTransactionsCallable({
    maxResults: 10,
    ...options,
  })

  return result.data
}

export async function importGmailExpenseTransactions({
  days,
  items = [],
  maxResults = 50,
  previewOnly = false,
}) {
  const result = await importGmailExpenseTransactionsCallable({
    days,
    items,
    maxResults,
    previewOnly,
  })

  return result.data
}
