import { computed, ref } from 'vue'

import { getFirestoreErrorMessage } from '../utils/firestoreErrors'

export function createCrudStoreState(service) {
  const items = ref([])
  const loading = ref(false)
  const error = ref('')

  const count = computed(() => items.value.length)

  function clearError() {
    error.value = ''
  }

  function setError(message) {
    error.value = message
  }

  async function runAction(action) {
    loading.value = true
    clearError()

    try {
      return await action()
    } catch (actionError) {
      error.value = getFirestoreErrorMessage(actionError)
      throw actionError
    } finally {
      loading.value = false
    }
  }

  async function reloadItems(options) {
    items.value = await service.list(options)
    return items.value
  }

  async function fetchAll(options) {
    return runAction(() => reloadItems(options))
  }

  async function createItem(payload, options) {
    return runAction(async () => {
      const documentId = await service.create(payload, options)
      await reloadItems(options)
      return documentId
    })
  }

  async function updateItem(documentId, payload, options) {
    return runAction(async () => {
      await service.update(documentId, payload, options)
      await reloadItems(options)
      return documentId
    })
  }

  async function removeItem(documentId, options) {
    return runAction(async () => {
      await service.remove(documentId, options)
      await reloadItems(options)
      return documentId
    })
  }

  async function getById(documentId, options) {
    return runAction(() => service.getById(documentId, options))
  }

  function clear() {
    items.value = []
    loading.value = false
    clearError()
  }

  return {
    items,
    count,
    loading,
    error,
    fetchAll,
    createItem,
    updateItem,
    removeItem,
    getById,
    clear,
    clearError,
    setError,
  }
}
