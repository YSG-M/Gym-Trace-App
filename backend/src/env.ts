export interface Env {
  DB: D1Database;
  /** S06: private teaching-media bucket. Optional: R2 is not enabled on the account yet, so production has no
   *  binding and local assets degrade to "素材缺失/待补". Local e2e and Vitest bind a local simulated bucket. */
  MEDIA?: R2Bucket;
  APP_USERNAME: string;
  APP_TIMEZONE: string;
  APP_ENV: string;
  // Secrets. May be missing: login then answers 503 (there is no default password).
  APP_PASSWORD?: string;
  SESSION_SECRET?: string;
}

export interface SessionInfo {
  id: string;
  userId: string;
  username: string;
  tokenHash: string;
  expiresAt: number;
}

export type AppEnv = {
  Bindings: Env;
  Variables: { session: SessionInfo };
};

/** Anything other than an explicit "development" is treated as production (fail safe). */
export const isDev = (env: Env) => env.APP_ENV === 'development';
