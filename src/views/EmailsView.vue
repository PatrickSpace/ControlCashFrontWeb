<template>
  <v-container class="controlcash-page-container controlcash-emails-page pa-4 pa-md-8" fluid>
    <v-row align="center" class="mb-4" density="comfortable">
      <v-col cols="12">
        <div class="d-flex align-center ga-3">
          <v-avatar color="primary" rounded="lg" size="44">
            <v-icon icon="mdi-email-multiple-outline" size="26" />
          </v-avatar>
          <div class="controlcash-title-block">
            <div class="text-headline-small font-weight-bold">Correos</div>
            <div class="text-body-medium text-medium-emphasis">
              Analiza correos de Gmail y revisa los gastos antes de importarlos.
            </div>
          </div>
        </div>
      </v-col>
    </v-row>

    <GmailFilterRulesPanel @rules-changed="handleRulesChanged" />

    <v-card class="controlcash-panel mb-5" elevation="0">
      <v-card-title class="controlcash-card-title px-5 py-4">
        <div class="d-flex align-center ga-3">
          <v-icon color="primary" icon="mdi-calendar-search" />
          <span>Periodo de consulta</span>
        </div>
      </v-card-title>

      <v-card-text class="pa-5">
        <v-alert
          v-if="!authStore.gmailConnectionInitialized"
          class="mb-5"
          color="info"
          icon="mdi-google"
          variant="tonal"
        >
          Comprobando la conexión con Gmail...
        </v-alert>

        <v-alert
          v-else-if="!authStore.gmailConnected"
          class="mb-5"
          color="warning"
          icon="mdi-google"
          variant="tonal"
        >
          <div class="d-flex flex-column flex-sm-row align-sm-center ga-3">
            <span>Autoriza Gmail para poder consultar tus correos.</span>
            <v-spacer />
            <v-btn
              color="warning"
              :loading="authorizingGmail"
              prepend-icon="mdi-google"
              variant="tonal"
              @click="authorizeGmail"
            >
              Autorizar Gmail
            </v-btn>
          </div>
        </v-alert>

        <v-alert
          v-else
          class="mb-5"
          color="success"
          icon="mdi-google"
          variant="tonal"
        >
          <div class="d-flex flex-column flex-sm-row align-sm-center ga-3">
            <span>
              Gmail conectado<span v-if="authStore.gmailConnectionEmail">
                como {{ authStore.gmailConnectionEmail }}</span>.
            </span>
            <v-spacer />
            <v-btn
              color="success"
              :loading="authStore.gmailConnectionLoading"
              prepend-icon="mdi-link-off"
              variant="text"
              @click="disconnectGmail"
            >
              Desconectar
            </v-btn>
          </div>
        </v-alert>

        <v-form v-model="formValid" @submit.prevent="searchEmails">
          <v-row align="start" density="comfortable">
            <v-col cols="12" md="5" lg="4">
              <v-text-field
                v-model.number="days"
                class="controlcash-field"
                hint="Un día equivale a las últimas 24 horas."
                label="Cantidad de días"
                max="60"
                min="1"
                persistent-hint
                prepend-inner-icon="mdi-calendar-range"
                :rules="daysRules"
                step="1"
                type="number"
              />
            </v-col>

            <v-col cols="12" md="auto">
              <v-btn
                class="controlcash-emails-search-button"
                color="primary"
                :disabled="!formValid || !authStore.gmailConnected"
                :loading="loading"
                prepend-icon="mdi-text-box-search-outline"
                size="large"
                type="submit"
                variant="tonal"
              >
                Preparar vista previa
              </v-btn>
            </v-col>
          </v-row>
        </v-form>

        <v-alert
          v-if="error"
          class="mt-4"
          color="error"
          icon="mdi-alert-circle-outline"
          variant="tonal"
        >
          {{ error }}
        </v-alert>
      </v-card-text>
    </v-card>

    <v-card class="controlcash-panel" elevation="0">
      <v-card-title class="controlcash-card-title px-5 py-4">
        <div class="d-flex flex-wrap align-center ga-3">
          <div class="d-flex align-center ga-3">
            <v-icon color="primary" icon="mdi-table-eye" />
            <span>Vista previa de importación</span>
          </div>
          <v-spacer />
          <v-chip v-if="hasSearched" color="primary" size="small" variant="tonal">
            {{ previews.length }} analizados
          </v-chip>
          <v-chip v-if="result?.ready" color="success" size="small" variant="tonal">
            {{ result.ready }} listos
          </v-chip>
          <v-chip v-if="result?.duplicates" color="info" size="small" variant="tonal">
            {{ result.duplicates }} ya importados
          </v-chip>
          <v-chip v-if="result?.failed" color="warning" size="small" variant="tonal">
            {{ result.failed }} sin leer
          </v-chip>
          <v-chip
            v-if="result?.categoryReviews"
            color="warning"
            size="small"
            variant="tonal"
          >
            {{ result.categoryReviews }} categorías por revisar
          </v-chip>
        </div>
      </v-card-title>

      <v-card-text class="pa-0">
        <v-alert
          v-if="result"
          class="ma-5 mb-0"
          color="success"
          icon="mdi-filter-check-outline"
          variant="tonal"
        >
          <template v-if="result.previewOnly">
            Se aplicaron {{ result.activeRuleCount }} reglas: {{ result.matched }} correos
            coincidieron y {{ importablePreviews.length }} pueden revisarse para importar. Se
            usaron {{ result.activeCategoryCount }} categorías de gasto activas. Esta consulta no
            creó ninguna transacción.
          </template>
          <template v-else>
            Se importaron {{ result.imported }} transacciones. Los registros duplicados o que ya no
            cumplen las condiciones fueron omitidos.
          </template>
        </v-alert>

        <v-alert
          v-if="result?.categoryReviews"
          class="ma-5 mb-0"
          color="warning"
          icon="mdi-tag-alert-outline"
          variant="tonal"
        >
          {{ result.categoryReviews }} movimientos requieren revisar su categoría. Revisa o
          cambia su categoría en la tabla antes de importar.
        </v-alert>

        <div
          v-if="result?.previewOnly && importablePreviews.length"
          class="d-flex flex-column flex-sm-row align-sm-center ga-3 ma-5 mb-0"
        >
          <div class="text-body-medium text-medium-emphasis">
            Revisa la categoría de cada registro antes de continuar.
            <div v-if="previewFilter !== 'all'" class="text-caption mt-1">
              Importar incluye todas las transacciones preparadas, también las ocultas por el filtro.
            </div>
            <span v-if="missingCategorySelectionCount" class="text-warning">
              Faltan {{ missingCategorySelectionCount }} por elegir.
            </span>
          </div>
          <v-spacer />
          <v-btn
            color="primary"
            :disabled="missingCategorySelectionCount > 0"
            :loading="importing"
            prepend-icon="mdi-database-import-outline"
            variant="tonal"
            @click="importDialog = true"
          >
            Importar {{ importablePreviews.length }} transacciones
          </v-btn>
        </div>

        <v-alert
          v-if="result?.categoryFailures"
          class="ma-5 mb-0"
          color="error"
          icon="mdi-robot-off-outline"
          variant="tonal"
        >
          No se pudo determinar automáticamente la categoría de {{ result.categoryFailures }}
          correos. Elígela manualmente en la tabla antes de importar.
        </v-alert>

        <v-alert
          v-if="result?.missingAssociation"
          class="ma-5 mb-0"
          color="warning"
          icon="mdi-link-variant-off"
          variant="tonal"
        >
          {{ result.missingAssociation }} correos tienen datos válidos, pero su regla no apunta a
          una tarjeta o cuenta activa.
        </v-alert>

        <v-alert
          v-if="result?.unsupported"
          class="ma-5 mb-0"
          color="warning"
          icon="mdi-file-question-outline"
          variant="tonal"
        >
          {{ result.unsupported }} correos no corresponden a un formato BBVA, BCP o SIP compatible, o
          tienen datos incompletos.
        </v-alert>

        <v-alert
          v-if="result?.truncated"
          class="ma-5 mb-0"
          color="warning"
          icon="mdi-alert-outline"
          variant="tonal"
        >
          Se analizaron los primeros {{ result.processed }} correos coincidentes.
          <span v-if="result.remaining">Quedan {{ result.remaining }} sin analizar.</span>
        </v-alert>

        <div v-if="hasSearched" class="ma-5 mb-0">
          <v-select
            v-model="previewFilter"
            :items="previewFilterItems"
            label="Mostrar transacciones"
            prepend-inner-icon="mdi-filter-outline"
            variant="outlined"
            density="comfortable"
            hide-details
            data-testid="gmail-preview-filter"
          />
          <div class="text-caption text-medium-emphasis mt-2" role="status">
            {{ filteredPreviews.length }} de {{ previews.length }} correos analizados
          </div>
          <div v-if="previewFilter === 'lowAIConfidence'" class="text-caption text-medium-emphasis mt-1">
            Sugerencias originales de IA con confianza baja en la categoría.
          </div>
        </div>

        <div class="controlcash-emails-table-scroll">
          <v-data-table
            v-model:page="previewPage"
            class="controlcash-table controlcash-emails-table"
            density="comfortable"
            :headers="headers"
            :items="filteredPreviews"
            :items-per-page="15"
            :loading="loading"
            loading-text="Analizando correos y preparando transacciones..."
          >
          <template #item.status="{ item }">
            <v-chip
              :color="getStatusPresentation(getRawItem(item).status).color"
              :prepend-icon="getStatusPresentation(getRawItem(item).status).icon"
              size="small"
              variant="tonal"
            >
              {{ getStatusPresentation(getRawItem(item).status).label }}
            </v-chip>
          </template>

          <template #item.transactionDate="{ item }">
            <span v-if="getRawItem(item).transaction">
              {{ formatTransactionDate(getRawItem(item).transaction) }}
            </span>
            <span v-else class="text-medium-emphasis">—</span>
          </template>

          <template #item.merchant="{ item }">
            <div v-if="getRawItem(item).transaction" class="font-weight-medium">
              {{ getRawItem(item).transaction.merchant
                || getRawItem(item).transaction.description }}
            </div>
            <span v-else class="text-medium-emphasis">—</span>
          </template>

          <template #item.amount="{ item }">
            <span v-if="getRawItem(item).transaction" class="font-weight-bold text-no-wrap">
              {{ formatAmount(getRawItem(item).transaction) }}
            </span>
            <span v-else class="text-medium-emphasis">—</span>
          </template>

          <template #item.category="{ item }">
            <div v-if="canChooseCategory(getRawItem(item))" class="py-1">
              <v-select
                :aria-label="`Categoría para ${getRawItem(item).transaction.merchant || 'gasto'}`"
                class="controlcash-category-select"
                density="compact"
                hide-details
                :items="expenseCategoryItems"
                item-title="title"
                item-value="value"
                :model-value="categorySelections[getRawItem(item).id]"
                no-data-text="No existen categorías de gasto activas"
                :return-object="false"
                variant="outlined"
                @update:model-value="updateCategorySelection(getRawItem(item).id, $event)"
              />
              <div class="mt-1 text-caption text-medium-emphasis">
                {{ getCategorySelectionLabel(getRawItem(item)) }}
              </div>
            </div>
            <v-chip
              v-else-if="getRawItem(item).category"
              color="default"
              size="small"
              variant="tonal"
            >
              {{ getRawItem(item).category.name }}
            </v-chip>
            <span v-else class="text-medium-emphasis">—</span>
          </template>

          <template #item.bankCard="{ item }">
            <div v-if="getRawItem(item).transaction">
              <div class="font-weight-medium">{{ getRawItem(item).transaction.bank || 'Banco' }}</div>
              <div v-if="getRawItem(item).transaction.cardLastFour" class="text-caption">
                Tarjeta •••• {{ getRawItem(item).transaction.cardLastFour }}
              </div>
              <div v-if="getRawItem(item).transaction.bankOperationId" class="text-caption">
                Op. {{ getRawItem(item).transaction.bankOperationId }}
              </div>
            </div>
            <span v-else class="text-medium-emphasis">—</span>
          </template>

          <template #item.email="{ item }">
            <div class="controlcash-email-summary py-1">
              <div class="font-weight-medium text-truncate" :title="getRawItem(item).subject">
                {{ getRawItem(item).subject }}
              </div>
              <div class="text-caption text-medium-emphasis text-truncate" :title="getRawItem(item).from">
                {{ getRawItem(item).from }}
              </div>
              <div class="text-caption text-medium-emphasis">
                Recibido {{ formatReceivedAt(getRawItem(item).receivedAt) }}
              </div>
            </div>
          </template>

          <template #item.matchedRule="{ item }">
            <div v-if="getRawItem(item).matchedRule" class="py-1">
              <v-chip color="primary" size="small" variant="tonal">
                {{ getRawItem(item).matchedRule.name }}
              </v-chip>
              <div
                class="mt-1 text-caption"
                :class="getRawItem(item).matchedRule.associationValid === false
                  ? 'text-warning'
                  : 'text-medium-emphasis'"
              >
                {{ getAssociationLabel(getRawItem(item)) }}
              </div>
            </div>
            <span v-else class="text-medium-emphasis">—</span>
          </template>

          <template #item.actions="{ item }">
            <div class="d-flex justify-end">
              <v-btn
                color="primary"
                prepend-icon="mdi-eye-outline"
                size="small"
                variant="tonal"
                @click="openEmail(getRawItem(item))"
              >
                Ver correo
              </v-btn>
            </div>
          </template>

          <template #no-data>
            <div class="pa-10 text-center text-medium-emphasis">
              <v-icon
                class="mb-3"
                :icon="hasSearched ? 'mdi-email-off-outline' : 'mdi-email-search-outline'"
                size="44"
              />
              <div>
                {{ hasSearched
                  ? getEmptyResultsMessage()
                  : 'Selecciona la cantidad de días y ejecuta la consulta.' }}
              </div>
            </div>
          </template>
          </v-data-table>
        </div>
      </v-card-text>
    </v-card>

    <v-dialog v-model="importDialog" max-width="520" :persistent="importing">
      <v-card class="controlcash-panel" elevation="0">
        <v-card-title class="controlcash-card-title px-5 py-4">
          Confirmar importación
        </v-card-title>
        <v-card-text class="px-5 pt-5">
          Se crearán {{ importablePreviews.length }} transacciones con las categorías elegidas,
          incluidas las ocultas por el filtro. Firebase volverá a validar cada correo y omitirá los duplicados.
        </v-card-text>
        <v-card-actions class="px-5 pb-5">
          <v-spacer />
          <v-btn :disabled="importing" variant="text" @click="importDialog = false">
            Cancelar
          </v-btn>
          <v-btn
            color="primary"
            :loading="importing"
            prepend-icon="mdi-database-import-outline"
            variant="tonal"
            @click="importTransactions"
          >
            Importar
          </v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <v-dialog
      v-model="emailDialog"
      :fullscreen="mobile"
      max-width="1100"
      scrollable
      transition="dialog-bottom-transition"
    >
      <v-card class="controlcash-panel controlcash-dialog-panel" elevation="0">
        <v-card-title class="controlcash-card-title px-4 px-md-6 py-4">
          <div class="d-flex align-center ga-3 min-width-0">
            <v-avatar color="primary" rounded="lg" size="40" variant="tonal">
              <v-icon icon="mdi-email-open-outline" />
            </v-avatar>
            <div class="controlcash-email-dialog-title min-width-0">
              <div class="text-title-medium text-truncate">
                {{ selectedEmail?.subject || 'Correo' }}
              </div>
              <div class="text-body-small text-medium-emphasis text-truncate">
                {{ selectedEmail?.from }}
              </div>
            </div>
            <v-spacer />
            <v-btn
              aria-label="Cerrar correo"
              icon="mdi-close"
              variant="text"
              @click="emailDialog = false"
            />
          </div>
        </v-card-title>

        <v-card-text class="controlcash-email-dialog-body pa-3 pa-md-5">
          <div v-if="bodyLoading" class="controlcash-email-loading">
            <v-progress-circular color="primary" indeterminate size="48" />
            <div class="mt-4 text-medium-emphasis">Recuperando el contenido...</div>
          </div>

          <v-alert
            v-else-if="bodyError"
            color="error"
            icon="mdi-alert-circle-outline"
            variant="tonal"
          >
            {{ bodyError }}
          </v-alert>

          <template v-else>
            <v-alert
              v-if="selectedBodyTruncated"
              class="mb-3"
              color="warning"
              density="compact"
              variant="tonal"
            >
              El cuerpo era demasiado grande y la vista previa fue truncada.
            </v-alert>
            <iframe
              class="controlcash-email-frame"
              referrerpolicy="no-referrer"
              sandbox=""
              :srcdoc="previewDocument"
              title="Vista previa del correo"
            />
          </template>
        </v-card-text>
      </v-card>
    </v-dialog>
  </v-container>
