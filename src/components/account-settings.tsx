"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Download, Lock, LogOut, ShieldCheck } from "lucide-react";
import { api, ClientApiError } from "@/lib/client-api";
import { ensureIdentity } from "@/lib/e2e";
import { localePath } from "@/lib/locale";
import type { RequestView, SessionUser } from "@/lib/domain";
import { formatWhen } from "@/lib/text";
import { CityField } from "./city-field";
import { useI18n } from "./i18n-provider";
import { SessionsPanel } from "./sessions-panel";
import { PushPanel } from "./push-panel";

type KeyHistory = {
  keyId: string;
  platform: string;
  reason: string;
  createdAt: string;
  replacedAt: string | null;
};
type StoredKeys = {
  keys: { platform: string; keyId: string }[];
  keyId: string | null;
  history: KeyHistory[];
};
type TotpState = { enabled: boolean; pending: boolean; recoveryRemaining: number };
type AccountEmail = {
  email: string;
  pendingEmail: string | null;
  /** Hubo un cambio pedido cuyo enlace ya caducó. */
  pendingExpired: boolean;
};

/**
 * Ajustes de la cuenta. Vive en su propia página (`/cuenta`) en vez de en un
 * diálogo: son formularios largos, con contraseñas y verificación en dos
 * pasos, y así se pueden enlazar, recargar y leer con calma.
 */
type MigrationNoticeView = {
  kind: "receive-only" | "sessions-unverified" | "otk-pending" | "recovery-needed";
  message: string;
};

type OwnDevice = {
  deviceId: string;
  identityKey?: string;
  signingKey?: string;
  createdAt: string;
  updatedAt: string;
  oneTimeKeys: number;
};

/** Identificador legible de un dispositivo: no hace falta enseñar los 24 caracteres. */
function shortDeviceId(deviceId: string): string {
  return `${deviceId.slice(0, 6)}…${deviceId.slice(-4)}`;
}

