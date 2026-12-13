import messages from './interfaceMessages.json';

export type InterfaceLanguage = 'ko' | 'en' | 'ja';
export type MessageKey = keyof typeof messages;

let language: InterfaceLanguage = 'ko';

export function readInterfaceLanguage(value: unknown): InterfaceLanguage {
  return value === 'en' || value === 'ja' ? value : 'ko';
}

export function interfaceLanguage() {
  return language;
}

// Each Electron process uses the same saved preference. Never translate a user
// string, filename or tag by looking up its value here.
export function setInterfaceLanguage(value: unknown) {
  language = readInterfaceLanguage(value);
  return language;
}

export function tx(
  key: MessageKey,
  ...values: (string | number | boolean | null | undefined)[]
): string {
  const template =
    language === 'ko' ? key : messages[key]?.[language === 'en' ? 0 : 1] || key;
  if (!values.length) return template;
  // Single pass: a prompt containing "$&" or "{1}" must remain literal.
  return template.replace(/\{(\d+)\}/g, (_, index) => {
    const value = values[Number(index)];
    return value == null || typeof value === 'boolean' ? '' : String(value);
  });
}
