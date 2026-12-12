'use strict';

function explicitSetting(inspection) {
  if (!inspection || typeof inspection !== 'object') return false;
  return inspection.globalValue !== undefined || inspection.workspaceValue !== undefined ||
    inspection.workspaceFolderValue !== undefined || inspection.globalLanguageValue !== undefined ||
    inspection.workspaceLanguageValue !== undefined || inspection.workspaceFolderLanguageValue !== undefined;
}

function shouldPreserveAi({ welcomeShown = false, integrationEnabled = false, stateKeys = [], secretKeys = [],
  providerSet = false, modelSet = false } = {}) {
  const keys = new Set([...(stateKeys || []), ...(secretKeys || [])]);
  return welcomeShown || integrationEnabled || providerSet || modelSet || [...keys].some(key =>
    String(key).startsWith('onlineConsent.v1.') || key === 'aiProfiles.v1' ||
    key === 'translateAnywhere.online.mymemory.email' || String(key).startsWith('translateAnywhere.apiKey.'));
}

const LEGACY_AI_DEFAULT = 'migration.engineDefault.v1.legacyAi';

function resolveTranslationEngine(configuration, legacyAiDefault = false) {
  if (explicitSetting(configuration.inspect('translation.engine'))) {
    return configuration.get('translation.engine', 'online');
  }
  return legacyAiDefault ? 'ai' : 'online';
}

async function migrateEngineDefault({ configuration, globalState, secrets, providerIds = [] }) {
  const marker = 'migration.engineDefault.v1';
  if (globalState.get(marker, false) === true) {
    return { migrated: false, legacyAiDefault: globalState.get(LEGACY_AI_DEFAULT, false) === true };
  }
  const keys = typeof globalState.keys === 'function' ? globalState.keys() : [];
  const secretKeys = [];
  for (const key of [...providerIds.map(id => `translateAnywhere.apiKey.${id}`), 'translateAnywhere.online.mymemory.email']) {
    if (await secrets.get(key)) secretKeys.push(key);
  }
  const provider = configuration.inspect('ai.provider');
  const model = configuration.inspect('ai.modelId');
  const existing = shouldPreserveAi({
    welcomeShown: globalState.get('welcomeShown') === true,
    integrationEnabled: configuration.get('integration.enabled', false) === true,
    stateKeys: keys, secretKeys, providerSet: explicitSetting(provider), modelSet: explicitSetting(model)
  });
  const engine = configuration.inspect('translation.engine');
  const legacyAiDefault = existing && !explicitSetting(engine);
  if (legacyAiDefault) await globalState.update(LEGACY_AI_DEFAULT, true);
  await globalState.update(marker, true);
  return { migrated: true, legacyAiDefault };
}

module.exports = { LEGACY_AI_DEFAULT, explicitSetting, shouldPreserveAi, resolveTranslationEngine, migrateEngineDefault };