</template>

<script setup>
import { formatMoney } from '../utils/moneyFormatter.js'
import { computed, onMounted, ref, watch } from 'vue'
import { gmailPreviewFilters, matchesGmailPreviewFilter } from '../utils/gmailPreviewFilters.js'
import { useDisplay } from 'vuetify'

import GmailFilterRulesPanel from '../components/gmail/GmailFilterRulesPanel.vue'
import { getGmailEmailHtml } from '../services/gmailEmailsService'
import { importGmailExpenseTransactions } from '../services/gmailImportService'
import { useAccountsStore } from '../stores/accounts'
import { useAuthStore } from '../stores/auth'
import { useCardsStore } from '../stores/cards'
import { useCategoriesStore } from '../stores/categories'
import { useNotificationStore } from '../stores/notifications'

const { mobile } = useDisplay()
const accountsStore = useAccountsStore()
const authStore = useAuthStore()
const cardsStore = useCardsStore()
const categoriesStore = useCategoriesStore()
const notificationStore = useNotificationStore()
const days = ref(1)
const formValid = ref(false)
const loading = ref(false)
const importing = ref(false)
const authorizingGmail = ref(false)
const error = ref('')
const result = ref(null)
const hasSearched = ref(false)
const importDialog = ref(false)
const emailDialog = ref(false)
const selectedEmail = ref(null)
const selectedEmailHtml = ref('')
const selectedBodyTruncated = ref(false)
const bodyLoading = ref(false)
const bodyError = ref('')
const emailHtmlCache = new Map()
const categorySelections = ref({})
const previewFilter = ref('all')
const previewPage = ref(1)
const changedCategorySelections = ref(new Set())

