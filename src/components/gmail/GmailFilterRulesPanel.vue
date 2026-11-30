<template>
  <v-card class="controlcash-panel mb-5" elevation="0">
    <v-card-title class="controlcash-card-title px-5 py-4">
      <div class="d-flex flex-wrap align-center ga-3 w-100">
        <div class="d-flex align-center ga-3">
          <v-icon color="primary" icon="mdi-filter-cog-outline" />
          <span>Reglas de filtrado</span>
        </div>
        <v-spacer />
        <v-chip color="primary" size="small" variant="tonal">
          {{ activeRuleCount }} activas
        </v-chip>
        <v-btn
          color="primary"
          prepend-icon="mdi-plus"
          size="small"
          variant="tonal"
          @click="openCreate"
        >
          Nueva regla
        </v-btn>
      </div>
    </v-card-title>

    <v-card-text class="pa-5">
      <v-alert
        class="mb-4"
        color="info"
        density="comfortable"
        icon="mdi-sort-numeric-ascending"
        variant="tonal"
      >
        Las reglas se evalúan de arriba hacia abajo. La primera coincidencia define la tarjeta o
        cuenta asociada al correo.
      </v-alert>

      <div v-if="loading && rules.length === 0" class="py-8 text-center">
        <v-progress-circular color="primary" indeterminate />
      </div>

      <v-alert
        v-else-if="loadError"
        color="error"
        icon="mdi-alert-circle-outline"
        variant="tonal"
      >
        {{ loadError }}
      </v-alert>

      <div v-else-if="rules.length === 0" class="controlcash-rules-empty pa-6 text-center">
        <v-icon class="mb-3" color="primary" icon="mdi-filter-plus-outline" size="42" />
        <div class="text-title-medium">Aún no tienes reglas</div>
        <div class="mt-1 text-body-medium text-medium-emphasis">
          Mientras no existan reglas activas, la consulta mostrará todos los correos del periodo.
        </div>
      </div>

      <div v-else class="d-flex flex-column ga-3">
        <v-card
          v-for="(rule, index) in rules"
          :key="rule.id"
          class="controlcash-rule-item"
          variant="outlined"
        >
          <v-card-text class="pa-4">
            <div class="d-flex flex-column flex-md-row align-md-center ga-4">
              <div class="d-flex align-start ga-3 flex-grow-1 min-width-0">
                <v-avatar color="primary" size="36" variant="tonal">
                  {{ index + 1 }}
                </v-avatar>
                <div class="min-width-0">
                  <div class="d-flex flex-wrap align-center ga-2">
                    <span class="text-title-medium font-weight-bold">{{ rule.name }}</span>
                    <v-chip
                      :color="rule.enabled !== false ? 'success' : 'default'"
                      size="x-small"
                      variant="tonal"
                    >
                      {{ rule.enabled !== false ? 'Activa' : 'Inactiva' }}
                    </v-chip>
                    <v-chip v-if="rule.bank" size="x-small" variant="tonal">
                      {{ rule.bank }}
                    </v-chip>
                  </div>
                  <div class="controlcash-rule-summary mt-1 text-body-small text-medium-emphasis">
                    {{ getSenderSummary(rule) }} · {{ getSubjectSummary(rule) }}
                  </div>
                  <div class="mt-2 d-flex align-center ga-2 text-body-small">
                    <v-icon :icon="getAssociationIcon(rule)" size="18" />
                    <span>{{ getAssociationLabel(rule) }}</span>
                  </div>
                </div>
              </div>

              <div class="d-flex align-center justify-end ga-1">
                <v-btn
                  :aria-label="`Subir ${rule.name}`"
                  :disabled="index === 0 || loading"
                  icon="mdi-arrow-up"
                  size="small"
                  variant="text"
                  @click="moveRule(index, -1)"
                />
                <v-btn
                  :aria-label="`Bajar ${rule.name}`"
                  :disabled="index === rules.length - 1 || loading"
                  icon="mdi-arrow-down"
                  size="small"
                  variant="text"
                  @click="moveRule(index, 1)"
                />
                <v-btn
                  :aria-label="`Editar ${rule.name}`"
                  color="primary"
                  icon="mdi-pencil-outline"
                  size="small"
                  variant="text"
                  @click="openEdit(rule)"
                />
                <v-btn
                  :aria-label="`Eliminar ${rule.name}`"
                  color="error"
                  icon="mdi-delete-outline"
                  size="small"
                  variant="text"
                  @click="openDelete(rule)"
                />
              </div>
            </div>
          </v-card-text>
        </v-card>
      </div>
    </v-card-text>
  </v-card>

  <v-dialog
    v-model="formDialog"
    :fullscreen="mobile"
    max-width="780"
    :persistent="saving"
    scrollable
    transition="dialog-bottom-transition"
  >
    <v-card class="controlcash-panel controlcash-dialog-panel" elevation="0">
      <v-card-title class="controlcash-card-title px-4 px-md-6 py-5">
        {{ editingRule ? 'Editar regla' : 'Nueva regla de filtrado' }}
      </v-card-title>

      <v-card-text class="pa-4 pa-md-6">
        <v-form ref="formRef" v-model="formValid" @submit.prevent="save">
          <v-row>
            <v-col cols="12" md="7">
              <v-text-field
                v-model="form.name"
                class="controlcash-field"
                counter="80"
                label="Nombre de la regla"
                :rules="requiredRules"
              />
            </v-col>
            <v-col cols="12" md="5">
              <v-text-field
                v-model="form.bank"
                class="controlcash-field"
                counter="80"
                label="Banco (opcional)"
              />
            </v-col>

            <v-col cols="12">
              <v-switch
                v-model="form.enabled"
                color="primary"
                hide-details
                label="Regla activa"
              />
            </v-col>

            <v-col cols="12" md="6">
              <v-combobox
                v-model="form.senderEmails"
                chips
                closable-chips
                class="controlcash-field"
                clearable
                hint="Escribe un correo y presiona Enter."
                label="Correos remitentes"
                multiple
                persistent-hint
                :rules="listRules"
              />
            </v-col>
            <v-col cols="12" md="6">
              <v-combobox
                v-model="form.senderDomains"
                chips
                closable-chips
                class="controlcash-field"
                clearable
                hint="Ejemplo: banco.pe. También admite subdominios."
                label="Dominios remitentes"
                multiple
                persistent-hint
                :rules="listRules"
              />
            </v-col>

            <v-col cols="12">
              <v-checkbox
                v-model="form.useExactSubject"
                color="primary"
                hide-details
                label="El asunto siempre será exactamente el mismo"
              />
              <div class="ml-10 text-body-small text-medium-emphasis">
                Ignora mayúsculas y espacios repetidos; conserva acentos y puntuación.
              </div>
            </v-col>

            <v-col v-if="form.useExactSubject" cols="12">
              <v-text-field
                v-model="form.exactSubject"
                class="controlcash-field"
                counter="250"
                label="Asunto exacto"
                :rules="requiredRules"
              />
            </v-col>

            <template v-else>
              <v-col cols="12" md="6">
                <v-combobox
                  v-model="form.subjectIncludesAny"
                  chips
                  closable-chips
                  class="controlcash-field"
                  clearable
                  hint="Basta con que coincida una palabra o frase."
                  label="El asunto contiene alguna"
                  multiple
                  persistent-hint
                  :rules="listRules"
                />
              </v-col>
              <v-col cols="12" md="6">
                <v-combobox
                  v-model="form.subjectExcludesAny"
                  chips
                  closable-chips
                  class="controlcash-field"
                  clearable
                  hint="Si coincide alguna, el correo se descarta."
                  label="Excluir si el asunto contiene"
                  multiple
                  persistent-hint
                  :rules="listRules"
                />
              </v-col>
            </template>

            <v-col cols="12" md="5">
              <v-select
                v-model="form.associationType"
                class="controlcash-field"
                :items="associationTypeItems"
                item-title="title"
                item-value="value"
                label="Asociar a"
                :return-object="false"
                @update:model-value="handleAssociationTypeChange"
              />
            </v-col>
            <v-col v-if="form.associationType" cols="12" md="7">
              <v-select
                v-model="form.associationId"
                class="controlcash-field"
                :items="associationItems"
                item-title="title"
                item-value="value"
                :label="form.associationType === 'card' ? 'Tarjeta' : 'Cuenta'"
                no-data-text="No existen opciones activas"
                :return-object="false"
                :rules="requiredRules"
              />
            </v-col>
          </v-row>

          <v-alert
            v-if="formError"
            class="mt-2"
            color="error"
            icon="mdi-alert-circle-outline"
            variant="tonal"
          >
            {{ formError }}
          </v-alert>
        </v-form>
      </v-card-text>

      <v-card-actions class="px-4 px-md-6 pb-4 pb-md-6">
        <v-spacer />
        <v-btn :disabled="saving" variant="text" @click="formDialog = false">
          Cancelar
        </v-btn>
        <v-btn
          color="primary"
          :disabled="!formValid || saving"
          :loading="saving"
          variant="tonal"
          @click="save"
        >
          Guardar regla
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>

  <v-dialog v-model="deleteDialog" max-width="440">
    <v-card class="controlcash-panel" elevation="0">
      <v-card-title class="text-title-large px-5 pt-5">Eliminar regla</v-card-title>
      <v-card-text class="px-5">
        Se eliminará “{{ deletingRule?.name }}”. Los correos ya existentes no serán modificados.
      </v-card-text>
      <v-card-actions class="px-5 pb-5">
        <v-spacer />
        <v-btn :disabled="saving" variant="text" @click="deleteDialog = false">
          Cancelar
        </v-btn>
        <v-btn color="error" :loading="saving" variant="tonal" @click="removeRule">
          Eliminar
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script setup>
import { computed, onMounted, reactive, ref } from 'vue'
import { useDisplay } from 'vuetify'

