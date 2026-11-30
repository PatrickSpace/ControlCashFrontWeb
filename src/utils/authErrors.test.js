import assert from 'node:assert/strict'
import test from 'node:test'

import { getAuthErrorMessage } from './authErrors.js'

test('explains registration rejection inside the Firebase Auth error wrapper', () => {
  const message = getAuthErrorMessage({
    code: 'auth/internal-error',
    message: 'Firebase: Error (auth/internal-error). Cloud Function: ' +
      '{"error":{"status":"PERMISSION_DENIED","message":"REGISTRATION_EMAIL_NOT_ALLOWED"}}',
  })

  assert.equal(message,
    'Este correo no está autorizado para crear una cuenta. Solicita acceso al administrador.')
})

test('preserves existing sign-in error messages', () => {
  assert.equal(getAuthErrorMessage({ code: 'auth/invalid-credential' }),
    'El correo o la contraseña no son correctos.')
})

test('does not describe unrelated internal errors as unauthorized registration', () => {
  assert.equal(getAuthErrorMessage({ code: 'auth/internal-error', message: 'Unavailable' }),
    'No pudimos completar la operación. Inténtalo nuevamente.')
  assert.equal(getAuthErrorMessage(null),
    'No pudimos completar la operación. Inténtalo nuevamente.')
})