const headers = [
  { title: 'Estado', key: 'status', sortable: false, width: 160 },
  { title: 'Fecha del gasto', key: 'transactionDate', sortable: false, width: 160 },
  { title: 'Comercio', key: 'merchant', sortable: false, width: 220 },
  { title: 'Monto', key: 'amount', align: 'end', sortable: false, width: 140 },
  { title: 'Categoría', key: 'category', sortable: false, width: 210 },
  { title: 'Banco / tarjeta', key: 'bankCard', sortable: false, width: 170 },
  { title: 'Regla aplicada', key: 'matchedRule', sortable: false, width: 200 },
  { title: 'Correo', key: 'email', sortable: false, width: 320 },
  { title: '', key: 'actions', align: 'end', sortable: false, width: 150 },
]

const daysRules = [
  (value) => value !== '' && value !== null && value !== undefined || 'Ingresa la cantidad de días.',
  (value) => Number.isInteger(Number(value)) || 'La cantidad debe ser un número entero.',
  (value) => Number(value) >= 1 || 'El mínimo es 1 día.',
  (value) => Number(value) <= 60 || 'El máximo es 60 días.',
]

const previews = computed(() =>
  Array.isArray(result.value?.previews) ? result.value.previews : [],
)
const expenseCategories = computed(() =>
  categoriesStore.activeCategories.filter((category) =>
    (category.type || 'expense') === 'expense',
  ),
)
const expenseCategoryItems = computed(() => expenseCategories.value.map((category) => ({
  title: category.name,
  value: category.id,
})))
const activeExpenseCategoryIds = computed(() =>
  new Set(expenseCategories.value.map((category) => category.id)),
)
const filteredPreviews = computed(() => previews.value.filter((preview) =>
  matchesGmailPreviewFilter(preview, previewFilter.value, categorySelections.value, activeExpenseCategoryIds.value),
))
const previewFilterItems = computed(() => gmailPreviewFilters.map((filter) => ({
  ...filter,
  title: `${filter.title} (${previews.value.filter((preview) =>
    matchesGmailPreviewFilter(preview, filter.value, categorySelections.value, activeExpenseCategoryIds.value),
  ).length})`,
})))
watch([previewFilter, result], () => { previewPage.value = 1 })

