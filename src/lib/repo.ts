/**
 * Fachada del repositorio.
 *
 * La implementación vive en `src/lib/repo/`, separada por dominio. Este
 * archivo conserva la API pública (`@/lib/repo`) para que rutas, componentes y
 * pruebas no cambien de import.
 *
 * Reglas de dependencia:
 *   shared  ←  users  ←  resto de módulos
 *   notifications  ←  requests / comments / reviews / moderation / social / maintenance
 *   comments  ←  social / snapshots
 * Ningún módulo importa este fichero (evita ciclos).
 */
export * from "./repo/account";
export * from "./repo/ai-suggestions";
export * from "./repo/alerts";
export * from "./repo/appeals";
export * from "./repo/catalog";
export * from "./repo/comments";
export * from "./repo/direct";
export * from "./repo/devices";
export * from "./repo/identifiers";
export * from "./repo/lists";
export * from "./repo/metadata-reports";
export * from "./repo/profile";
export * from "./repo/public-works";
export * from "./repo/works";
export * from "./repo/provenance";
export * from "./repo/reading";
export * from "./repo/journey";
export * from "./repo/maintenance";
export * from "./repo/moderation";
export * from "./repo/newsletter";
export * from "./repo/moderation-report";
export * from "./repo/notifications";
export * from "./repo/requests";
export * from "./repo/reviews";
export * from "./repo/saved-searches";
export * from "./repo/snapshots";
export * from "./repo/social";
export * from "./repo/stats";
export * from "./repo/totp";
export * from "./repo/totp-recovery";
export * from "./repo/users";
export * from "./repo/wants";
