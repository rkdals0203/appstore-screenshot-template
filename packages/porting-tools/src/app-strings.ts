/**
 * The app's own translations, read from its installed bundle (`*.lproj/*.strings`, which Xcode also
 * builds from `.xcstrings`). A flow recorded in English names buttons in English; replaying it in
 * German needs the German name of the same string. Exact strings only: a text the app builds from
 * a format (`%@`) or does not translate through its bundle (Flutter, React Native) maps to itself.
 */
import { execFile } from 'node:child_process'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { appContainer } from './simulator.js'

const run = promisify(execFile)

async function readStrings(file: string): Promise<Record<string, unknown>> {
  try {
    const { stdout } = await run('plutil', ['-convert', 'json', '-o', '-', file], { maxBuffer: 64 << 20 })
    return JSON.parse(stdout) as Record<string, unknown>
  } catch {
    return {}
  }
}

/** The `.lproj` folder an app would use for this language, by Apple's fallback (exact, then base language). */
function folderFor(folders: string[], language: string) {
  const base = language.split('-')[0]!
  for (const wanted of [language, language.replace('-', '_'), base]) {
    const found = folders.find(folder => folder.toLowerCase() === `${wanted.toLowerCase()}.lproj`)
    if (found) return found
  }
  if (base === 'en') return folders.find(folder => folder === 'Base.lproj')
  return undefined
}

async function tables(directory: string) {
  const out = new Map<string, Record<string, unknown>>()
  for (const file of await readdir(directory).catch(() => [])) {
    if (file.endsWith('.strings')) out.set(file, await readStrings(join(directory, file)))
  }
  return out
}

/** Maps a text in `from` to what the same app string reads in `to`; always includes the text itself. */
export async function appTranslator(udid: string, bundleId: string, from: string, to: string) {
  const identity = (text: string) => [text]
  if (from === to) return { translate: identity, pairs: 0 }
  const bundle = await appContainer(udid, bundleId, 'app')
  if (!bundle) return { translate: identity, pairs: 0 }
  const folders = (await readdir(bundle)).filter(name => name.endsWith('.lproj'))
  const source = folderFor(folders, from), target = folderFor(folders, to)
  if (!target || source === target) return { translate: identity, pairs: 0 }
  // String Catalogs key strings by the development-language text and may leave that language's table out.
  const development = await run('plutil', ['-extract', 'CFBundleDevelopmentRegion', 'raw', join(bundle, 'Info.plist')]).then(result => result.stdout.trim(), () => 'en')
  const fromIsDevelopment = from.split('-')[0] === development.split(/[-_]/)[0]
  const fromTables = source ? await tables(join(bundle, source)) : new Map<string, Record<string, unknown>>()
  const toTables = await tables(join(bundle, target))
  const map = new Map<string, Set<string>>()
  for (const [file, translated] of toTables) {
    const strings = fromTables.get(file) ?? {}
    for (const [key, other] of Object.entries(translated)) {
      const value = typeof strings[key] === 'string' ? strings[key] as string : fromIsDevelopment ? key : undefined
      if (value === undefined || typeof other !== 'string' || value === other) continue
      if (!map.has(value)) map.set(value, new Set())
      map.get(value)!.add(other)
    }
  }
  return { translate: (text: string) => [text, ...(map.get(text) ?? [])], pairs: map.size }
}