const importablePreviews = computed(() => previews.value.filter(canChooseCategory))
const missingCategorySelectionCount = computed(() =>
  importablePreviews.value.filter((preview) =>
    !activeExpenseCategoryIds.value.has(categorySelections.value[preview.id]),
  ).length,
)
const previewDocument = computed(() => buildIsolatedEmailDocument(selectedEmailHtml.value))

onMounted(async () => {
  const [, connectionResult] = await Promise.allSettled([
    categoriesStore.fetchAll(),
    authStore.refreshGmailConnection(),
  ])

  if (connectionResult.status === 'rejected') {
    error.value = authStore.error || 'No se pudo comprobar la conexión con Gmail.'
  }
})

async function authorizeGmail() {
  authorizingGmail.value = true
  error.value = ''

  try {
    await authStore.authorizeGmail()
    notificationStore.success('Gmail fue autorizado correctamente.')
  } catch {
    error.value = authStore.error || 'No se pudo autorizar Gmail.'
  } finally {
    authorizingGmail.value = false
  }
}

async function disconnectGmail() {
  const confirmed = window.confirm(
    '¿Quieres desconectar Gmail? Tendrás que autorizarlo nuevamente para consultar correos.',
  )
  if (!confirmed) return

  error.value = ''

  try {
    await authStore.disconnectGmail()
    result.value = null
    hasSearched.value = false
    notificationStore.success('Gmail fue desconectado correctamente.')
  } catch {
    error.value = authStore.error || 'No se pudo desconectar Gmail.'
  }
}

