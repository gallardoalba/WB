/**
 * Endpoint de la suscripción Push de **este** navegador, si existe.
 *
 * Al cerrar sesión se manda al servidor para dar de baja solo este dispositivo.
 * Si el navegador no soporta Push o el usuario no lo activó, devuelve null y el
 * logout sigue funcionando igual.
 */
export async function currentPushEndpoint(): Promise<string | null> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return null;
  try {
    const registration = await navigator.serviceWorker.getRegistration();
    const subscription = await registration?.pushManager.getSubscription();
    return subscription?.endpoint ?? null;
  } catch {
    return null;
  }
}
