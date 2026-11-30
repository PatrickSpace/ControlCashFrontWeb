import { httpsCallable } from 'firebase/functions'

import { functions } from '../firebase'

const GMAIL_READONLY_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly'
const GOOGLE_IDENTITY_SCRIPT_URL = 'https://accounts.google.com/gsi/client'

const getGmailConnectionStatusCallable = httpsCallable(
  functions,
  'getGmailConnectionStatus',
)
const connectGmailCallable = httpsCallable(functions, 'connectGmail')
const disconnectGmailCallable = httpsCallable(functions, 'disconnectGmail')

let googleIdentityPromise

export async function getGmailConnectionStatus() {
  const result = await getGmailConnectionStatusCallable()
  return result.data
}

export async function connectGmail({ code, redirectUri }) {
  const result = await connectGmailCallable({ code, redirectUri })
  return result.data
}

export async function disconnectGmail() {
  const result = await disconnectGmailCallable()
  return result.data
}

export async function requestGmailAuthorizationCode({ clientId, loginHint }) {
  await loadGoogleIdentityServices()

  return new Promise((resolve, reject) => {
    const client = window.google.accounts.oauth2.initCodeClient({
      callback: (response) => {
        if (response.error || !response.code) {
          reject(createGoogleAuthorizationError(response.error))
          return
        }

        resolve(response.code)
      },
      client_id: clientId,
      error_callback: (response) => {
        reject(createGoogleAuthorizationError(response.type))
      },
      include_granted_scopes: true,
      login_hint: loginHint || undefined,
      scope: GMAIL_READONLY_SCOPE,
      select_account: false,
      ux_mode: 'popup',
    })

    client.requestCode()
  })
}

function loadGoogleIdentityServices() {
  if (window.google?.accounts?.oauth2) return Promise.resolve()
  if (googleIdentityPromise) return googleIdentityPromise

  googleIdentityPromise = new Promise((resolve, reject) => {
    const existingScript = document.querySelector(
      `script[src="${GOOGLE_IDENTITY_SCRIPT_URL}"]`,
    )
    const script = existingScript || document.createElement('script')

    script.addEventListener('load', () => resolve(), { once: true })
    script.addEventListener('error', () => {
      googleIdentityPromise = undefined
      reject(new Error('No se pudo cargar la autorización de Google.'))
    }, { once: true })

    if (!existingScript) {
      script.async = true
      script.defer = true
      script.src = GOOGLE_IDENTITY_SCRIPT_URL
      document.head.appendChild(script)
    }
  })

  return googleIdentityPromise
}

function createGoogleAuthorizationError(reason) {
  const error = new Error(
    reason === 'popup_closed'
      ? 'Cerraste la autorización de Gmail antes de completarla.'
      : 'No se pudo completar la autorización de Gmail.',
  )
  error.code = reason || 'gmail-authorization-failed'
  return error
}
