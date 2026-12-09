import { translate } from '@/i18n/i18n'
import { createLocalizedCatalog } from '@/i18n/localized-catalog'
import type { SettingsSearchEntry } from '../search/settings-search'
import { translateSearchKeyword } from '../search/settings-search-keywords'

export const getLoreVcsSearchEntry = createLocalizedCatalog((): SettingsSearchEntry => ({
  title: translate(
    'auto.components.settings.experimental.search.loreVcs.title',
    'Lore version control'
  ),
  description: translate(
    'auto.components.settings.experimental.search.loreVcs.description',
    'Adds Lore repositories as projects and shows their changes in Source Control.'
  ),
  keywords: [
    ...translateSearchKeyword(
      'auto.components.settings.experimental.search.0d24759f14',
      'experimental'
    ),
    ...translateSearchKeyword('auto.components.settings.experimental.search.loreVcs.lore', 'lore'),
    ...translateSearchKeyword(
      'auto.components.settings.experimental.search.loreVcs.sourceControl',
      'source control'
    )
  ]
}))
