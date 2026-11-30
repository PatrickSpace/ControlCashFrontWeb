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
    subtitle="La primera coincidencia asigna una categoría. Si ninguna coincide, selecciona la categoría manualmente."
    title="Categorías de correos"
  >
    <template #filters>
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
import { computed, onMounted } from 'vue'

import CrudPage from '../components/crud/CrudPage.vue'
import { useCategoriesStore } from '../stores/categories'
import { useGmailCategoryRulesStore } from '../stores/gmailCategoryRules'
import { createEmptyGmailCategoryRule } from '../utils/gmailCategoryRulesModel'
import { formRules } from '../utils/formRules'

const categoriesStore = useCategoriesStore()
const rulesStore = useGmailCategoryRulesStore()
const createDefaults = createEmptyGmailCategoryRule()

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
