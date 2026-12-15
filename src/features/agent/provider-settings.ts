import { reasoningEfforts, type ProviderDraft, type Service } from '../../contracts/agent-provider'

export const efforts = ['auto', ...reasoningEfforts] as const

export function normalizeBase(input: string) {
  const raw = input.trim()
  if (!/^https?:\/\/[^/?#@\\\s]+(?:\/[^?#\\\s]*)?$/i.test(raw)) return ''
  const url = URL.parse(raw)
  if (!url || (url.protocol !== 'https:' && !['127.0.0.1', '[::1]'].includes(url.hostname))) return ''
  const base = url.href.replace(/\/+$/, '')
  return base.endsWith('/responses') || base.length > 2048 ? '' : base
}

// Only portable service settings belong in this file. Every import starts a new draft.
export function exportSettings({ name, baseUrl, model, effort }: Service) {
  const data = JSON.stringify({ version: 1, name, baseUrl, model, effort }, null, 2)
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }))
  link.download = 'aye-provider.json'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}

export async function importSettings(file: File): Promise<ProviderDraft> {
  if (file.size > 16 * 1024) throw 'badImport'
  const data = JSON.parse(await file.text())
  if (data?.version !== 1 || Object.keys(data).some(key => !['version', 'name', 'baseUrl', 'model', 'effort'].includes(key))) throw 'badImport'
  const { name, baseUrl, model, effort } = data
  if (typeof name !== 'string' || !name.trim() || name.length > 80
    || typeof model !== 'string' || !model.trim() || model.length > 160
    || typeof baseUrl !== 'string' || !normalizeBase(baseUrl)
    || (effort !== undefined && !reasoningEfforts.includes(effort))) throw 'badImport'
  return { name: name.trim(), baseUrl: normalizeBase(baseUrl), model: model.trim(), effort, alias: '' }
}
