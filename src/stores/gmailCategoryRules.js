import { defineStore } from 'pinia'

import { gmailCategoryRulesService } from '../services/gmailCategoryRulesService'
import { createCrudStoreState } from './crudStoreFactory'

export const useGmailCategoryRulesStore = defineStore('gmailCategoryRules', () =>
  createCrudStoreState(gmailCategoryRulesService),
)