import { gmailFilterRulesService } from '../../services/gmailFilterRulesService'
import { useAccountsStore } from '../../stores/accounts'
import { useCardsStore } from '../../stores/cards'
import { useNotificationStore } from '../../stores/notifications'
import { getFirestoreErrorMessage } from '../../utils/firestoreErrors'
import { createEmptyGmailFilterRule } from '../../utils/gmailFilterRulesModel'

const emit = defineEmits(['rules-changed'])
const { mobile } = useDisplay()
const accountsStore = useAccountsStore()
const cardsStore = useCardsStore()
const notificationStore = useNotificationStore()
const rules = ref([])
const loading = ref(false)
const saving = ref(false)
const loadError = ref('')
const formError = ref('')
const formDialog = ref(false)
const deleteDialog = ref(false)
const editingRule = ref(null)
const deletingRule = ref(null)
const formValid = ref(false)
const formRef = ref(null)
const form = reactive(createEmptyGmailFilterRule())

const requiredRules = [
  (value) => Boolean(String(value || '').trim()) || 'Este campo es obligatorio.',
]
const listRules = [
  (value) => !Array.isArray(value) || value.length <= 20 || 'El máximo es 20 valores.',
]
const associationTypeItems = [
  { title: 'Sin asociación', value: null },
  { title: 'Tarjeta de crédito', value: 'card' },
  { title: 'Cuenta', value: 'account' },
]