async function searchEmails() {
  const normalizedDays = Number(days.value)

  if (!Number.isInteger(normalizedDays) || normalizedDays < 1 || normalizedDays > 60) {
    error.value = 'La cantidad de días debe ser un entero entre 1 y 60.'
    return
  }

  if (!authStore.gmailConnected) {
    error.value = 'Autoriza Gmail antes de ejecutar la consulta.'
    return
  }

  loading.value = true
  error.value = ''
  result.value = null

  try {
    await categoriesStore.fetchAll()
    result.value = await importGmailExpenseTransactions({
      days: normalizedDays,
      maxResults: 100,
      previewOnly: true,
    })
    initializeCategorySelections(result.value?.previews)
    hasSearched.value = true
  } catch (requestError) {
    handleGmailError(requestError, 'No se pudieron recuperar los correos.')
  } finally {
    loading.value = false
  }
}

async function importTransactions() {
  if (!importablePreviews.value.length || missingCategorySelectionCount.value > 0) {
    error.value = 'Elige una categoría válida para cada transacción antes de importar.'
    importDialog.value = false
    return
  }

  importing.value = true
  error.value = ''

  try {
    result.value = await importGmailExpenseTransactions({
      days: Number(days.value),
      items: importablePreviews.value.map((preview) => ({
        gmailMessageId: preview.id,
        categoryId: categorySelections.value[preview.id],
      })),
      maxResults: 100,
      previewOnly: false,
    })
    initializeCategorySelections(result.value?.previews)
    importDialog.value = false
    notificationStore.success(
      `Se importaron ${result.value.imported} transacciones correctamente.`,
    )
  } catch (requestError) {
    importDialog.value = false
    handleGmailError(requestError, 'No se pudieron importar las transacciones.')
  } finally {
    importing.value = false
  }
}

