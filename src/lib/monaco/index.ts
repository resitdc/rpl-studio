export { detectLanguageFromPath } from './language-map';
export type { LanguageInfo } from './language-map';
export {
  HTML_VOID_ELEMENTS,
  RAKODA_BUILTINS,
  RAKODA_KEYWORDS,
  RAKODA_LANGUAGE_ID,
  RAKODA_LITERALS,
  registerRakodaLanguage,
} from './rakoda-language';
export { ensureMonacoSetup } from './setup-monaco';
export { getMonacoThemeId, registerStudioThemes } from './themes';
export type { StudioEditorTheme } from './themes';
