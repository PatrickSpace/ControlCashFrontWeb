import { httpsCallable } from 'firebase/functions'

import { functions } from '../firebase'

const getGmailEmailsCallable = httpsCallable(functions, 'getGmailEmails')
const getGmailEmailHtmlCallable = httpsCallable(functions, 'getGmailEmailHtml')

export async function getGmailEmails({ days }) {
  const result = await getGmailEmailsCallable({ days })

  return result.data
}

export async function getGmailEmailHtml({ messageId }) {
  const result = await getGmailEmailHtmlCallable({ messageId })

  return result.data
}