async function openEmail(email) {
  selectedEmail.value = email
  selectedEmailHtml.value = ''
  selectedBodyTruncated.value = false
  bodyLoading.value = false
  bodyError.value = ''
  emailDialog.value = true

  const cachedBody = emailHtmlCache.get(email.id)
  if (cachedBody) {
    selectedEmailHtml.value = cachedBody.html
    selectedBodyTruncated.value = cachedBody.truncated
    return
  }

  bodyLoading.value = true

  try {
    const body = await getGmailEmailHtml({
      messageId: email.id,
    })
    const cachedValue = {
      html: body.html || '<p>El correo no contiene contenido visible.</p>',
      truncated: Boolean(body.truncated),
    }
    emailHtmlCache.set(email.id, cachedValue)
    if (selectedEmail.value?.id === email.id) {
      selectedEmailHtml.value = cachedValue.html
      selectedBodyTruncated.value = cachedValue.truncated
    }
  } catch (requestError) {
    if (selectedEmail.value?.id === email.id) {
      handleGmailError(requestError, 'No se pudo recuperar el contenido del correo.', true)
    }
  } finally {
    if (selectedEmail.value?.id === email.id) {
      bodyLoading.value = false
    }
  }
}

function handleGmailError(requestError, fallbackMessage, forBody = false) {
  const reason = requestError?.details?.reason || ''
  const requiresReauthorization = [
    'gmail-not-connected',
    'gmail-reauthorization-required',
  ].includes(reason)
  const message = requiresReauthorization
    ? 'La autorización de Gmail venció. Vuelve a autorizar el acceso.'
    : requestError?.message || fallbackMessage

  if (requiresReauthorization) {
    authStore.requireGmailReauthorization()
  }

  if (forBody) {
    bodyError.value = message
  } else {
    error.value = message
  }
}

