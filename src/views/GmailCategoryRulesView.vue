<template>
  <CrudPage
    :create-defaults="createDefaults"
    empty-icon="mdi-tag-search-outline"
    empty-text="Crea reglas para categorizar comercios conocidos."
    :fields="fields"
    :format-row="formatRow"
    :headers="headers"
    icon="mdi-tag-multiple-outline"
    :prepare-payload="preparePayload"
    singular-title="regla de categoría"
    :store="rulesStore"
    subtitle="Las reglas tienen prioridad. La IA es opcional; también puedes elegir categorías manualmente."
    title="Categorías de correos"
  >
    <template #filters>
      <v-card class="mb-4" variant="outlined">
        <v-card-title>Categorización con IA</v-card-title>
        <v-card-text>
          <p>Si no coincide ninguna regla, ControlCash puede enviar a OpenAI solo el nombre del comercio y los nombres de las categorías permitidas para sugerir una categoría. No se envían importes, tarjeta, cuenta, fechas, correo completo ni identificadores. Se usa también en la sincronización programada. Las respuestas dudosas quedan pendientes de revisión. OpenAI puede conservar registros de seguridad hasta 30 días, salvo excepciones aplicables.</p>
          <p class="mt-2"><a href="/privacidad/" target="_blank" rel="noopener noreferrer">Política de privacidad</a></p>
          <v-alert v-if="aiError" type="warning" density="compact" class="mt-3">{{ aiError }}</v-alert>
          <p v-if="aiSettings" class="mt-3">{{ aiSettings.enabled ? "Consentimiento activo" : "Consentimiento no concedido" }} · {{ aiSettings.available ? "Servicio disponible" : "Servicio todavía no disponible" }}</p>
          <p v-if="aiSettings && !aiSettings.connected">Conecta Gmail desde Correos primero.</p>
          <p v-if="aiSettings && aiSettings.version !== '2026-12-v1'" class="mt-3">Actualiza la app para revisar el consentimiento vigente.</p>
          <v-btn v-if="aiSettings?.enabled" class="mt-3" variant="outlined" :loading="aiBusy" @click="saveAi(false)">Retirar consentimiento</v-btn>
          <v-btn v-else-if="aiSettings?.available && aiSettings?.connected && aiSettings?.version === '2026-12-v1'" class="mt-3" color="primary" :loading="aiBusy" @click="saveAi(true)">Acepto compartir estos datos con OpenAI</v-btn>
        </v-card-text>
      </v-card>
      <v-alert
        :color="expenseCategories.length ? 'info' : 'warning'"
        density="comfortable"
        :icon="expenseCategories.length ? 'mdi-information-outline' : 'mdi-alert-outline'"
        variant="tonal"
      >
        <template v-if="expenseCategories.length">
          Se usarán {{ expenseCategories.length }} categorías de gasto activas. Las reglas se
          evalúan por prioridad ascendente; un número menor se evalúa primero.
        </template>
        <template v-else>
          Crea al menos una categoría activa de tipo gasto antes de configurar estas reglas.
        </template>
      </v-alert>
    </template>
  </CrudPage>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue'
import { httpsCallable } from 'firebase/functions'
import { functions } from '../firebase'

import CrudPage from '../components/crud/CrudPage.vue'
import { useCategoriesStore } from '../stores/categories'
import { useGmailCategoryRulesStore } from '../stores/gmailCategoryRules'
import { createEmptyGmailCategoryRule } from '../utils/gmailCategoryRulesModel'
import { formRules } from '../utils/formRules'

const categoriesStore = useCategoriesStore()
const rulesStore = useGmailCategoryRulesStore()
const createDefaults = createEmptyGmailCategoryRule()
const aiSettings = ref(null)
const aiBusy = ref(false)
const aiError = ref('')
const getAi = httpsCallable(functions, 'getGmailAiSettings')
const setAi = httpsCallable(functions, 'setGmailAiConsent')

async function loadAi() {
  aiBusy.value = true
  aiError.value = ''
  try { aiSettings.value = (await getAi()).data }
  catch { aiSettings.value = null; aiError.value = 'No se pudo verificar el estado de IA. Inténtalo de nuevo más tarde.' }
  finally { aiBusy.value = false }
}

async function saveAi(enabled) {
  aiBusy.value = true
  aiError.value = ''
  try {
    await setAi({ enabled, version: '2026-12-v1' })
    await loadAi()
  } catch { aiError.value = 'No se pudo guardar tu elección. Vuelve a intentarlo.' }
  finally { aiBusy.value = false }
}

const expenseCategories = computed(() =>
  categoriesStore.activeCategories.filter((category) =>
    (category.type || 'expense') === 'expense',
  ),
)
const categoryItems = computed(() => expenseCategories.value.map((category) => ({
  title: category.name,
  value: category.id,
})))

const headers = [
  { title: 'Nombre', key: 'name' },
  { title: 'Texto que contiene', key: 'matchText' },
  { title: 'Categoría', key: 'categoryName' },
  { title: 'Prioridad', key: 'priority' },
  { title: 'Estado', key: 'isActive' },
]

const fields = [
  {
    key: 'name',
    label: 'Nombre de la regla',
    rules: [formRules.required],
  },
  {
    key: 'matchText',
    label: 'El comercio o descripción contiene',
    rules: [formRules.required],
  },
  {
    key: 'categoryId',
    label: 'Categoría de gasto',
    type: 'select',
    items: () => categoryItems.value,
    noDataText: 'No existen categorías de gasto activas',
    rules: [formRules.required],
    md: 7,
  },
  {
    key: 'priority',
    label: 'Prioridad',
    type: 'number',
    rules: [
      formRules.required,
      (value) => Number.isInteger(Number(value)) || 'Debe ser un número entero.',
      (value) => Number(value) >= 1 || 'El mínimo es 1.',
    ],
    md: 5,
  },
  {
    key: 'isActive',
    label: 'Estado',
    type: 'boolean',
    defaultValue: true,
  },
]

onMounted(() => {
  categoriesStore.fetchAll()
  loadAi()
})

function formatRow(rule) {
  const category = categoriesStore.items.find((item) => item.id === rule.categoryId)

  return {
    ...rule,
    categoryName: category?.name || 'Categoría no disponible',
  }
}

function getFieldValue(value) {
  return value && typeof value === 'object' ? value.value : value
}

function preparePayload(payload) {
  return {
    ...payload,
    categoryId: getFieldValue(payload.categoryId),
    priority: Number(payload.priority),
    isActive: getFieldValue(payload.isActive),
  }
}
</script>
