import cssIcon from '@/assets/icons/css.svg';
import htmlIcon from '@/assets/icons/html.svg';
import javaIcon from '@/assets/icons/java.svg';
import javascriptIcon from '@/assets/icons/javascript.svg';
import jsonIcon from '@/assets/icons/json.svg';
import phpIcon from '@/assets/icons/php.svg';
import pythonIcon from '@/assets/icons/python.svg';
import rustIcon from '@/assets/icons/rust.svg';
import typescriptIcon from '@/assets/icons/typescript.svg';
import rakodaIcon from '@/assets/logos/rakoda-blue.svg';

const ICON_BY_EXTENSION: Record<string, string> = {
  rpl: rakodaIcon,
  rakoda: rakodaIcon,
  css: cssIcon,
  scss: cssIcon,
  html: htmlIcon,
  htm: htmlIcon,
  java: javaIcon,
  js: javascriptIcon,
  jsx: javascriptIcon,
  mjs: javascriptIcon,
  cjs: javascriptIcon,
  json: jsonIcon,
  php: phpIcon,
  py: pythonIcon,
  rs: rustIcon,
  ts: typescriptIcon,
  tsx: typescriptIcon,
};

export function getFileIconSrc(extension: string | null): string | null {
  if (!extension) return null;
  return ICON_BY_EXTENSION[extension.toLowerCase()] ?? null;
}
