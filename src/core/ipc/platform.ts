export interface PlatformCapabilities {
  os: string;
  arch: string;
  isMobile: boolean;
  supportsPty: boolean;
  supportsExternalRuntimes: boolean;
  supportsLocalFs: boolean;
}

export interface AppInfo {
  name: string;
  version: string;
  capabilities: PlatformCapabilities;
}