function formatReceivedAt(value) {
  if (!value) return 'Fecha desconocida'

  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'Fecha desconocida'

  return new Intl.DateTimeFormat('es-PE', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date)
}

function formatTransactionDate(transaction) {
  const [year, month, day] = String(transaction?.date || '').split('-')
  if (!year || !month || !day) return 'Fecha desconocida'

  const time = String(transaction.time || '').slice(0, 5)
  return `${day}/${month}/${year}${time ? ` ${time}` : ''}`
}

function formatAmount(transaction) {
  const currency = transaction?.currency === 'USD' ? 'USD' : 'PEN'
  return formatMoney(transaction?.amount, currency)
}

function getStatusPresentation(status) {
  const presentations = {
    ready: { label: 'Listo', color: 'success', icon: 'mdi-check-circle-outline' },
    imported: { label: 'Importado', color: 'success', icon: 'mdi-check-all' },
    duplicate: { label: 'Ya importado', color: 'info', icon: 'mdi-content-duplicate' },
    'missing-association': { label: 'Sin asociación', color: 'warning', icon: 'mdi-link-off' },
    'needs-review': { label: 'Requiere revisión', color: 'warning', icon: 'mdi-eye-check-outline' },
    'needs-category-review': { label: 'Revisar categoría', color: 'warning', icon: 'mdi-tag-alert-outline' },
    'missing-category': { label: 'Sin categoría', color: 'error', icon: 'mdi-tag-off-outline' },
    'category-classification-error': { label: 'Error de categoría', color: 'error', icon: 'mdi-robot-off-outline' },
    'missing-fields': { label: 'Datos incompletos', color: 'error', icon: 'mdi-table-alert' },
    'unsupported-event': { label: 'Evento no compatible', color: 'default', icon: 'mdi-cancel' },
    'processing-error': { label: 'Error de lectura', color: 'error', icon: 'mdi-alert-circle-outline' },
  }

  return presentations[status]
    || { label: 'No compatible', color: 'default', icon: 'mdi-help-circle-outline' }
}

function getCategorySourceLabel(category) {
  if (category.source === 'rule') {
    return category.ruleName ? `Regla: ${category.ruleName}` : 'Regla personalizada'
  }

  const confidenceLabels = {
    high: 'alta',
    medium: 'media',
    low: 'baja',
  }

  return `Clasificación anterior · confianza ${confidenceLabels[category.confidence] || 'desconocida'}`
}

function canChooseCategory(preview) {
  if (!preview?.transaction || !preview?.association) return false

  return !['duplicate', 'imported'].includes(preview.status)
}

