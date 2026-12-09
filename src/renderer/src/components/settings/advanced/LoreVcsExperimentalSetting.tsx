import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import { useTranslate } from '@/i18n/use-translate'
import { Label } from '../../ui/label'
import { Switch } from '../../ui/switch'
import { SearchableSetting } from '../section-layout/SearchableSetting'
import { getExperimentalSearchEntry } from './experimental-search'

type LoreVcsExperimentalSettingProps = {
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => void
}

export function LoreVcsExperimentalSetting({
  settings,
  updateSettings
}: LoreVcsExperimentalSettingProps): React.JSX.Element {
  const t = useTranslate()
  const entry = getExperimentalSearchEntry().loreVcs
  const enabled = settings.experimentalLoreVcs === true

  return (
    <SearchableSetting
      title={entry.title}
      description={entry.description}
      keywords={entry.keywords}
      className="space-y-3 py-3"
      id="experimental-lore-vcs"
    >
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0 shrink space-y-0.5">
          <Label>{entry.title}</Label>
          <p className="text-xs text-muted-foreground">{entry.description}</p>
        </div>
        <Switch
          checked={enabled}
          aria-label={t(
            'auto.components.settings.LoreVcsExperimentalSetting.toggleLabel',
            'Toggle Lore version control'
          )}
          onCheckedChange={(checked) => updateSettings({ experimentalLoreVcs: checked })}
        />
      </div>
    </SearchableSetting>
  )
}
