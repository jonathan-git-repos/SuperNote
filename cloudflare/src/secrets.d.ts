// Runtime secrets & optional bindings (ASSETS_BUCKET is used automatically if enabled later in wrangler.jsonc).
interface Env {
  SYNC_TOKEN?: string;
  ASSETS_BUCKET?: R2Bucket;
}
