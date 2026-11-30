import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import {
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
} from 'firebase/auth'

import { auth } from '../firebase'
import {
  connectGmail,
  disconnectGmail as disconnectGmailConnection,
  getGmailConnectionStatus,
  requestGmailAuthorizationCode,
} from '../services/gmailConnectionService'
import { getAuthErrorMessage } from '../utils/authErrors'

let authReadyPromise
const googleProvider = new GoogleAuthProvider()

if (typeof window !== 'undefined') {
  window.localStorage.removeItem('controlcash.gmailAccessToken')
}

export const useAuthStore = defineStore('auth', () => {
  const user = ref(null)
  const gmailConnected = ref(false)
  const gmailConnectionEmail = ref('')
  const gmailConnectionInitialized = ref(false)
  const gmailConnectionLoading = ref(false)
  const googleOAuthClientId = ref('')
  const initialized = ref(false)
  const loading = ref(false)
  const error = ref('')

  const isAuthenticated = computed(() => Boolean(user.value))
  const displayName = computed(() => user.value?.displayName || user.value?.email || 'Usuario')

  function initAuth() {
    if (authReadyPromise) {
      return authReadyPromise
    }

    authReadyPromise = new Promise((resolve) => {
      onAuthStateChanged(
        auth,
        (currentUser) => {
          user.value = currentUser
          initialized.value = true
          resolve(currentUser)
        },
        (authError) => {
          error.value = getAuthErrorMessage(authError)
          initialized.value = true
          resolve(null)
        },
      )
    })

    return authReadyPromise
  }

  async function login(email, password) {
    loading.value = true
    error.value = ''

    try {
      await signInWithEmailAndPassword(auth, email, password)
    } catch (authError) {
      error.value = getAuthErrorMessage(authError)
      throw authError
    } finally {
      loading.value = false
    }
  }

  async function register({ email, password, name }) {
    loading.value = true
    error.value = ''

    try {
      const credential = await createUserWithEmailAndPassword(auth, email, password)

      if (name) {
        await updateProfile(credential.user, { displayName: name })
        user.value = auth.currentUser
      }
    } catch (authError) {
      error.value = getAuthErrorMessage(authError)
      throw authError
    } finally {
      loading.value = false
    }
  }

  async function loginWithGoogle() {
    loading.value = true
    error.value = ''

    try {
      await signInWithPopup(auth, googleProvider)
    } catch (authError) {
      error.value = getAuthErrorMessage(authError)
      throw authError
    } finally {
      loading.value = false
    }
  }

  async function logout() {
    loading.value = true
    error.value = ''

    try {
      resetGmailConnection()
      await signOut(auth)
    } catch (authError) {
      error.value = getAuthErrorMessage(authError)
      throw authError
    } finally {
      loading.value = false
    }
  }

  async function refreshGmailConnection() {
    if (!auth.currentUser) {
      resetGmailConnection()
      gmailConnectionInitialized.value = true
      return false
    }

    gmailConnectionLoading.value = true

    try {
      const status = await getGmailConnectionStatus()
      applyGmailConnection(status)
      googleOAuthClientId.value = status.clientId || ''
      return gmailConnected.value
    } catch (connectionError) {
      resetGmailConnection()
      error.value = getGmailErrorMessage(connectionError)
      throw connectionError
    } finally {
      gmailConnectionInitialized.value = true
      gmailConnectionLoading.value = false
    }
  }

  async function authorizeGmail() {
    if (!auth.currentUser) {
      throw new Error('Debes iniciar sesión antes de conectar Gmail.')
    }

    gmailConnectionLoading.value = true
    error.value = ''

    try {
      if (!googleOAuthClientId.value) {
        const status = await getGmailConnectionStatus()
        googleOAuthClientId.value = status.clientId || ''
      }

      const code = await requestGmailAuthorizationCode({
        clientId: googleOAuthClientId.value,
        loginHint: auth.currentUser.email,
      })
      const connection = await connectGmail({
        code,
        redirectUri: window.location.origin,
      })
      applyGmailConnection(connection)
      gmailConnectionInitialized.value = true
      return connection
    } catch (connectionError) {
      error.value = getGmailErrorMessage(connectionError)
      throw connectionError
    } finally {
      gmailConnectionLoading.value = false
    }
  }

  async function disconnectGmail() {
    gmailConnectionLoading.value = true
    error.value = ''

    try {
      await disconnectGmailConnection()
      resetGmailConnection()
      gmailConnectionInitialized.value = true
    } catch (connectionError) {
      error.value = getGmailErrorMessage(connectionError)
      throw connectionError
    } finally {
      gmailConnectionLoading.value = false
    }
  }

  function requireGmailReauthorization() {
    gmailConnected.value = false
    gmailConnectionEmail.value = ''
    gmailConnectionInitialized.value = true
  }

  function applyGmailConnection(connection) {
    gmailConnected.value = Boolean(connection?.connected)
    gmailConnectionEmail.value = connection?.email || ''
  }

  function resetGmailConnection() {
    gmailConnected.value = false
    gmailConnectionEmail.value = ''
    googleOAuthClientId.value = ''
    gmailConnectionInitialized.value = false
  }

  return {
    user,
    gmailConnected,
    gmailConnectionEmail,
    gmailConnectionInitialized,
    gmailConnectionLoading,
    initialized,
    loading,
    error,
    isAuthenticated,
    displayName,
    initAuth,
    login,
    register,
    loginWithGoogle,
    logout,
    authorizeGmail,
    disconnectGmail,
    refreshGmailConnection,
    requireGmailReauthorization,
  }
})

function getGmailErrorMessage(error) {
  const message = String(error?.message || '').replace(/^FirebaseError:\s*/, '')
  return message || 'No pudimos completar la conexión con Gmail.'
}
