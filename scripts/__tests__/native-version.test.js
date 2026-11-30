import { describe, it, expect } from 'vitest'
import { buildNumber, setAndroidVersion, setIosVersion } from '../native-version.mjs'

describe('buildNumber', () => {
  it('grows with the version', () => {
    expect(buildNumber('0.26.0')).toBe(2600)
    expect(buildNumber('0.26.1')).toBe(2601)
    expect(buildNumber('1.0.0')).toBe(10000)
    expect(buildNumber('1.0.0')).toBeGreaterThan(buildNumber('0.99.99'))
  })

  it('rejects versions it cannot encode', () => {
    expect(() => buildNumber('0.100.0')).toThrow()
    expect(() => buildNumber('banana')).toThrow()
  })
})

describe('native project files', () => {
  it('sets the Android version name and code', () => {
    const gradle = 'defaultConfig {\n        versionCode 1\n        versionName "1.0"\n}'
    expect(setAndroidVersion(gradle, '0.26.0')).toBe(
      'defaultConfig {\n        versionCode 2600\n        versionName "0.26.0"\n}',
    )
  })

  it('sets every iOS build configuration', () => {
    const pbx = [
      'CURRENT_PROJECT_VERSION = 1;',
      'MARKETING_VERSION = 1.0;',
      'CURRENT_PROJECT_VERSION = 1;',
      'MARKETING_VERSION = 1.0;',
    ].join('\n')
    const out = setIosVersion(pbx, '0.26.0')
    expect(out.match(/MARKETING_VERSION = 0\.26\.0;/g)).toHaveLength(2)
    expect(out.match(/CURRENT_PROJECT_VERSION = 2600;/g)).toHaveLength(2)
  })

  it('fails loudly if a field is missing', () => {
    expect(() => setAndroidVersion('defaultConfig {}', '0.26.0')).toThrow(/versionName/)
  })
})
