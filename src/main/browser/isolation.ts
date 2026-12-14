import fs from 'node:fs';
import path from 'node:path';
import type { FingerprintConfig } from '@shared/types';

export interface ProfilePaths {
  rootDir: string;
  userDataDir: string;
  cacheDir: string;
  downloadsDir: string;
  helperExtensionDir: string;
}

export function getProfilePaths(dataDir: string, profileId: string): ProfilePaths {
  const rootDir = path.join(dataDir, 'profiles', profileId);
  const userDataDir = path.join(rootDir, 'user-data');
  const cacheDir = path.join(rootDir, 'cache');
  const downloadsDir = path.join(rootDir, 'downloads');
  const helperExtensionDir = path.join(rootDir, 'extensions', 'aegis-helper');

  fs.mkdirSync(userDataDir, { recursive: true });
  fs.mkdirSync(cacheDir, { recursive: true });
  fs.mkdirSync(downloadsDir, { recursive: true });
  fs.mkdirSync(helperExtensionDir, { recursive: true });

  return { rootDir, userDataDir, cacheDir, downloadsDir, helperExtensionDir };
}

export function prepareProfilePreferences(userDataDir: string, downloadsDir: string, fp: FingerprintConfig): void {
  const defaultDir = path.join(userDataDir, 'Default');
  fs.mkdirSync(defaultDir, { recursive: true });
  const prefPath = path.join(defaultDir, 'Preferences');

  let prefs: Record<string, unknown> = {};
  if (fs.existsSync(prefPath)) {
    try {
      prefs = JSON.parse(fs.readFileSync(prefPath, 'utf8')) as Record<string, unknown>;
    } catch {
      prefs = {};
    }
  }

  const webrtcProtected = fp.webrtc.mode !== 'real';
  const geoSetting = fp.geolocation.mode === 'allow' ? 1 : fp.geolocation.mode === 'block' ? 2 : 3;

  const merged: Record<string, unknown> = {
    ...prefs,
    browser: {
      ...((prefs.browser as Record<string, unknown>) || {}),
      has_seen_welcome_page: true,
      check_default_browser: false,
    },
    credentials_enable_service: false,
    profile: {
      ...((prefs.profile as Record<string, unknown>) || {}),
      password_manager_enabled: false,
      default_content_setting_values: {
        ...(((prefs.profile as Record<string, unknown>)?.default_content_setting_values as Record<string, unknown>) || {}),
        geolocation: geoSetting,
      },
    },
    intl: {
      ...((prefs.intl as Record<string, unknown>) || {}),
      accept_languages: fp.languages.list.join(','),
    },
    download: {
      ...((prefs.download as Record<string, unknown>) || {}),
      default_directory: downloadsDir,
      prompt_for_download: false,
    },
    enable_do_not_track: fp.doNotTrack === '1',
    webrtc: {
      ...((prefs.webrtc as Record<string, unknown>) || {}),
      ip_handling_policy: webrtcProtected ? 'disable_non_proxied_udp' : 'default',
      multiple_routes_enabled: !webrtcProtected,
      nonproxied_udp_enabled: !webrtcProtected,
    },
    translate: {
      enabled: false,
    },
  };

  fs.writeFileSync(prefPath, JSON.stringify(merged, null, 2), 'utf8');
}

export function cleanupProfileData(dataDir: string, profileId: string): void {
  const rootDir = path.join(dataDir, 'profiles', profileId);
  if (fs.existsSync(rootDir)) {
    fs.rmSync(rootDir, { recursive: true, force: true });
  }
}
