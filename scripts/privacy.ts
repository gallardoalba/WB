/** Enmascara un correo para que los scripts no lo vuelquen entero al journal. */
export function maskEmail(email: string): string {
  const [local, domain] = email.split("@");
  if (!domain) return "***";
  return `${local.slice(0, 1) || "*"}***@${domain}`;
}
