// Node resolve hook: drop the ?v=<fingerprint> cache-busting query from studio
// imports, so tests and the browser both load exactly one copy of each module.
export async function resolve(specifier, context, next) {
  return next(specifier.replace(/\?v=[0-9a-f]+$/, ''), context);
}