const activeRuleCount = computed(() =>
  rules.value.filter((rule) => rule.enabled !== false).length,
)
const cardItems = computed(() => cardsStore.activeCards.map((card) => ({
  title: `${card.name} - ${card.bank}`,
  value: card.id,
})))
const accountItems = computed(() => accountsStore.activeAccounts.map((account) => ({
  title: account.name,
  value: account.id,
})))
const associationItems = computed(() =>
  form.associationType === 'card' ? cardItems.value : accountItems.value,
)

onMounted(async () => {
  await Promise.allSettled([
    accountsStore.fetchAll(),
    cardsStore.fetchAll(),
  ])
  await reloadRules()
})

async function reloadRules() {
  loading.value = true
  loadError.value = ''

  try {
    rules.value = await gmailFilterRulesService.list()
  } catch (error) {
    loadError.value = getFirestoreErrorMessage(error)
  } finally {
    loading.value = false
  }
}

function resetForm(source = {}) {
  const defaults = createEmptyGmailFilterRule()
  Object.assign(form, defaults, source, {
    senderEmails: [...(source.senderEmails || defaults.senderEmails)],
    senderDomains: [...(source.senderDomains || defaults.senderDomains)],
    subjectIncludesAny: [...(source.subjectIncludesAny || defaults.subjectIncludesAny)],
    subjectExcludesAny: [...(source.subjectExcludesAny || defaults.subjectExcludesAny)],
  })
}

