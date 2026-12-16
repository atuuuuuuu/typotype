export type EnvConfig = {
  backendUrl: string;
  isDevelopment: boolean;
  clientVersion: string;
  recaptchaSiteKey: string;
  quickLoginEmail: string | undefined;
  quickLoginPassword: string | undefined;
  // JSON array of RTCIceServer for races (TURN), "" for none
  turnServers: string;
};

declare module "virtual:env-config" {
  export const envConfig: EnvConfig;
}
