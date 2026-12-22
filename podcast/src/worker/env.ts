export interface Env {
  DB: D1Database;
  BUCKET: R2Bucket;
  ASSETS: Fetcher;
  /** e.g. "alexdeeley.cloudflareaccess.com" (your Zero Trust team domain). */
  ACCESS_TEAM_DOMAIN?: string;
  /** The Access application's Audience (AUD) tag. */
  ACCESS_AUD?: string;
  /** Optional comma-separated allow-list on top of the Access policy. */
  ADMIN_EMAILS?: string;
  /** Tests only: an inline JWKS used instead of fetching the team's keys. */
  ACCESS_JWKS_JSON?: string;
  SITE_URL?: string;
}
