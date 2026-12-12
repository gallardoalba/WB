/**
 * Cerrojo por cuenta para las mutaciones del estado E2E.
 *
 * El estado se guarda entero; dos pestañas que cifran a la vez se pisan el
 * ratchet. `navigator.locks` da exclusión por cuenta dentro del navegador.
 * Si no existe, se falla en vez de seguir sin él.
 */
export async function withLock<T>(userId: string, run: () => Promise<T>): Promise<T> {
  const locks = (navigator as Navigator & { locks?: LockManager }).locks;
  if (!locks?.request) {
    throw new Error(
      "Este navegador no puede bloquear el estado del cifrado entre pestañas; actualízalo para usar el cifrado v2.",
    );
  }
  return locks.request(`wanderbibliothek:e2e-v2:${userId}`, run);
}
