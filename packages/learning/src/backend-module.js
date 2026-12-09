import { ContainerModule } from 'inversify';
import { LocalizationContribution } from '@theia/core/lib/node/i18n/localization-contribution.js';
import data from '../resources/vscode.zh-cn.json' with { type: 'json' };

export default new ContainerModule(bind => {
  bind(LocalizationContribution).toConstantValue({
    async registerLocalizations(registry) {
      const translations = {};
      for (const [file, entries] of Object.entries(data.contents)) {
        const name = file.slice(file.lastIndexOf('/') + 1);
        for (const [key, value] of Object.entries(entries)) if (typeof value === 'string') translations[`vscode/${name}/${key}`] = value;
      }
      registry.registerLocalization({ languageId: 'zh-cn', languageName: 'Chinese (Simplified)', localizedLanguageName: '简体中文', languagePack: true, getTranslations: async () => translations });
    }
  });
});
