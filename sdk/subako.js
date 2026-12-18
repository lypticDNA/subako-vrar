export function defineApp(app) {
  if (!app || typeof app.mount !== 'function') {
    throw new Error('subako micro-app must export a mount(api) function');
  }
  return app;
}
