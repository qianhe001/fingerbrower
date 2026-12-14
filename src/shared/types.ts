export type Role = 'owner' | 'admin' | 'manager' | 'operator' | 'viewer';

export type Permission =
  | 'profile:read'
  | 'profile:create'
  | 'profile:update'
  | 'profile:delete'
  | 'profile:launch'
  | 'profile:cookies_export'
  | 'proxy:read'
  | 'proxy:manage'
  | 'proxy:secrets_read'
  | 'group:manage'
  | 'extension:manage'
  | 'kernel:manage'
  | 'team:manage'
  | 'audit:read'
  | 'api:manage'
  | 'settings:manage';

export type ProxyProtocol = 'direct' | 'http' | 'https' | 'socks5';

export interface ProxyConfig {
  id?: string;
  name?: string;
  protocol: ProxyProtocol;
  host: string;
  port: number;
  username?: string;
  password?: string;
  changeIpUrl?: string;
  lastCheckIp?: string;
  lastCheckCountry?: string;
  lastCheckRegion?: string;
  lastCheckCity?: string;
  lastCheckTimezone?: string;
  lastCheckLat?: number;
  lastCheckLon?: number;
  lastCheckIsp?: string;
  lastCheckLatencyMs?: number;
  lastCheckStatus?: 'ok' | 'error' | 'unknown';
  lastCheckedAt?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface ProxyCheckResult {
  ok: boolean;
  ip?: string;
  country?: string;
  countryCode?: string;
  region?: string;
  city?: string;
  timezone?: string;
  latitude?: number;
  longitude?: number;
  isp?: string;
  latencyMs?: number;
  suggestedLanguages?: string[];
  error?: string;
}

export type FingerprintOS = 'windows' | 'macos' | 'linux' | 'android' | 'ios';

export interface ClientHintsBrand {
  brand: string;
  version: string;
}

export interface ClientHintsConfig {
  platform: string;
  platformVersion: string;
  architecture: string;
  bitness: string;
  model: string;
  mobile: boolean;
  wow64: boolean;
  brands: ClientHintsBrand[];
  fullVersionList: ClientHintsBrand[];
}

export interface ScreenConfig {
  mode: 'custom' | 'real';
  width: number;
  height: number;
  availWidth: number;
  availHeight: number;
  colorDepth: number;
  pixelDepth: number;
  devicePixelRatio: number;
}

export interface TimezoneConfig {
  mode: 'based_on_ip' | 'custom' | 'real';
  value: string;
}

export interface LanguagesConfig {
  mode: 'based_on_ip' | 'custom' | 'real';
  list: string[];
  acceptLanguage: string;
}

export interface GeolocationConfig {
  mode: 'allow' | 'block' | 'prompt';
  basedOnIp: boolean;
  latitude: number;
  longitude: number;
  accuracy: number;
}

export interface WebRTCConfig {
  mode: 'disabled' | 'replace' | 'real';
  publicIp?: string;
  localIp: string;
}

export interface CanvasConfig {
  mode: 'noise' | 'block' | 'real';
}

export interface WebGLConfig {
  imageMode: 'noise' | 'real';
  metadataMode: 'custom' | 'real';
  vendor: string;
  renderer: string;
  unmaskedVendor: string;
  unmaskedRenderer: string;
  maxTextureSize: number;
  maxRenderbufferSize: number;
}

export interface WebGPUConfig {
  mode: 'custom' | 'real';
  vendor: string;
  architecture: string;
  device: string;
  description: string;
}

export interface AudioConfig {
  mode: 'noise' | 'real';
  sampleRate: number;
  maxChannelCount: number;
}

export interface ClientRectsConfig {
  mode: 'noise' | 'real';
}

export interface FontsConfig {
  mode: 'custom' | 'real';
  list: string[];
}

export interface HardwareConfig {
  hardwareConcurrency: number;
  deviceMemory: number;
  maxTouchPoints: number;
}

export interface MediaDevicesConfig {
  mode: 'custom' | 'real';
  audioInputs: number;
  audioOutputs: number;
  videoInputs: number;
}

export interface SpeechVoicesConfig {
  mode: 'custom' | 'real';
}

export interface BatteryConfig {
  mode: 'custom' | 'real';
  charging: boolean;
  level: number;
  chargingTime: number;
  dischargingTime: number;
}

export interface NetworkInfoConfig {
  effectiveType: '4g' | '3g' | 'wifi';
  downlink: number;
  rtt: number;
  saveData: boolean;
}

export interface PortScanProtectionConfig {
  enabled: boolean;
  allowedPorts: number[];
}

export interface StealthConfig {
  hideWebdriver: boolean;
  spoofChromeRuntime: boolean;
  maskNativeFunctions: boolean;
  protectIframes: boolean;
}

export interface FingerprintConfig {
  seed: string;
  os: FingerprintOS;
  osVersion: string;
  browserVersion: string;
  userAgent: string;
  clientHints: ClientHintsConfig;
  screen: ScreenConfig;
  timezone: TimezoneConfig;
  languages: LanguagesConfig;
  geolocation: GeolocationConfig;
  webrtc: WebRTCConfig;
  canvas: CanvasConfig;
  webgl: WebGLConfig;
  webgpu: WebGPUConfig;
  audio: AudioConfig;
  clientRects: ClientRectsConfig;
  fonts: FontsConfig;
  hardware: HardwareConfig;
  mediaDevices: MediaDevicesConfig;
  speechVoices: SpeechVoicesConfig;
  battery: BatteryConfig;
  networkInfo: NetworkInfoConfig;
  doNotTrack: '1' | '0' | 'unspecified';
  portScanProtection: PortScanProtectionConfig;
  deviceName: string;
  macAddress: string;
  stealth: StealthConfig;
}

export interface CookieItem {
  name: string;
  value: string;
  domain: string;
  path?: string;
  expires?: number;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: 'Strict' | 'Lax' | 'None';
}

export interface BrowserProfile {
  id: string;
  serialNumber: number;
  name: string;
  groupId: string;
  platform: string;
  usernameAccount?: string;
  notes: string;
  tags: string[];
  startupUrls: string[];
  proxyId?: string | null;
  inlineProxy?: ProxyConfig | null;
  kernelId?: string | null;
  extensionIds: string[];
  fingerprint: FingerprintConfig;
  cookies?: CookieItem[];
  cookieCount?: number;
  lastLaunchedAt?: string | null;
  createdBy?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProfileGroup {
  id: string;
  name: string;
  description: string;
  color: string;
  profileCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface ExtensionRecord {
  id: string;
  name: string;
  version: string;
  description: string;
  path: string;
  enabledForAll: boolean;
  createdAt: string;
}

export interface KernelRecord {
  id: string;
  name: string;
  type: 'chrome' | 'edge' | 'chromium' | 'custom-chromium';
  version: string;
  executablePath: string;
  isDefault: boolean;
  isAvailable?: boolean;
  customFlagsTemplate?: string;
  createdAt: string;
}

export interface TeamUser {
  id: string;
  username: string;
  displayName: string;
  role: Role;
  groupIds: string[];
  isActive: boolean;
  lastLoginAt?: string | null;
  createdAt: string;
}

export interface AuditLogRecord {
  id: string;
  timestamp: string;
  actorId: string;
  actorUsername: string;
  actorRole: Role;
  action: string;
  targetType: string;
  targetId: string;
  groupId?: string | null;
  result: 'success' | 'denied' | 'error';
  details: string;
}

export interface ApiKeyRecord {
  id: string;
  name: string;
  keyPrefix: string;
  keyValue?: string;
  createdBy: string;
  lastUsedAt?: string | null;
  revokedAt?: string | null;
  createdAt: string;
}

export interface RunningSessionInfo {
  profileId: string;
  serialNumber: number;
  profileName: string;
  pid: number;
  debugPort: number;
  wsEndpoint: string;
  proxyBridgePort?: number;
  startedAt: string;
  bytesIn: number;
  bytesOut: number;
  requestCount: number;
  headless: boolean;
}

export interface FingerprintAuditIssue {
  code: string;
  severity: 'high' | 'medium' | 'low';
  dimension: string;
  message: string;
  suggestion: string;
}

export interface FingerprintAuditResult {
  score: number;
  level: 'excellent' | 'good' | 'warning' | 'risk';
  issues: FingerprintAuditIssue[];
}

export interface FingerprintDiffItem {
  dimension: string;
  label: string;
  valueA: string;
  valueB: string;
  isDifferent: boolean;
}

export interface AppSettings {
  localApiEnabled: boolean;
  localApiPort: number;
  requireApiKey: boolean;
  defaultPortScanProtection: boolean;
  defaultLaunchHeadless: boolean;
  autoSyncGeoIpOnLaunch: boolean;
  dataDir?: string;
  dbDriver?: string;
  diagnosticUrl?: string;
}
