/**
 * Interruptor del protocolo v3.
 *
 * Mientras esté apagado, las rutas y la interfaz de v3 no se montan; las tablas
 * de buzones pueden existir porque la migración es aditiva. El valor por
 * defecto es apagado: encenderlo sin tokens ni transporte anónimo no aporta
 * privacidad y sí añade superficie.
 */
export function v3Enabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.E2E_V3 === "1";
}
