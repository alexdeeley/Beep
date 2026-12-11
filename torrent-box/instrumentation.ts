// Fail fast: if the configuration is wrong, say so in the log and stop, instead of serving errors.
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  if (process.env.NEXT_PHASE === 'phase-production-build') return;
  const { loadConfig, ConfigError } = await import('./lib/config');
  try {
    loadConfig();
  } catch (e) {
    if (e instanceof ConfigError) {
      console.error(`\n${e.message}\n`);
      if (process.env.NODE_ENV === 'production') process.exit(1);
      return;
    }
    throw e;
  }
}
