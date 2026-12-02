/** The iOS Simulator through Apple's `xcrun simctl`: devices, permissions, status bar, screenshots. */
import { execFile } from 'node:child_process'
import { rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import sharp from 'sharp'
import type { DeviceOrientation } from './app-flow.js'

const run = promisify(execFile)
/** This Mac's working state for the app runner and recordings (never uploaded). */
export const localCache = join(homedir(), 'Library', 'Caches', 'Crescreendo')

export type SimulatorDevice = { udid: string, name: string, state: string, runtime: string, osVersion: string }

export async function simctl(...args: string[]) {
  const { stdout } = await run('xcrun', ['simctl', ...args], { maxBuffer: 64 << 20 })
  return stdout
}

export async function listDevices(): Promise<SimulatorDevice[]> {
  const { devices } = JSON.parse(await simctl('list', 'devices', '-j')) as { devices: Record<string, Array<{ udid: string, name: string, state: string, isAvailable?: boolean }>> }
  return Object.entries(devices).flatMap(([runtime, list]) => list.filter(device => device.isAvailable !== false).map(device => ({
    udid: device.udid, name: device.name, state: device.state, runtime,
    osVersion: /iOS-(\d+)-(\d+)/.exec(runtime)?.slice(1).join('.') ?? '',
  })))
}

/** The named device (UDID or exact name), or the only booted one. */
export async function resolveDevice(wanted?: string): Promise<SimulatorDevice> {
  const devices = await listDevices()
  if (wanted) {
    const matches = devices.filter(device => device.udid === wanted || device.name === wanted)
    if (matches.length === 1) return matches[0]!
    const booted = matches.filter(device => device.state === 'Booted')
    if (booted.length === 1) return booted[0]!
    throw new Error(matches.length ? `device-ambiguous:${wanted}: give its UDID (${matches.map(device => device.udid).join(', ')})` : `device-not-found:${wanted}`)
  }
  const booted = devices.filter(device => device.state === 'Booted')
  if (booted.length === 1) return booted[0]!
  throw new Error(booted.length ? `device-ambiguous: ${booted.length} Simulators are booted; pass --device <udid>` : 'no-booted-simulator: boot one or pass --device <udid>')
}

/** Boots the device if needed and waits until it has finished booting. */
export async function bootDevice(udid: string) {
  await run('xcrun', ['simctl', 'bootstatus', udid, '-b'], { maxBuffer: 16 << 20 })
}

/** App Store screenshot conventions: 9:41, full battery that is not charging (iOS 26 draws "charged" green with a bolt). */
export async function cleanStatusBar(udid: string, time = '9:41') {
  await simctl('status_bar', udid, 'override', '--time', time, '--batteryState', 'discharging', '--batteryLevel', '100',
    '--cellularMode', 'active', '--cellularBars', '4', '--wifiBars', '3', '--dataNetwork', 'wifi')
}

/** Services `simctl privacy` grants, so the app never stops at a permission prompt. */
export const PRIVACY_SERVICES = ['calendar', 'contacts-limited', 'contacts', 'location', 'location-always', 'photos-add', 'photos',
  'media-library', 'microphone', 'motion', 'reminders', 'siri'] as const

export async function grantPermissions(udid: string, bundleId: string, services: readonly string[]) {
  for (const service of services) {
    if (!(PRIVACY_SERVICES as readonly string[]).includes(service)) throw new Error(`unknown-permission:${service}: one of ${PRIVACY_SERVICES.join(', ')}`)
    await simctl('privacy', udid, 'grant', service, bundleId)
  }
}

/** The app's folder on this Mac: `app` (the installed bundle) or `data` (Documents, Library, tmp). Null when not installed. */
export async function appContainer(udid: string, bundleId: string, kind: 'app' | 'data') {
  try {
    return (await simctl('get_app_container', udid, bundleId, kind)).trim()
  } catch {
    return null
  }
}

export async function terminateApp(udid: string, bundleId: string) {
  await simctl('terminate', udid, bundleId).catch(() => undefined)
}

/**
 * Clockwise degrees that stand a Simulator screenshot (always the portrait framebuffer) upright, by how
 * the app sits on it as the runner measures it (app-sim shownOrientation): in landscapeLeft the app's top
 * faces the picture's right edge, in landscapeRight its left.
 */
const UPRIGHT: Record<DeviceOrientation, number> = { portrait: 0, landscapeLeft: 270, landscapeRight: 90 }
/** The same turn for the screen recording, which is the same portrait framebuffer. */
export const uprightDegrees = (orientation: string) => UPRIGHT[orientation as DeviceOrientation] ?? 0

/** A lossless screenshot of the whole device screen, turned upright for the orientation the app is shown in. */
export async function screenshot(udid: string, path: string, orientation: DeviceOrientation = 'portrait') {
  if (!UPRIGHT[orientation]) {
    await simctl('io', udid, 'screenshot', '--type', 'png', path)
    return
  }
  const raw = `${path}.framebuffer.png`
  await simctl('io', udid, 'screenshot', '--type', 'png', raw)
  await sharp(raw).rotate(UPRIGHT[orientation]).png().toFile(path)
  await rm(raw, { force: true })
}

export async function openUrl(udid: string, url: string) {
  await simctl('openurl', udid, url)
}
