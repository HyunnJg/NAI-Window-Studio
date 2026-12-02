import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'io.sunho.SDStudio',
  appName: 'SDStudio',
  webDir: 'release/build/mobile-web',
  server: process.env.SDSTUDIO_MOBILE_DEV_URL
    ? { url: process.env.SDSTUDIO_MOBILE_DEV_URL, cleartext: true }
    : undefined,
  android: { allowMixedContent: true },
  plugins: {
    CapacitorHttp: {
      enabled: true
    }
  }
};

export default config;