export function AccountSettings({
  user,
  requests,
  publishedCount,
  alertsOn,
}: {
  user: SessionUser;
  requests: RequestView[];
  publishedCount: number;
  alertsOn: boolean;
}) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [deletePassword, setDeletePassword] = useState("");
  /** Código 2FA compartido por las acciones sensibles de esta página. */
  const [accountCode, setAccountCode] = useState("");
  const [exportBusy, setExportBusy] = useState(false);
  const [exportError, setExportError] = useState("");
  const [privacy, setPrivacy] = useState({
    profileVisibility: user.profileVisibility,
    cityPrecision: user.cityPrecision,
    signAs: user.signAs,
    dmPolicy: user.dmPolicy,
    showJourney: user.showJourney,
  });
  const [privacyBusy, setPrivacyBusy] = useState(false);
  const [privacyMsg, setPrivacyMsg] = useState("");
  const [accountMsg, setAccountMsg] = useState("");
  const [accountError, setAccountError] = useState("");
  const [busyAccount, setBusyAccount] = useState(false);

  const [verifyMsg, setVerifyMsg] = useState("");
  const [verifyBusy, setVerifyBusy] = useState(false);

  const [totp, setTotp] = useState<TotpState | null>(null);
  const [totpSecret, setTotpSecret] = useState("");
  const [totpUri, setTotpUri] = useState("");
  const [totpQr, setTotpQr] = useState("");
  const [totpCode, setTotpCode] = useState("");
  const [totpPassword, setTotpPassword] = useState("");
  const [totpBusy, setTotpBusy] = useState(false);
  const [totpMsg, setTotpMsg] = useState("");
  const [totpError, setTotpError] = useState("");
  /** Códigos de recuperación en claro: solo existen en esta visita. */
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [recoveryPassword, setRecoveryPassword] = useState("");
  const [recoveryCode, setRecoveryCode] = useState("");
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const [recoveryMsg, setRecoveryMsg] = useState("");
  const [recoveryError, setRecoveryError] = useState("");
  const [copyMsg, setCopyMsg] = useState("");

  const [emailState, setEmailState] = useState<AccountEmail | null>(null);
  const [newEmail, setNewEmail] = useState("");
  const [emailPassword, setEmailPassword] = useState("");
  const [emailCode, setEmailCode] = useState("");
  const [emailBusy, setEmailBusy] = useState(false);
  const [emailMsg, setEmailMsg] = useState("");
  const [emailError, setEmailError] = useState("");

  const [keys, setKeys] = useState<StoredKeys | null>(null);
  const [localKeyId, setLocalKeyId] = useState<string | null>(null);
  const [keyPassword, setKeyPassword] = useState("");
  const [keyCode, setKeyCode] = useState("");
  const [keyBusy, setKeyBusy] = useState(false);
  const [v2Active, setV2Active] = useState(false);
  const [v2Orphan, setV2Orphan] = useState(false);
  const [v2Busy, setV2Busy] = useState(false);
  const [v2Password, setV2Password] = useState("");
  const [v2Code, setV2Code] = useState("");
  const [v2NeedsPassword, setV2NeedsPassword] = useState(false);
  const [v2Msg, setV2Msg] = useState("");
  const [v2Error, setV2Error] = useState("");
  const [v2Devices, setV2Devices] = useState<OwnDevice[] | null>(null);
  const [migrationNotices, setMigrationNotices] = useState<MigrationNoticeView[]>([]);
  const [v2Migrated, setV2Migrated] = useState(false);
  const [v2MigrationOffered, setV2MigrationOffered] = useState(false);
  const [v2Recovery, setV2Recovery] = useState<{
    state: string;
    lastError?: string;
  } | null>(null);
  const [v2Migrating, setV2Migrating] = useState(false);
  const [myDeviceId, setMyDeviceId] = useState<string | null>(null);
  const [v2Revoking, setV2Revoking] = useState<string | null>(null);
  const [keyMsg, setKeyMsg] = useState("");
  const [keyError, setKeyError] = useState("");

  const [alertOn, setAlertOn] = useState(alertsOn);
  const [profileCity, setProfileCity] = useState(user.city);
  const [exportPassword, setExportPassword] = useState("");
  const [revokeTarget, setRevokeTarget] = useState<string | null>(null);
  const [revokePassword, setRevokePassword] = useState("");
  const [revokeCode, setRevokeCode] = useState("");
  const errorRef = useRef<HTMLParagraphElement | null>(null);
  const cryptoRef = useRef<HTMLDetailsElement | null>(null);

  // El dispositivo v2 no se crea solo: publicar la identidad de este navegador
  // es una decisión (y puede pedir contraseña), así que aquí solo se mira si ya
  // existe para poder decirlo.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const bridge = await import("@/lib/e2e-v2-chat").catch(() => null);
      const active = bridge ? await bridge.hasV2Device(user.id).catch(() => false) : false;
      const mine = bridge ? await bridge.deviceIdFor(user.id).catch(() => null) : null;
      const localKeys = bridge ? await bridge.deviceKeysFor(user.id).catch(() => null) : null;
      const pendingNotices = bridge
        ? await bridge.migrationNotices(user.id).catch(() => [])
        : [];
      const migrated = bridge
        ? await bridge.hasVodozemacDevice(user.id).catch(() => false)
        : false;
      const recovery = bridge ? await bridge.pendingRecovery(user.id).catch(() => null) : null;
      const offered = bridge ? bridge.migrationOffered(user.id) : false;
      if (!cancelled) {
        setV2Active(active);
        setMyDeviceId(mine);
        setMigrationNotices(pendingNotices);
        setV2Migrated(migrated);
        setV2Recovery(recovery);
        setV2MigrationOffered(offered);
      }
      // La lista se pide dentro del efecto: así no depende de una función que
      // cambia en cada render.
      await api<{ devices: OwnDevice[] }>("/api/account/devices")
        .then((data) => {
          if (cancelled) return;
          setV2Devices(data.devices);
          // El dispositivo local puede haber sido retirado desde otro
          // navegador. Si el servidor ya no lo lista, no se puede seguir
          // diciendo que este navegador está activo.
          const listed = data.devices.find((device) => device.deviceId === mine);
          if (mine && !listed) {
            setV2Active(false);
            setV2Orphan(true);
          } else if (
            listed &&
            localKeys &&
            (listed.identityKey !== localKeys.identityKey ||
              listed.signingKey !== localKeys.signingKey)
          ) {
            // El servidor cambió las claves bajo el mismo id: este navegador ya
            // no puede recibir lo que se cifre con la identidad publicada.
            setV2Active(false);
            setV2Orphan(true);
            setV2Error(
              t("El servidor publica otras claves para este dispositivo. Vuelve a activar el cifrado v2."),
            );
          }
        })
        .catch(() => {
          if (!cancelled) setV2Devices([]);
        });
    })();
    return () => {
      cancelled = true;
    };
  }, [user.id, t]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const stored = await api<StoredKeys>("/api/account/keys");
        // Este bloque es la ranura web: la app móvil tiene la suya y no se
        // toca desde aquí.
        const web = stored.keys?.find((key) => key.platform === "web") ?? null;
        const identity = await ensureIdentity(user.id, { publishedKeyId: web?.keyId ?? null });
        if (cancelled) return;
        setLocalKeyId(identity.keyId);
        if (web) {
          setKeys(stored);
          return;
        }
        // Primera clave del navegador: se publica sola, igual que hace el shell
        // al entrar. Antes había que pulsar un botón y la sección parecía
        // pedir permiso para algo que ya estaba resuelto.
        try {
          const saved = await api<StoredKeys>("/api/account/keys", {
            method: "PUT",
            body: { ...identity.publicJwk, platform: "web" },
          });
          if (cancelled) return;
          setKeys(saved);
        } catch {
          // Si falla, se queda el botón manual con su explicación.
          if (!cancelled) setKeys(stored);
        }
      } catch {
        if (!cancelled) setKeyError(t("No se pudo cargar el estado del cifrado."));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [t, user.id]);

  useEffect(() => {
    let cancelled = false;
    api<TotpState>("/api/account/totp")
      .then((state) => {
        if (!cancelled) setTotp(state);
      })
      .catch((caught: unknown) => {
        // Sin este aviso la sección se quedaba en «Cargando…» para siempre.
        if (!cancelled) {
          setTotpError(
            caught instanceof Error
              ? caught.message
              : t("No se pudo cargar la verificación en dos pasos."),
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [t]);

  useEffect(() => {
    let cancelled = false;
    api<AccountEmail>("/api/account/email")
      .then((state) => {
        if (!cancelled) setEmailState(state);
      })
      .catch(() => {
        // Sin respuesta el panel sigue enseñando el correo de la sesión.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // El error de cualquier formulario se pinta arriba: si no se lleva el foco,
  // quien guarda desde el final de la página no llega a verlo.
  useEffect(() => {
    if (!accountError) return;
    const error = errorRef.current;
    if (!error) return;
    error.focus({ preventScroll: true });
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    error.scrollIntoView({ block: "center", behavior: reduce ? "auto" : "smooth" });
  }, [accountError]);

  // «Ir a Mi cuenta» desde una conversación llega con #cifrado: la sección
  // tiene que abrirse, no quedarse plegada a mitad de página.
  useEffect(() => {
    if (window.location.hash !== "#cifrado" || !cryptoRef.current) return;
    cryptoRef.current.open = true;
    cryptoRef.current.scrollIntoView({ block: "start" });
  }, []);

  // «Activo» significa que la clave de la cuenta es la de este navegador: si
  // hay otra publicada, este dispositivo no puede leer los mensajes nuevos.
  const keyActive = Boolean(keys?.keyId) && keys?.keyId === localKeyId;
  /** La cuenta ya cifra en algún dispositivo (aunque no sea este navegador). */
  const hasAnySlot = (keys?.keys?.length ?? 0) > 0;

  const completed = requests.filter((request) => request.status === "completed").length;
  const active = requests.filter((request) => ["pending", "accepted"].includes(request.status)).length;

  async function logout() {
    setPending(true);
    try {
      const { currentPushEndpoint } = await import("@/lib/push-client");
      const endpoint = await currentPushEndpoint();
      await api("/api/auth/logout", {
        method: "POST",
        body: endpoint ? { endpoint } : {},
      });
      router.replace(localePath(locale, "/"));
      router.refresh();
    } finally {
      setPending(false);
    }
  }

  async function savePrivacy(event: FormEvent) {
    event.preventDefault();
    setPrivacyBusy(true);
    setPrivacyMsg("");
    try {
      await api("/api/account/privacy", { method: "POST", body: privacy });
      setPrivacyMsg(t("Privacidad guardada."));
      router.refresh();
    } catch (caught) {
      setPrivacyMsg(caught instanceof Error ? caught.message : t("No se pudo guardar."));
    } finally {
      setPrivacyBusy(false);
    }
  }

  async function resendVerification() {
    setVerifyBusy(true);
    setVerifyMsg("");
    try {
      await api("/api/account/verify-email", { method: "POST" });
      setVerifyMsg(t("Enlace enviado. Revisa tu correo."));
    } catch (caught) {
      setVerifyMsg(caught instanceof Error ? caught.message : t("No se pudo enviar el enlace."));
    } finally {
      setVerifyBusy(false);
    }
  }

  /** Publica o sustituye la clave de este navegador; rotar exige la contraseña. */
  async function activateKey() {
    setKeyBusy(true);
    setKeyMsg("");
    setKeyError("");
    try {
      const publishedKeyId =
        keys?.keys?.find((key) => key.platform === "web")?.keyId ?? null;
      const identity = await ensureIdentity(user.id, { publishedKeyId });
      const body: Record<string, unknown> = { ...identity.publicJwk, platform: "web" };
      // Añadir la ranura a una cuenta que ya cifra pide la contraseña igual que
      // rotarla: si no, una sesión abierta bastaría para instalar otra clave.
      if ((keys?.keys?.length ?? 0) > 0) body.password = keyPassword;
      if (totp?.enabled) body.code = keyCode;
      const saved = await api<StoredKeys>("/api/account/keys", {
        method: "PUT",
        body,
      });
      setKeys(saved);
      setLocalKeyId(identity.keyId);
      setKeyPassword("");
      setKeyCode("");
      setKeyMsg(t("Cifrado activado en este navegador."));
      router.refresh();
    } catch (caught) {
      setKeyError(
        caught instanceof Error ? caught.message : t("No se pudo activar el cifrado."),
      );
    } finally {
      setKeyBusy(false);
    }
  }

  /** La lista de dispositivos de esta cuenta, con lo justo para gestionarlos. */
  async function loadV2Devices() {
    try {
      const data = await api<{ devices: OwnDevice[] }>("/api/account/devices");
      setV2Devices(data.devices);
    } catch {
      setV2Devices([]);
      setV2Error(t("No se pudieron cargar los dispositivos."));
    }
  }

  /**
   * Retira un dispositivo: deja de recibir claves nuevas.
   *
   * Si es este navegador, además se olvida su estado local: la clave privada no
   * sirve para nada una vez el servidor ya no la publica, y dejarla sería
   * conservar material que nadie va a usar.
   */
  async function revokeV2Device(deviceId: string, password = "", code = "") {
    setV2Revoking(deviceId);
    setV2Error("");
    setV2Msg("");
    try {
      await api(`/api/account/devices/${encodeURIComponent(deviceId)}`, {
        method: "DELETE",
        body: password ? { password, code } : undefined,
      });
      if (deviceId === myDeviceId) {
        const bridge = await import("@/lib/e2e-v2-chat");
        await bridge.forgetV2Device(user.id);
        setV2Active(false);
        setMyDeviceId(null);
      }
      setRevokeTarget(null);
      setRevokePassword("");
      setRevokeCode("");
      setV2Msg(t("Dispositivo retirado: ya no recibe claves nuevas."));
      await loadV2Devices();
    } catch (caught) {
      setV2Error(
        caught instanceof Error ? caught.message : t("No se pudo retirar el dispositivo."),
      );
    } finally {
      setV2Revoking(null);
    }
  }

  /** Con más de un dispositivo activo, retirar exige reautenticación. */
  async function dismissMigrationNotice() {
    const bridge = await import("@/lib/e2e-v2-chat").catch(() => null);
    await bridge?.dismissMigrationNotices(user.id).catch(() => undefined);
    setMigrationNotices([]);
  }

  async function migrateToVodozemac() {
    setV2Migrating(true);
    setV2Error("");
    setV2Msg("");
    try {
      const bridge = await import("@/lib/e2e-v2-chat");
      const result = await bridge.migrateV2Device(user.id);
      if (!result.ok) {
        setV2Error(result.error ?? t("No se pudo migrar el cifrado."));
        if (result.recovery) setV2Recovery(result.recovery);
        return;
      }
      setV2Migrated(true);
      setV2Recovery(null);
      setV2Orphan(false);
      setMigrationNotices(result.notices);
      setMyDeviceId(await bridge.deviceIdFor(user.id).catch(() => null));
      const pendingOtk = result.notices.some((notice) => notice.kind === "otk-pending");
      setV2Msg(
        t(
          pendingOtk
            ? "Cifrado migrado a vodozemac; las claves de un solo uso se repondrán en breve."
            : "Cifrado migrado a vodozemac en este navegador.",
        ),
      );
    } catch (caught) {
      setV2Error(caught instanceof Error ? caught.message : t("No se pudo migrar el cifrado."));
    } finally {
      setV2Migrating(false);
    }
  }

  async function resumeV2Recovery() {
    setV2Migrating(true);
    setV2Error("");
    setV2Msg("");
    try {
      const bridge = await import("@/lib/e2e-v2-chat");
      const result = await bridge.recoverV2Device(
        user.id,
        v2Password || undefined,
        v2Code || undefined,
      );
      if (!result.ok) {
        setV2Error(result.error ?? t("No se pudo reanudar la recuperación."));
        if (result.recovery) setV2Recovery(result.recovery);
        return;
      }
      setV2Migrated(true);
      setV2Recovery(null);
      setV2Active(true);
      setV2Orphan(false);
      setV2Password("");
      setV2Code("");
      setMigrationNotices(result.notices);
      setMyDeviceId(await bridge.deviceIdFor(user.id).catch(() => null));
      setV2Msg(t("Dispositivo recuperado."));
      await loadV2Devices();
    } catch (caught) {
      setV2Error(
        caught instanceof Error ? caught.message : t("No se pudo reanudar la recuperación."),
      );
    } finally {
      setV2Migrating(false);
    }
  }

  function requestRevoke(deviceId: string) {
    if ((v2Devices?.length ?? 0) > 1) {
      setRevokeTarget(deviceId);
      setRevokePassword("");
      setRevokeCode("");
      return;
    }
    void revokeV2Device(deviceId);
  }

  /**
   * Publica el dispositivo v2 de este navegador.
   *
   * Si el servidor pide contraseña —la cuenta ya tenía identidad— se muestra el
   * campo y se reintenta; no se guarda nada a medias.
   */
  async function activateV2Device() {
    setV2Busy(true);
    setV2Error("");
    setV2Msg("");
    try {
      const activated = await import("@/lib/e2e-v2-chat");
      // Si el servidor ya no lista el dispositivo local, hay que empezar de
      // cero: publicar el mismo id no lo resucita y la clave privada antigua
      // ya no sirve para las sesiones nuevas.
      if (v2Orphan) await activated.forgetV2Device(user.id);
      await activated.activateV2(user.id, v2Password || undefined, v2Code || undefined);
      setV2Orphan(false);
      setV2Active(true);
      setV2NeedsPassword(false);
      setV2Password("");
      setV2Code("");
      setV2Msg(t("Cifrado v2 activado en este navegador."));
      const fresh = await import("@/lib/e2e-v2-chat");
      setMyDeviceId(await fresh.deviceIdFor(user.id).catch(() => null));
      await loadV2Devices();
    } catch (caught) {
      const status = (caught as { status?: number }).status;
      const details =
        caught instanceof ClientApiError && caught.body && typeof caught.body === "object"
          ? ((caught.body as { details?: { totpRequired?: boolean } }).details ?? {})
          : {};
      if (status === 428 && details.totpRequired) {
        setV2Error(t("Confirma el código de verificación para publicar este dispositivo."));
      } else if (status === 428) {
        setV2NeedsPassword(true);
        setV2Error(t("Confirma tu contraseña para publicar este dispositivo."));
      } else {
        setV2Error(
          caught instanceof Error ? caught.message : t("No se pudo activar el cifrado v2."),
        );
      }
    } finally {
      setV2Busy(false);
    }
  }

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const city = String(data.get("city") ?? profileCity ?? user.city);
    setBusyAccount(true);
    setAccountError("");
    setAccountMsg("");
    try {
      await api("/api/account/profile", {
        method: "PATCH",
        body: {
          name: data.get("name"),
          city,
          bio: data.get("bio") ?? "",
          emailNotifications: data.get("emailNotifications") === "on",
        },
      });
      // El aviso de ciudad forma parte de este formulario: se guarda con el
      // resto para que dos checkboxes contiguos no tengan dos semánticas. Si
      // falla, el perfil ya está guardado y el mensaje debe decirlo.
      try {
        await api("/api/alerts/availability", {
          method: "POST",
          body: { city, enabled: alertOn },
        });
        setAccountMsg(t("Perfil actualizado."));
      } catch (caught) {
        setAccountError(
          t("El perfil se actualizó, pero no se pudo guardar el aviso de ciudad: {reason}", {
            reason: caught instanceof Error ? caught.message : t("error desconocido"),
          }),
        );
      }
      router.refresh();
    } catch (caught) {
      setAccountError(caught instanceof Error ? caught.message : t("No se pudo guardar el perfil."));
    } finally {
      setBusyAccount(false);
    }
  }

  async function startTotp(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTotpBusy(true);
    setTotpError("");
    setTotpMsg("");
    try {
      const data = await api<{ secret: string; otpauthUrl: string; qrDataUrl: string }>(
        "/api/account/totp/setup",
        { method: "POST", body: { password: totpPassword } },
      );
      setTotpSecret(data.secret);
      setTotpUri(data.otpauthUrl);
      setTotpQr(data.qrDataUrl);
      setTotpPassword("");
      setTotp((current) => ({ ...current, enabled: false, pending: true, recoveryRemaining: 0 }));
    } catch (caught) {
      setTotpError(caught instanceof Error ? caught.message : t("No se pudo generar el secreto."));
    } finally {
      setTotpBusy(false);
    }
  }

  async function enableTotp(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTotpBusy(true);
    setTotpError("");
    setTotpMsg("");
    try {
      const state = await api<TotpState & { recoveryCodes: string[] }>(
        "/api/account/totp/enable",
        { method: "POST", body: { code: totpCode } },
      );
      setTotp(state);
      setTotpSecret("");
      setTotpUri("");
      setTotpQr("");
      setTotpCode("");
      setTotpMsg(t("Verificación en dos pasos activada."));
      // Los códigos llegan una sola vez: se enseñan aquí mismo para que se
      // puedan guardar antes de salir de la página.
      setRecoveryCodes(state.recoveryCodes);
    } catch (caught) {
      setTotpError(caught instanceof Error ? caught.message : t("No se pudo activar la verificación."));
    } finally {
      setTotpBusy(false);
    }
  }

  async function regenerateRecovery(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setRecoveryBusy(true);
    setRecoveryError("");
    setRecoveryMsg("");
    setCopyMsg("");
    try {
      const state = await api<TotpState & { recoveryCodes: string[] }>(
        "/api/account/totp/recovery",
        { method: "POST", body: { password: recoveryPassword, code: recoveryCode } },
      );
      setTotp(state);
      setRecoveryCodes(state.recoveryCodes);
      setRecoveryPassword("");
      setRecoveryCode("");
      setRecoveryMsg(t("Códigos nuevos generados. Los anteriores ya no valen."));
    } catch (caught) {
      setRecoveryError(
        caught instanceof Error ? caught.message : t("No se pudieron generar los códigos."),
      );
    } finally {
      setRecoveryBusy(false);
    }
  }

  async function copyRecoveryCodes() {
    setCopyMsg("");
    try {
      await navigator.clipboard.writeText(recoveryCodes.join("\n"));
      setCopyMsg(t("Códigos copiados."));
    } catch {
      setCopyMsg(t("No se pudo copiar. Selecciona los códigos y cópialos a mano."));
    }
  }

  function downloadRecoveryCodes() {
    const text = [
      t("Códigos de recuperación de Wanderbibliothek"),
      t("Cada código sirve una vez. Guárdalos fuera del teléfono."),
      "",
      ...recoveryCodes,
    ].join("\n");
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "wanderbibliothek-codigos-de-recuperacion.txt";
    link.click();
    URL.revokeObjectURL(url);
  }

  async function requestEmail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setEmailBusy(true);
    setEmailError("");
    setEmailMsg("");
    try {
      const state = await api<AccountEmail>("/api/account/email", {
        method: "PATCH",
        body: { password: emailPassword, email: newEmail, code: emailCode },
      });
      setEmailState(state);
      setNewEmail("");
      setEmailPassword("");
      setEmailCode("");
      setEmailMsg(
        t("Te hemos enviado un enlace a {email}. El correo no cambia hasta que lo abras.", {
          email: state.pendingEmail ?? "",
        }),
      );
    } catch (caught) {
      setEmailError(caught instanceof Error ? caught.message : t("No se pudo cambiar el correo."));
    } finally {
      setEmailBusy(false);
    }
  }

  async function cancelEmailChangeRequest() {
    setEmailBusy(true);
    setEmailError("");
    setEmailMsg("");
    try {
      await api("/api/account/email", { method: "DELETE" });
      setEmailState((current) =>
        current ? { ...current, pendingEmail: null, pendingExpired: false } : current,
      );
      setEmailMsg(t("Cambio de correo cancelado."));
    } catch (caught) {
      setEmailError(
        caught instanceof Error ? caught.message : t("No se pudo cancelar el cambio de correo."),
      );
    } finally {
      setEmailBusy(false);
    }
  }

  async function disableTotp(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTotpBusy(true);
    setTotpError("");
    setTotpMsg("");
    try {
      const state = await api<TotpState>("/api/account/totp/disable", {
        method: "POST",
        body: { password: totpPassword, code: totpCode },
      });
      setTotp(state);
      setTotpPassword("");
      setTotpCode("");
      // Sin 2FA los códigos de recuperación no sirven para nada: se vacían
      // también en pantalla para no dejar la impresión de que siguen valiendo.
      setRecoveryCodes([]);
      setTotpMsg(t("Verificación en dos pasos desactivada."));
    } catch (caught) {
      setTotpError(caught instanceof Error ? caught.message : t("No se pudo desactivar la verificación."));
    } finally {
      setTotpBusy(false);
    }
  }

  async function changeOwnPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusyAccount(true);
    setAccountError("");
    setAccountMsg("");
    try {
      await api("/api/account/password", {
        method: "PATCH",
        body: { currentPassword, newPassword, code: accountCode },
      });
      setCurrentPassword("");
      setNewPassword("");
      setAccountCode("");
      setAccountMsg(t("Contraseña actualizada. Se cerraron las demás sesiones."));
    } catch (caught) {
      setAccountError(caught instanceof Error ? caught.message : t("No se pudo cambiar la contraseña."));
    } finally {
      setBusyAccount(false);
    }
  }

  async function downloadExport(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setExportBusy(true);
    setExportError("");
    try {
      const data = await api<unknown>("/api/account/export", {
        method: "POST",
        body: { password: exportPassword, code: accountCode },
      });
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `wanderbibliothek-${user.id}.json`;
      anchor.click();
      URL.revokeObjectURL(url);
      setExportPassword("");
      setAccountCode("");
    } catch (caught) {
      setExportError(caught instanceof Error ? caught.message : t("No se pudieron descargar tus datos."));
    } finally {
      setExportBusy(false);
    }
  }

  async function removeAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusyAccount(true);
    setAccountError("");
    try {
      await api("/api/account/delete", {
        method: "POST",
        body: { password: deletePassword, code: accountCode },
      });
      router.replace(localePath(locale, "/"));
      router.refresh();
    } catch (caught) {
      setAccountError(caught instanceof Error ? caught.message : t("No se pudo eliminar la cuenta."));
    } finally {
      setBusyAccount(false);
    }
  }

  return (
    <div className="account-settings">
      <dl className="profile-facts">
        <div>
          <dt>{t("Correo")}</dt>
          <dd>{user.email}</dd>
        </div>
        <div>
          <dt>{t("Ciudad")}</dt>
          <dd>{user.city}</dd>
        </div>
      </dl>

      <div className="profile-stats">
        <div>
          <strong>{publishedCount}</strong>
          <span>{t("publicados")}</span>
        </div>
        <div>
          <strong>{active}</strong>
          <span>{t("en curso")}</span>
        </div>
        <div>
          <strong>{completed}</strong>
          <span>{t("completados")}</span>
        </div>
      </div>

      {!user.emailVerified && (
        <div className="account-box verify-banner">
          <strong>{t("Confirma tu correo")}</strong>
          <p>
            {t("Te enviamos un enlace a")} <b>{user.email}</b>.{" "}
            {t("Sin confirmarlo no podrás recuperar la cuenta si olvidas la contraseña.")}
          </p>
          {verifyMsg && (
            <p className="action-feedback" role="status">
              {verifyMsg}
            </p>
          )}
          <button
            type="button"
            className="secondary-button small"
            onClick={resendVerification}
            disabled={verifyBusy}
          >
            {verifyBusy ? t("Enviando…") : t("Reenviar enlace")}
          </button>
        </div>
      )}

      {accountMsg && (
        <p className="action-feedback" role="status">
          {accountMsg}
        </p>
      )}
      {accountError && (
        <p
          ref={errorRef}
          className="form-error"
          id="account-error"
          role="alert"
          tabIndex={-1}
        >
          {accountError}
        </p>
      )}

      <div className="account-box">
        <h2 className="sr-only">{t("Editar perfil")}</h2>
        <details open>
          <summary>{t("Editar perfil")}</summary>
          <form onSubmit={saveProfile}>
            <label htmlFor="profile-name">{t("Nombre público")}</label>
            <input
              id="profile-name"
              aria-describedby={accountError ? "account-error" : undefined}
              name="name"
              key={user.name}
              defaultValue={user.name}
              autoComplete="nickname"
              minLength={2}
              maxLength={60}
              required
            />
            <p className="form-hint">
              {t("Así te ven las demás personas. Puedes usar un seudónimo.")}
            </p>
            <label htmlFor="profile-city">{t("Ciudad")}</label>
            <CityField
              id="profile-city"
              name="city"
              key={user.city}
              defaultValue={user.city}
              required
              onChange={setProfileCity}
              ariaDescribedBy={accountError ? "account-error" : undefined}
            />
            <label htmlFor="profile-bio">{t("Biografía (opcional)")}</label>
            <textarea
              id="profile-bio"
              aria-describedby={accountError ? "account-error" : undefined}
              name="bio"
              key={user.bio}
              defaultValue={user.bio}
              rows={3}
              maxLength={300}
            />
            <label className="checkbox-row" htmlFor="profile-email-notifications">
              <input
                id="profile-email-notifications"
                name="emailNotifications"
                type="checkbox"
                defaultChecked={user.emailNotifications}
              />
              {t("Recibir un correo cuando haya novedades importantes")}
            </label>
            <label className="checkbox-row" htmlFor="profile-city-alerts">
              <input
                id="profile-city-alerts"
                type="checkbox"
                checked={alertOn}
                onChange={(event) => setAlertOn(event.target.checked)}
              />
              {t("Avisarme de nuevos libros en {city}", {
                city: profileCity || user.city,
              })}
            </label>
            <button className="primary-button small" type="submit" disabled={busyAccount}>
              {t("Guardar perfil")}
            </button>
          </form>
        </details>

        <h2 className="sr-only">{t("Cambiar contraseña")}</h2>
        <details>
          <summary>{t("Cambiar contraseña")}</summary>
          <form onSubmit={changeOwnPassword}>
            <label htmlFor="current-password">{t("Contraseña actual")}</label>
            <input
              id="current-password"
              aria-describedby={accountError ? "account-error" : undefined}
              type="password"
              autoComplete="current-password"
              value={currentPassword}
              onChange={(event) => setCurrentPassword(event.target.value)}
              required
            />
            <label htmlFor="new-password">{t("Nueva contraseña")}</label>
            <input
              id="new-password"
              aria-describedby={accountError ? "account-error" : undefined}
              type="password"
              autoComplete="new-password"
              minLength={10}
              value={newPassword}
              onChange={(event) => setNewPassword(event.target.value)}
              required
            />
            {totp?.enabled && (
              <>
                <label htmlFor="password-code">{t("Código de verificación o de recuperación")}</label>
                <input
                  id="password-code"
                  type="text"
                  autoComplete="one-time-code"
                  value={accountCode}
                  onChange={(event) => setAccountCode(event.target.value)}
                  required
                />
              </>
            )}
            <button className="primary-button small" type="submit" disabled={busyAccount}>
              {t("Guardar contraseña")}
            </button>
          </form>
        </details>

        <h2 className="sr-only">{t("Correo de la cuenta")}</h2>
        <details>
          <summary id="correo">{t("Correo de la cuenta")}</summary>
          {emailError && (
            <p className="form-error" role="alert">
              {emailError}
            </p>
          )}
          {emailMsg && (
            <p className="action-feedback" role="status">
              {emailMsg}
            </p>
          )}
          <p className="form-hint">
            {t(
              "El correo sirve para entrar y para recuperar la cuenta. Nunca se enseña en el perfil.",
            )}
          </p>
          <dl className="account-summary">
            <div>
              <dt>{t("Correo actual")}</dt>
              <dd>{emailState?.email ?? user.email}</dd>
            </div>
            {emailState?.pendingEmail && (
              <div>
                <dt>{t("Pendiente de confirmar")}</dt>
                <dd>{emailState.pendingEmail}</dd>
              </div>
            )}
          </dl>
          {emailState?.pendingExpired && !emailState.pendingEmail && (
            <p className="form-note" role="status">
              {t("El enlace del cambio anterior caducó. Pide uno nuevo si sigues queriendo cambiar el correo.")}
            </p>
          )}
          {emailState?.pendingEmail && (
            <>
              <p className="form-note">
                {t(
                  "El cambio no se aplica hasta que abras el enlace que te hemos enviado a esa dirección.",
                )}
              </p>
              <button
                type="button"
                className="secondary-button small"
                disabled={emailBusy}
                onClick={() => void cancelEmailChangeRequest()}
              >
                {t("Cancelar el cambio")}
              </button>
            </>
          )}
          <form onSubmit={requestEmail}>
            <label htmlFor="email-new">{t("Nueva dirección de correo")}</label>
            <input
              id="email-new"
              type="email"
              autoComplete="email"
              maxLength={254}
              value={newEmail}
              onChange={(event) => setNewEmail(event.target.value)}
              required
            />
            <label htmlFor="email-password">{t("Contraseña actual")}</label>
            <input
              id="email-password"
              type="password"
              autoComplete="current-password"
              value={emailPassword}
              onChange={(event) => setEmailPassword(event.target.value)}
              required
            />
            {totp?.enabled && (
              <>
                <label htmlFor="email-code">{t("Código de verificación o de recuperación")}</label>
                <input
                  id="email-code"
                  autoComplete="one-time-code"
                  maxLength={20}
                  value={emailCode}
                  onChange={(event) => setEmailCode(event.target.value)}
                  required
                />
              </>
            )}
            <button className="primary-button small" type="submit" disabled={emailBusy}>
              {emailBusy ? t("Enviando…") : t("Enviar enlace de confirmación")}
            </button>
          </form>
        </details>

        <h2 className="sr-only">{t("Cifrado de mensajes")}</h2>
        <details className="crypto-section" id="cifrado" ref={cryptoRef}>
          <summary>
            <span>{t("Cifrado de mensajes")}</span>
            <span className={`crypto-badge${keyActive ? " is-on" : ""}`}>
              {keys === null
                ? t("Comprobando…")
                : keyActive
                  ? t("Activo")
                  : t("Sin activar")}
            </span>
          </summary>
          {keyMsg && (
            <p className="action-feedback" role="status">
              {keyMsg}
            </p>
          )}
          {keyError && (
            <p className="form-error" role="alert">
              {keyError}
            </p>
          )}

          <div className="crypto-status">
            <span className={`crypto-icon${keyActive ? " is-on" : ""}`} aria-hidden="true">
              {keyActive ? <ShieldCheck size={18} /> : <Lock size={18} />}
            </span>
            <div>
              <strong>
                {keys === null
                  ? t("Comprobando el estado del cifrado…")
                  : keyActive
                    ? t("Este navegador puede leer las conversaciones")
                    : keys.keyId
                      ? t("Tu cuenta ya tiene una clave, pero no es la de este navegador")
                      : t("Este navegador todavía no está cifrado")}
              </strong>
              <p>
                {keys === null
                  ? t("En cuanto esté, se dirá aquí si este navegador puede leer las conversaciones.")
                  : keyActive
                    ? t(
                        "La conversación de cada intercambio se cifra con una clave que solo existe aquí: el servidor guarda un sobre que no puede abrir.",
                      )
                    : keys.keyId
                      ? t(
                          "Puedes entrar desde el dispositivo donde la creaste o sustituirla aquí con tu contraseña: al hacerlo, el anterior deja de leer los mensajes nuevos.",
                        )
                      : (keys.keys?.length ?? 0) > 0
                        ? t(
                            "Tu cuenta ya cifra desde otro dispositivo. Con tu contraseña puedes añadir también la clave de este navegador: las dos leerán los mensajes nuevos.",
                          )
                        : t(
                            "Se crea y se publica sola al entrar con tu cuenta. Si esa publicación falló, puedes hacerlo aquí a mano.",
                          )}
              </p>
            </div>
          </div>

          <dl className="crypto-facts">
            <div>
              <dt>{t("Huella de este navegador")}</dt>
              <dd>
                {keyActive ? (
                  <code className="secret-code">{keys?.keyId?.slice(0, 8)}</code>
                ) : (
                  <span>{t("Sin clave en este navegador")}</span>
                )}
              </dd>
            </div>
            {/* Solo se enseña la clave de la cuenta cuando no es la de este
                navegador: repetir dos veces la misma huella solo confunde. */}
            {keys?.keyId && !keyActive && (
              <div>
                <dt>{t("Clave de la cuenta")}</dt>
                <dd>
                  <code className="secret-code">{keys.keyId.slice(0, 8)}</code>
                </dd>
              </div>
            )}
            {keys?.keys?.some((key) => key.platform === "android") && (
              <div>
                <dt>{t("Clave de otro dispositivo")}</dt>
                <dd>
                  <code className="secret-code">
                    {keys.keys
                      .find((key) => key.platform === "android")!
                      .keyId.slice(0, 8)}
                  </code>
                </dd>
              </div>
            )}
            {keys && keys.history.length > 0 && (
              <div>
                <dt>{t("Último cambio")}</dt>
                <dd>{formatWhen(keys.history[0]!.createdAt, locale)}</dd>
              </div>
            )}
          </dl>

          <ul className="crypto-list">
            <li>{t("La clave privada no sale de este navegador: no se puede exportar, ni siquiera para la administración.")}</li>
            <li>{t("Ni quien administra la web puede leer el contenido: el panel solo muestra «mensaje cifrado».")}</li>
            <li>{t("Los mensajes nuevos se cifran con la clave publicada de la cuenta: cualquier navegador que la tenga puede leerlos.")}</li>
          </ul>

          {keys !== null && !keyActive && !hasAnySlot && (
            totp?.enabled ? (
              <form onSubmit={(event) => { event.preventDefault(); void activateKey(); }}>
                <label htmlFor="key-code">
                  {t("Código de verificación o de recuperación")}
                  <input
                    id="key-code"
                    type="text"
                    autoComplete="one-time-code"
                    value={keyCode}
                    onChange={(event) => setKeyCode(event.target.value)}
                    required
                  />
                </label>
                <button
                  className="secondary-button small"
                  type="submit"
                  disabled={keyBusy || !keyCode}
                >
                  {keyBusy ? t("Activando…") : t("Activar el cifrado en este navegador")}
                </button>
              </form>
            ) : (
              <button
                className="secondary-button small"
                type="button"
                disabled={keyBusy}
                onClick={() => void activateKey()}
              >
                {keyBusy ? t("Activando…") : t("Activar el cifrado en este navegador")}
              </button>
            )
          )}

          {keys !== null && !keyActive && hasAnySlot && (
            <form onSubmit={(event) => {
              event.preventDefault();
              void activateKey();
            }}>
              <label htmlFor="key-password">
                {t("Contraseña actual")}
                <input
                  id="key-password"
                  type="password"
                  autoComplete="current-password"
                  value={keyPassword}
                  onChange={(event) => setKeyPassword(event.target.value)}
                  required
                />
              </label>
              {totp?.enabled && (
                <label htmlFor="key-code-existing">
                  {t("Código de verificación o de recuperación")}
                  <input
                    id="key-code-existing"
                    type="text"
                    autoComplete="one-time-code"
                    value={keyCode}
                    onChange={(event) => setKeyCode(event.target.value)}
                    required
                  />
                </label>
              )}
              <p className="form-hint">
                {keys.keyId
                  ? t(
                      "Al sustituir la clave desde aquí, el otro dispositivo deja de leer los mensajes nuevos. Pide la contraseña para que nadie pueda hacerlo desde una sesión abierta.",
                    )
                  : t(
                      "Pide la contraseña para que nadie pueda añadir su propia clave desde una sesión abierta.",
                    )}
              </p>
              <button
                className="secondary-button small"
                type="submit"
                disabled={keyBusy || !keyPassword || (Boolean(totp?.enabled) && !keyCode)}
              >
                {keyBusy ? t("Activando…") : t("Usar la clave de este navegador")}
              </button>
            </form>
          )}
          <div className="v2-device">
            <h4>{t("Cifrado de nueva generación (v2)")}</h4>
            <p className="form-hint">
              {t(
                "Cada dispositivo tiene su propia clave y cada mensaje una clave distinta: si te quitan el aparato hoy, no podrán leer lo de ayer. Hace falta activarlo en cada navegador.",
              )}
            </p>
            {v2Error && (
              <p className="form-error" role="alert">
                {v2Error}
              </p>
            )}
            {v2Msg && (
              <p className="action-feedback" role="status">
                {v2Msg}
              </p>
            )}
            {migrationNotices.length > 0 && (
              <div className="form-note" role="status">
                <ul>
                  {migrationNotices.map((notice) => (
                    <li key={`${notice.kind}:${notice.message}`}>{t(notice.message)}</li>
                  ))}
                </ul>
                <button
                  type="button"
                  className="secondary-button small"
                  onClick={() => void dismissMigrationNotice()}
                >
                  {t("Entendido")}
                </button>
              </div>
            )}
            {v2Devices && v2Devices.length > 0 && (
              <div className="v2-devices">
                <h5>{t("Dispositivos de cifrado")}</h5>
                <ul>
                  {v2Devices.map((device) => (
                    <li key={device.deviceId}>
                      <code>{shortDeviceId(device.deviceId)}</code>
                      {device.deviceId === myDeviceId && (
                        <span className="form-hint"> · {t("Este navegador")}</span>
                      )}
                      {device.deviceId !== myDeviceId &&
                        (revokeTarget === device.deviceId ? (
                          <form
                            className="device-revoke-form"
                            onSubmit={(event) => {
                              event.preventDefault();
                              void revokeV2Device(device.deviceId, revokePassword, revokeCode);
                            }}
                          >
                            <label htmlFor={`revoke-password-${device.deviceId}`}>
                              {t("Contraseña actual")}
                              <input
                                id={`revoke-password-${device.deviceId}`}
                                type="password"
                                autoComplete="current-password"
                                value={revokePassword}
                                onChange={(event) => setRevokePassword(event.target.value)}
                                required
                              />
                            </label>
                            {totp?.enabled && (
                              <label htmlFor={`revoke-code-${device.deviceId}`}>
                                {t("Código de verificación o de recuperación")}
                                <input
                                  id={`revoke-code-${device.deviceId}`}
                                  type="text"
                                  autoComplete="one-time-code"
                                  value={revokeCode}
                                  onChange={(event) => setRevokeCode(event.target.value)}
                                  required
                                />
                              </label>
                            )}
                            <button
                              type="submit"
                              className="secondary-button small"
                              disabled={
                                v2Revoking !== null ||
                                !revokePassword ||
                                (Boolean(totp?.enabled) && !revokeCode)
                              }
                            >
                              {v2Revoking === device.deviceId
                                ? t("Retirando…")
                                : t("Confirmar retirada")}
                            </button>
                            <button
                              type="button"
                              className="secondary-button small"
                              disabled={v2Revoking !== null}
                              onClick={() => {
                                setRevokeTarget(null);
                                setRevokePassword("");
                                setRevokeCode("");
                              }}
                            >
                              {t("Cancelar")}
                            </button>
                          </form>
                        ) : (
                          <button
                            type="button"
                            className="secondary-button small"
                            aria-label={`${t("Retirar el dispositivo")} ${shortDeviceId(device.deviceId)}`}
                            disabled={v2Revoking !== null}
                            onClick={() => requestRevoke(device.deviceId)}
                          >
                            {v2Revoking === device.deviceId
                              ? t("Retirando…")
                              : t("Retirar dispositivo")}
                          </button>
                        ))}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {v2Active || v2Recovery ? (
              <>
                {v2Active && (
                  <p className="action-feedback" role="status">
                    {t("Este navegador ya tiene su dispositivo v2.")}
                  </p>
                )}
                {v2Active && v2MigrationOffered && v2Migrated && (
                  <p className="form-note" role="status">
                    {t("Este navegador usa vodozemac.")}
                  </p>
                )}
                {v2Active && v2MigrationOffered && !v2Migrated && !v2Recovery && (
                  <div className="form-note" role="status">
                    <p>
                      {t(
                        "Migrar el cifrado de este navegador a vodozemac conserva la identidad y las sesiones existentes.",
                      )}
                    </p>
                    <button
                      type="button"
                      className="secondary-button small"
                      disabled={v2Migrating}
                      onClick={() => void migrateToVodozemac()}
                    >
                      {v2Migrating ? t("Migrando…") : t("Migrar a vodozemac")}
                    </button>
                  </div>
                )}
                {v2Recovery && (
                  <form
                    className="form-note"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void resumeV2Recovery();
                    }}
                  >
                    <p role="status">
                      {t(
                        "La recuperación del cifrado quedó a medias. Introduce tu contraseña para terminarla.",
                      )}
                    </p>
                    <p className="form-note">
                      {t(
                        "La recuperación crea una identidad nueva: el número de seguridad cambiará y el historial local de este navegador puede dejar de estar disponible.",
                      )}
                    </p>
                    {v2Recovery.lastError && (
                      <p className="form-error" role="alert">
                        {v2Recovery.lastError}
                      </p>
                    )}
                    <label htmlFor="v2-recovery-password">
                      {t("Contraseña actual")}
                      <input
                        id="v2-recovery-password"
                        type="password"
                        autoComplete="current-password"
                        value={v2Password}
                        onChange={(event) => setV2Password(event.target.value)}
                        required
                      />
                    </label>
                    {totp?.enabled && (
                      <label htmlFor="v2-recovery-code">
                        {t("Código de verificación o de recuperación")}
                        <input
                          id="v2-recovery-code"
                          type="text"
                          autoComplete="one-time-code"
                          value={v2Code}
                          onChange={(event) => setV2Code(event.target.value)}
                          required
                        />
                      </label>
                    )}
                    <button
                      type="submit"
                      className="secondary-button small"
                      disabled={
                        v2Migrating || !v2Password || (Boolean(totp?.enabled) && !v2Code)
                      }
                    >
                      {v2Migrating ? t("Reanudando…") : t("Reanudar recuperación")}
                    </button>
                  </form>
                )}
              </>
            ) : (
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  void activateV2Device();
                }}
              >
                {v2Orphan && (
                  <p className="form-note" role="status">
                    {t(
                      "Este dispositivo ya no está activo en el servidor. Al volver a activar el cifrado se creará uno nuevo en este navegador y se perderá el historial local de v2; los mensajes anteriores no se podrán leer aquí.",
                    )}
                  </p>
                )}
                {v2NeedsPassword && (
                  <label htmlFor="v2-password">
                    {t("Contraseña actual")}
                    <input
                      id="v2-password"
                      type="password"
                      autoComplete="current-password"
                      value={v2Password}
                      onChange={(event) => setV2Password(event.target.value)}
                      required
                    />
                  </label>
                )}
                {totp?.enabled && (
                  <label htmlFor="v2-code">
                    {t("Código de verificación o de recuperación")}
                    <input
                      id="v2-code"
                      type="text"
                      autoComplete="one-time-code"
                      value={v2Code}
                      onChange={(event) => setV2Code(event.target.value)}
                      required
                    />
                  </label>
                )}
                <button
                  className="secondary-button small"
                  type="submit"
                  disabled={
                    v2Busy ||
                    (v2NeedsPassword && !v2Password) ||
                    (Boolean(totp?.enabled) && !v2Code)
                  }
                >
                  {v2Busy
                    ? t("Activando…")
                    : v2Orphan
                      ? t("Volver a activar el cifrado v2 en este navegador")
                      : t("Activar el cifrado v2 en este navegador")}
                </button>
              </form>
            )}
          </div>
        </details>

        <h2 className="sr-only">{t("Verificación en dos pasos")}</h2>
        <details>
          <summary>{t("Verificación en dos pasos")}</summary>
          {totpError && (
            <p className="form-error" role="alert">
              {totpError}
            </p>
          )}
          {totpMsg && (
            <p className="action-feedback" role="status">
              {totpMsg}
            </p>
          )}
          {/* Los códigos se enseñan una sola vez: al activar y al regenerarlos.
              Después solo queda el hash, así que aquí no hay nada que «volver a
              ver». */}
          {recoveryCodes.length > 0 && (
            <div className="recovery-codes">
              <h3>{t("Guarda estos códigos de recuperación")}</h3>
              <p className="form-note">
                {t(
                  "Cada código sirve una vez y sustituye al de la aplicación si pierdes el teléfono. Guárdalos fuera del propio teléfono.",
                )}
              </p>
              <ul className="recovery-list">
                {recoveryCodes.map((code) => (
                  <li key={code}>
                    <code>{code}</code>
                  </li>
                ))}
              </ul>
              <div className="recovery-actions">
                <button
                  type="button"
                  className="secondary-button small"
                  onClick={() => void copyRecoveryCodes()}
                >
                  {t("Copiar códigos")}
                </button>
                <button
                  type="button"
                  className="secondary-button small"
                  onClick={downloadRecoveryCodes}
                >
                  {t("Descargar")}
                </button>
                <button
                  type="button"
                  className="primary-button small"
                  onClick={() => {
                    setRecoveryCodes([]);
                    setCopyMsg("");
                  }}
                >
                  {t("Ya los he guardado")}
                </button>
              </div>
              {copyMsg && (
                <p className="form-hint" role="status">
                  {copyMsg}
                </p>
              )}
            </div>
          )}

          {totp === null ? (
            <p className="form-hint">{totpError ? t("No se pudo cargar el estado.") : t("Cargando…")}</p>
          ) : totp.enabled ? (
            <>
              <form onSubmit={disableTotp}>
                <p className="form-hint">
                  {t("La cuenta pide un código de tu aplicación de autenticación al entrar.")}
                </p>
                <label htmlFor="totp-disable-password">{t("Contraseña actual")}</label>
                <input
                  id="totp-disable-password"
                  type="password"
                  autoComplete="current-password"
                  value={totpPassword}
                  onChange={(event) => setTotpPassword(event.target.value)}
                  required
                />
                <label htmlFor="totp-disable-code">
                  {t("Código de verificación o de recuperación")}
                </label>
                <input
                  id="totp-disable-code"
                  autoComplete="one-time-code"
                  maxLength={20}
                  value={totpCode}
                  onChange={(event) => setTotpCode(event.target.value)}
                  required
                />
                <button className="secondary-button small" type="submit" disabled={totpBusy}>
                  {t("Desactivar")}
                </button>
              </form>

              <h3>{t("Códigos de recuperación")}</h3>
              {recoveryError && (
                <p className="form-error" role="alert">
                  {recoveryError}
                </p>
              )}
              {recoveryMsg && (
                <p className="action-feedback" role="status">
                  {recoveryMsg}
                </p>
              )}
              {totp.recoveryRemaining === 0 ? (
                <p className="form-error" role="alert">
                  {t("No te quedan códigos de recuperación.")}
                </p>
              ) : (
                <p className="form-note">
                  {totp.recoveryRemaining === 1
                    ? t("Te queda 1 código de recuperación.")
                    : t("Te quedan {n} códigos de recuperación.", { n: totp.recoveryRemaining })}
                </p>
              )}
              <details>
                <summary>{t("Generar códigos nuevos")}</summary>
                <p className="form-hint">
                  {t("Al generarlos, los códigos que ya tenías dejan de valer.")}
                </p>
                <form onSubmit={regenerateRecovery}>
                  <label htmlFor="recovery-password">{t("Contraseña actual")}</label>
                  <input
                    id="recovery-password"
                    type="password"
                    autoComplete="current-password"
                    value={recoveryPassword}
                    onChange={(event) => setRecoveryPassword(event.target.value)}
                    required
                  />
                  <label htmlFor="recovery-code">
                    {t("Código de verificación o de recuperación")}
                  </label>
                  <input
                    id="recovery-code"
                    autoComplete="one-time-code"
                    maxLength={20}
                    value={recoveryCode}
                    onChange={(event) => setRecoveryCode(event.target.value)}
                    required
                  />
                  <button className="secondary-button small" type="submit" disabled={recoveryBusy}>
                    {t("Generar códigos nuevos")}
                  </button>
                </form>
              </details>
            </>
          ) : totpSecret ? (
            <form onSubmit={enableTotp}>
              <p className="form-hint">
                {t("Escanea este código con tu aplicación de autenticación o añade la clave a mano:")}
              </p>
              {totpQr && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  className="totp-qr"
                  src={totpQr}
                  alt={t("Código QR para configurar la verificación en dos pasos")}
                />
              )}
              <p>
                <code className="secret-code">{totpSecret}</code>
              </p>
              <a className="text-link" href={totpUri}>
                {t("Abrir en la aplicación de autenticación")}
              </a>
              <label htmlFor="totp-enable-code">{t("Código de 6 dígitos")}</label>
              <input
                id="totp-enable-code"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                maxLength={6}
                value={totpCode}
                onChange={(event) => setTotpCode(event.target.value)}
                required
              />
              <button className="secondary-button small" type="submit" disabled={totpBusy}>
                {t("Activar")}
              </button>
            </form>
          ) : (
            <form onSubmit={startTotp}>
              <p className="form-hint">
                {t("Protege la cuenta con un código temporal además de la contraseña. Se pedirá también al entrar.")}
              </p>
              <label htmlFor="totp-setup-password">{t("Contraseña actual")}</label>
              <input
                id="totp-setup-password"
                type="password"
                autoComplete="current-password"
                value={totpPassword}
                onChange={(event) => setTotpPassword(event.target.value)}
                required
              />
              <button className="secondary-button small" type="submit" disabled={totpBusy}>
                {t("Generar secreto")}
              </button>
            </form>
          )}
        </details>

      </div>

      <div className="account-box">
        <h2 className="sr-only">{t("Privacidad y datos")}</h2>
        <details>
          <summary>{t("Privacidad y datos")}</summary>
          <form onSubmit={savePrivacy}>
            <p className="form-note">
              {t("Decides qué ve la comunidad. El correo nunca se enseña.")}
            </p>
            <label htmlFor="privacy-profile">{t("Quién puede ver mi perfil")}</label>
            <select
              id="privacy-profile"
              value={privacy.profileVisibility}
              onChange={(event) =>
                setPrivacy({ ...privacy, profileVisibility: event.target.value as typeof privacy.profileVisibility })
              }
            >
              <option value="members">{t("Toda la comunidad")}</option>
              <option value="followers">{t("Solo a quienes me siguen")}</option>
              <option value="private">{t("Solo yo")}</option>
            </select>
            <p className="form-hint">
              {t("Tu nombre sigue visible para que puedan identificarte; el resto no.")}
            </p>

            <label htmlFor="privacy-city">{t("Mi ciudad")}</label>
            <select
              id="privacy-city"
              value={privacy.cityPrecision}
              onChange={(event) =>
                setPrivacy({ ...privacy, cityPrecision: event.target.value as typeof privacy.cityPrecision })
              }
            >
              <option value="exact">{t("Mostrar mi ciudad")}</option>
              <option value="hidden">{t("No mostrar mi ciudad")}</option>
            </select>
            <p className="form-note">
              {t("En un intercambio aceptado la otra persona sí ve la ciudad: sin ella no se puede quedar.")}
            </p>

            <label htmlFor="privacy-sign">{t("Firmar reseñas y comentarios")}</label>
            <select
              id="privacy-sign"
              value={privacy.signAs}
              onChange={(event) =>
                setPrivacy({ ...privacy, signAs: event.target.value as typeof privacy.signAs })
              }
            >
              <option value="name">{t("Con mi nombre")}</option>
              <option value="community">{t("Como una persona de la comunidad")}</option>
            </select>

            <label className="checkbox-row" htmlFor="privacy-journey">
              <input
                id="privacy-journey"
                type="checkbox"
                checked={privacy.showJourney}
                onChange={(event) =>
                  setPrivacy({ ...privacy, showJourney: event.target.checked })
                }
              />
              <span>{t("Contar el viaje de mis ejemplares")}</span>
            </label>
            <p className="form-note">
              {t("En la ficha, quien tiene sesión ve las ciudades y los meses por los que ha pasado el libro, nunca las personas. Si lo apagas, el recorrido no se enseña.")}
            </p>

            <label htmlFor="privacy-dm">{t("Quién puede escribirme")}</label>
            <select
              id="privacy-dm"
              value={privacy.dmPolicy}
              onChange={(event) =>
                setPrivacy({ ...privacy, dmPolicy: event.target.value as typeof privacy.dmPolicy })
              }
            >
              <option value="mutual">{t("Quien me sigue y sigo")}</option>
              <option value="exchanged">{t("Solo tras un intercambio")}</option>
            </select>

            {privacyMsg && (
              <p className="action-feedback" role="status">
                {privacyMsg}
              </p>
            )}
            <button className="primary-button small" type="submit" disabled={privacyBusy}>
              {privacyBusy ? t("Guardando…") : t("Guardar privacidad")}
            </button>
          </form>
          <hr className="account-divider" />
          <h3>{t("Descargar mis datos")}</h3>
          <p className="form-hint">
            {t("Descarga un archivo JSON con los datos de tu cuenta.")}
          </p>
          <form onSubmit={downloadExport}>
            <label htmlFor="export-password">{t("Contraseña actual")}</label>
            <input
              id="export-password"
              type="password"
              autoComplete="current-password"
              value={exportPassword}
              onChange={(event) => setExportPassword(event.target.value)}
              required
            />
            {totp?.enabled && (
              <>
                <label htmlFor="export-code">{t("Código de verificación o de recuperación")}</label>
                <input
                  id="export-code"
                  type="text"
                  autoComplete="one-time-code"
                  value={accountCode}
                  onChange={(event) => setAccountCode(event.target.value)}
                  required
                />
              </>
            )}
            {exportError && (
              <p className="form-error" role="alert">
                {exportError}
              </p>
            )}
            <button
              className="secondary-button small"
              type="submit"
              disabled={exportBusy || !exportPassword || (Boolean(totp?.enabled) && !accountCode)}
            >
              <Download size={14} />{" "}
              {exportBusy ? t("Descargando…") : t("Descargar mis datos")}
            </button>
          </form>

          <div className="danger-zone">
            <h3>{t("Eliminar cuenta")}</h3>
            <form onSubmit={removeAccount}>
              <p>{t("Se retirarán tus publicaciones y se cerrará la sesión.")}</p>
              <label htmlFor="delete-password">{t("Confirma con tu contraseña")}</label>
              <input
                id="delete-password"
                aria-describedby={accountError ? "account-error" : undefined}
                type="password"
                autoComplete="current-password"
                value={deletePassword}
                onChange={(event) => setDeletePassword(event.target.value)}
                required
              />
              {totp?.enabled && (
                <>
                  <label htmlFor="delete-code">{t("Código de verificación o de recuperación")}</label>
                  <input
                    id="delete-code"
                    type="text"
                    autoComplete="one-time-code"
                    value={accountCode}
                    onChange={(event) => setAccountCode(event.target.value)}
                    required
                  />
                </>
              )}
              <button className="secondary-button small danger" type="submit" disabled={busyAccount}>
                {t("Eliminar mi cuenta")}
              </button>
            </form>
          </div>
        </details>
      </div>

      <div className="account-box">
        <h2 className="sr-only">{t("Primeros pasos")}</h2>
        <details>
          <summary>{t("Primeros pasos")}</summary>
          <p className="form-note">
            {t("El tour de bienvenida se ofrece a las cuentas que aún no han publicado ni pedido nada. Puedes volver a verlo cuando quieras.")}
          </p>
          <a className="secondary-button small" href={`${localePath(locale, "/")}?tour=1`}>
            {t("Ver el tour otra vez")}
          </a>
        </details>
      </div>

      <PushPanel />

      <SessionsPanel />

      <div className="account-settings-footer">
        <button type="button" className="secondary-button" onClick={logout} disabled={pending}>
          <LogOut size={15} /> {pending ? t("Saliendo…") : t("Cerrar sesión")}
        </button>
      </div>
    </div>
  );
}