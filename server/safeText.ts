/** A provider may echo a configured credential in a title, a tool argument or dialogue. */
export function redactText(value: string, secrets: readonly string[]): string {
  for (const secret of secrets) {
    if (!secret || !value.includes(secret)) continue
    // Local endpoints sometimes accept placeholder keys such as "a". Only a complete
    // token identifies such a credential. Replacing letters would damage replay data.
    if (secret.length < 8) {
      const escaped = secret.replace(/[.*+?^$()|[\]{}\\]/g, '\\$&')
      value = value.replace(new RegExp('(?<![\\w-])' + escaped + '(?![\\w-])', 'gu'), '〔已隐藏〕')
    } else value = value.replaceAll(secret, '〔已隐藏〕')
  }
  if (/"providers"\s*:\s*\[/.test(value) && /"baseUrl"|"apiKey"|"studentProviders"/.test(value)) return '〔已隐藏〕'
  return value.replace(/\b(?:Bearer|Basic)\s+[A-Za-z0-9+/_=.:-]+/gi, '〔已隐藏〕')
    .replace(/\b(?:sk-(?:ant-)?|AIza)[A-Za-z0-9_-]{8,}/g, '〔已隐藏〕')
    .replace(/(https?:\/\/)[^/\s@]+:[^/\s@]+@/gi, '$1')
    .replace(/((?:api[_-]?key|access[_-]?token|password)["']?\s*[:=]\s*["']?)[^"'\s,&;}]+/gi, '$1〔已隐藏〕')
}