function openCreate() {
  editingRule.value = null
  formError.value = ''
  resetForm()
  formDialog.value = true
}

function openEdit(rule) {
  editingRule.value = rule
  formError.value = ''
  resetForm(rule)
  formDialog.value = true
}

function openDelete(rule) {
  deletingRule.value = rule
  deleteDialog.value = true
}

async function save() {
  const validation = await formRef.value?.validate()
  if (validation && !validation.valid) return

  saving.value = true
  formError.value = ''

  try {
    if (editingRule.value) {
      await gmailFilterRulesService.update(editingRule.value.id, {
        ...form,
        priority: editingRule.value.priority,
      })
    } else {
      await gmailFilterRulesService.create(form)
    }

    await reloadRules()
    formDialog.value = false
    notificationStore.success('La regla se guardó correctamente.')
    emit('rules-changed')
  } catch (error) {
    formError.value = getFirestoreErrorMessage(error)
  } finally {
    saving.value = false
  }
}

async function removeRule() {
  if (!deletingRule.value) return
  saving.value = true

  try {
    await gmailFilterRulesService.remove(deletingRule.value.id)
    await reloadRules()
    deleteDialog.value = false
    deletingRule.value = null
    notificationStore.success('La regla fue eliminada.')
    emit('rules-changed')
  } catch (error) {
    notificationStore.error(getFirestoreErrorMessage(error))
  } finally {
    saving.value = false
  }
}

async function moveRule(index, direction) {
  const targetIndex = index + direction
  if (targetIndex < 0 || targetIndex >= rules.value.length) return

  const orderedRules = [...rules.value]
  const [movedRule] = orderedRules.splice(index, 1)
  orderedRules.splice(targetIndex, 0, movedRule)
  loading.value = true

  try {
    rules.value = await gmailFilterRulesService.reorder(orderedRules)
    emit('rules-changed')
  } catch (error) {
    notificationStore.error(getFirestoreErrorMessage(error))
  } finally {
    loading.value = false
  }
}

function handleAssociationTypeChange(value) {
  if (value !== editingRule.value?.associationType) {
    form.associationId = null
  }
}

function getSenderSummary(rule) {
  const values = [...(rule.senderEmails || []), ...(rule.senderDomains || [])]
  return values.length > 2 ? `${values.slice(0, 2).join(', ')} y ${values.length - 2} más` : values.join(', ')
}

function getSubjectSummary(rule) {
  if (rule.useExactSubject) return `Asunto exacto: “${rule.exactSubject}”`
  return `Contiene: ${(rule.subjectIncludesAny || []).join(', ')}`
}

function getAssociationIcon(rule) {
  if (rule.associationType === 'card') return 'mdi-credit-card-outline'
  if (rule.associationType === 'account') return 'mdi-wallet-outline'
  return 'mdi-link-off'
}

function getAssociationLabel(rule) {
  if (rule.associationType === 'card') {
    return cardItems.value.find((item) => item.value === rule.associationId)?.title
      || 'Tarjeta no disponible'
  }
  if (rule.associationType === 'account') {
    return accountItems.value.find((item) => item.value === rule.associationId)?.title
      || 'Cuenta no disponible'
  }
  return 'Sin asociación'
}
</script>

<style scoped>
.controlcash-rules-empty {
  border: 1px dashed rgba(var(--v-border-color), var(--v-border-opacity));
  border-radius: 12px;
}

.controlcash-rule-item {
  border-color: rgba(var(--v-theme-primary), 0.2);
  border-radius: 12px;
  min-width: 0;
}

.controlcash-rule-summary {
  overflow-wrap: anywhere;
  white-space: normal;
}

.min-width-0 {
  min-width: 0;
}
</style>