function initializeCategorySelections(items) {
  const selections = {}

  for (const preview of Array.isArray(items) ? items : []) {
    if (!canChooseCategory(preview)) continue
    selections[preview.id] = preview.category?.id || null
  }

  categorySelections.value = selections
  changedCategorySelections.value = new Set()
}

function updateCategorySelection(previewId, categoryId) {
  categorySelections.value = {
    ...categorySelections.value,
    [previewId]: categoryId,
  }
  const changedSelections = new Set(changedCategorySelections.value)
  changedSelections.add(previewId)
  changedCategorySelections.value = changedSelections
}

function getCategorySelectionLabel(preview) {
  if (changedCategorySelections.value.has(preview.id)) {
    return 'Categoría elegida para importar'
  }

  if (preview.category) return getCategorySourceLabel(preview.category)
  return 'Selecciona una categoría'
}

function getAssociationLabel(preview) {
  const rule = preview?.matchedRule
  if (!rule?.associationValid) return 'Asociación no disponible'

  if (rule.associationType === 'card') {
    const card = cardsStore.items.find((item) => item.id === rule.associationId)
    return card ? `${card.name} - ${card.bank}` : 'Tarjeta asociada'
  }

  if (rule.associationType === 'account') {
    const account = accountsStore.items.find((item) => item.id === rule.associationId)
    return account?.name || 'Cuenta asociada'
  }

  return 'Sin asociación'
}

function getRawItem(item) {
  return item?.raw || item
}

function handleRulesChanged() {
  result.value = null
  hasSearched.value = false
  categorySelections.value = {}
  changedCategorySelections.value = new Set()
  importDialog.value = false
  emailHtmlCache.clear()
}

function getEmptyResultsMessage() {
  return previews.value.length && previewFilter.value !== 'all'
    ? 'No hay transacciones para este filtro.'
    : 'Ningún correo del periodo coincide con tus reglas activas.'
}

function buildIsolatedEmailDocument(html) {
  const contentSecurityPolicy = [
    "default-src 'none'",
    "img-src data:",
    "style-src 'unsafe-inline'",
    "font-src data:",
    "form-action 'none'",
    "base-uri 'none'",
  ].join('; ')
  const securityHead = `
    <meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="${contentSecurityPolicy}">
    <meta name="referrer" content="no-referrer">
    <style>
      html, body { margin: 0; min-height: 100%; background: #fff; color: #111; }
      body { box-sizing: border-box; padding: 16px; overflow-wrap: anywhere; }
      img { max-width: 100%; height: auto; }
      a { pointer-events: none !important; cursor: default !important; }
    </style>`

  if (/<head(?:\s[^>]*)?>/i.test(html)) {
    return html.replace(/<head(?:\s[^>]*)?>/i, (head) => `${head}${securityHead}`)
  }

  return `<!doctype html><html><head>${securityHead}</head><body>${html}</body></html>`
}
</script>

<style scoped>
.controlcash-emails-page {
  max-width: 1440px;
  min-width: 0;
  overflow-x: clip;
  width: 100%;
}

.controlcash-emails-search-button {
  min-height: 48px;
}

.controlcash-emails-table {
  min-width: 1710px;
}

.controlcash-category-select {
  min-width: 190px;
}

.controlcash-emails-table-scroll {
  max-width: 100%;
  min-width: 0;
  overflow-x: auto;
  width: 100%;
}

.controlcash-email-summary {
  max-width: 320px;
  overflow: hidden;
}

.controlcash-email-dialog-title,
.min-width-0 {
  min-width: 0;
}

.controlcash-email-dialog-body {
  min-height: min(70vh, 720px);
}

.controlcash-email-loading {
  align-items: center;
  display: flex;
  flex-direction: column;
  justify-content: center;
  min-height: 420px;
}

.controlcash-email-frame {
  background: white;
  border: 0;
  border-radius: 8px;
  display: block;
  height: min(70vh, 760px);
  width: 100%;
}

@media (min-width: 960px) {
  .controlcash-emails-search-button {
    margin-top: 2px;
  }
}

@media (max-width: 600px) {
  .controlcash-email-dialog-body {
    min-height: 0;
  }

  .controlcash-email-frame {
    border-radius: 0;
    height: calc(100svh - 110px);
  }
}
</style>
