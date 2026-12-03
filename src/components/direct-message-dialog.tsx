"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useOptimistic,
  useRef,
  useState,
  useTransition,
  type FormEvent,
} from "react";
import { Lock, Send, TriangleAlert } from "lucide-react";
import { Dialog } from "./dialog";
import { api } from "@/lib/client-api";
import type { DirectThreadView } from "@/lib/domain";
import {
  decryptForThread,
  directAad,
  encryptForRecipients,
  ensureIdentity,
  isEncryptionSupported,
  safetyNumber,
  type RecipientKey,
} from "@/lib/e2e";
import { formatWhen } from "@/lib/text";
import { useI18n } from "./i18n-provider";
import { localePath } from "@/lib/locale";

/**
 * Las dos partes derivan la misma clave a partir del par de identificadores
 * ordenado, así que la conversación se puede cifrar antes de que exista la fila
 * en la base de datos (el primer mensaje la crea).
 */
export function directConversationId(a: string, b: string): string {
  return `dm:${[a, b].sort().join(":")}`;
}

function shortFingerprint(keyId: string | null): string {
  if (!keyId) return "sin clave";
  return keyId.slice(0, 4).toUpperCase() + " " + keyId.slice(4, 8).toUpperCase();
}

type Prepared = {
  payload: DirectThreadView;
  privateKey: CryptoKey | null;
  myKeyId: string | null;
  peerKeys: RecipientKey[];
  texts: Record<string, string>;
  /** Este navegador no tiene publicada su clave en la ranura web. */
  keyChanged: boolean;
  /** Huella que las dos partes pueden comparar por otro canal. */
  safety: string | null;
  /** Huella de los dispositivos v2, si este navegador tiene uno. */
  v2Safety: string | null;
  /** Mensajes v2 que no se han podido descifrar en este dispositivo. */
  v2Failed: number;
  /** La verificación del dispositivo de la otra parte falló, si pasó. */
  v2Blocked: string | null;
};

/** Claves de la otra persona; admite un servidor anterior a la v40. */
function peerEntries(peer: DirectThreadView["peer"]): RecipientKey[] {
  if (peer.keys && peer.keys.length > 0) {
    return peer.keys.map((key) => ({ keyId: key.keyId, publicJwk: key.publicJwk }));
  }
  if (peer.keyId && peer.keyJwk) {
    return [{ keyId: peer.keyId, publicJwk: peer.keyJwk }];
  }
  return [];
}

/**
 * El protocolo v2 se carga aparte: arrastra libolm (WASM) y solo hace falta
 * cuando este navegador tiene ya su dispositivo. Sin él, el hilo funciona con
 * v1 exactamente igual que antes.
 */
let v2Module: Promise<typeof import("@/lib/e2e-v2-chat") | null> | null = null;
async function getV2(): Promise<typeof import("@/lib/e2e-v2-chat") | null> {
  if (!v2Module) {
    v2Module = import("@/lib/e2e-v2-chat").catch(() => null);
  }
  const bridge = await v2Module;
  if (!bridge) {
    // Un fallo de carga no se cachea: el siguiente intento puede funcionar.
    v2Module = null;
    return null;
  }
  return bridge.v2Supported() ? bridge : null;
}

/**
 * Trae el hilo y lo descifra en este navegador. Si la cuenta todavía no tiene
 * clave publicada se publica la de este navegador y se vuelve a pedir el hilo;
 * si ya hay otra distinta no se puede sustituir sin la contraseña y se avisa.
 */
async function fetchThread(peerId: string, mayPublish: boolean): Promise<Prepared> {
  const payload = await api<DirectThreadView>(`/api/direct/${peerId}`);
  const peerKeys = peerEntries(payload.peer);
  if (peerKeys.length === 0 || !isEncryptionSupported()) {
    return {
      payload,
      privateKey: null,
      myKeyId: null,
      peerKeys,
      texts: {},
      keyChanged: false,
      safety: null,
      v2Safety: null,
      v2Failed: 0,
      v2Blocked: null,
    };
  }
  const serverKeys = payload.me.keys ?? [];
  const webSlot = serverKeys.find((key) => key.platform === "web") ?? null;
  const identity = await ensureIdentity(payload.me.id, {
    publishedKeyId: webSlot?.keyId ?? null,
  });
  if (!webSlot && mayPublish) {
    // Primera clave del navegador: se publica sola (TOFU). Si la cuenta ya
    // cifra desde otro dispositivo, el servidor pide la contraseña (428) y no
    // se publica nada: se avisa para hacerlo desde «Mi cuenta».
    try {
      await api("/api/account/keys", {
        method: "PUT",
        body: { ...identity.publicJwk, platform: "web" },
      });
    } catch {
      return {
        payload,
        privateKey: null,
        myKeyId: null,
        peerKeys,
        texts: {},
        keyChanged: true,
        safety: null,
        v2Safety: null,
        v2Failed: 0,
        v2Blocked: null,
      };
    }
    return fetchThread(peerId, false);
  }
  if (webSlot && webSlot.keyId !== identity.keyId) {
    // Otra clave ocupa la ranura web: este navegador no puede leer sin
    // sustituirla, y eso exige la contraseña desde «Mi cuenta».
    return {
      payload,
      privateKey: null,
      myKeyId: null,
      peerKeys,
      texts: {},
      keyChanged: true,
      safety: null,
      v2Safety: null,
      v2Failed: 0,
      v2Blocked: null,
    };
  }
  const conversationId = directConversationId(payload.me.id, payload.peer.id);
  const meKeys = (payload.me.keys ?? []).map((key) => key.publicJwk);
  const safety = await safetyNumber([
    ...(meKeys.length > 0 ? meKeys : [identity.publicJwk]),
    ...peerKeys.map((key) => key.publicJwk),
  ]);
  const texts: Record<string, string> = {};
  await Promise.all(
    payload.messages.map(async (message) => {
      if (!message.encrypted) return;
      const text = await decryptForThread(
        identity.privateKey,
        identity.keyId,
        peerKeys,
        message,
        message.senderId,
        conversationId,
        (senderId, keyId) => directAad(conversationId, senderId, keyId),
      );
      if (text !== null) texts[message.id] = text;
    }),
  );

  // Mientras conviven los protocolos, un mensaje puede traer solo sobre v2.
  const v2Texts = await getV2()
    .then((bridge) =>
      bridge?.decryptV2({
        userId: payload.me.id,
        peerUserId: payload.peer.id,
        conversation: conversationId,
        messages: payload.messages.map((message) => ({
          id: message.id,
          senderDeviceId: message.senderDeviceId ?? "",
          envelopes: message.envelopes,
        })),
      }),
    )
    .catch(() => undefined);
  Object.assign(texts, v2Texts?.texts ?? {});
  const v2Safety = await getV2()
    .then((bridge) => bridge?.safetyWith(payload.me.id, payload.peer.id))
    .catch(() => null);
  const v2SafetyChanged = rememberV2Safety(payload.peer.id, v2Safety ?? null);

  return {
    payload,
    privateKey: identity.privateKey,
    myKeyId: identity.keyId,
    peerKeys,
    texts,
    keyChanged: false,
    safety,
    v2Safety: v2Safety ?? null,
    v2Failed: v2Texts?.failed ?? 0,
    v2Blocked:
      v2Texts?.blocked ??
      (v2SafetyChanged
        ? "La huella de los dispositivos de la otra persona ha cambiado. Compárala por otro canal antes de seguir."
        : null),
  };
}

function v2SafetyKey(userId: string): string {
  return `v2-safety:${userId}`;
}

function rememberV2Safety(userId: string, safety: string | null): boolean {
  if (!safety) return false;
  try {
    const previous = localStorage.getItem(v2SafetyKey(userId));
    if (previous && previous !== safety) return true;
    if (!previous) localStorage.setItem(v2SafetyKey(userId), safety);
  } catch {
    // Sin almacenamiento local no se puede recordar.
  }
  return false;
}

function trustV2Safety(userId: string): void {
  try {
    localStorage.removeItem(v2SafetyKey(userId));
  } catch {
    // Nada que borrar.
  }
}

export function DirectMessageDialog({
  open,
  onClose,
  peerId,
  peerName,
}: {
  open: boolean;
  onClose: () => void;
  peerId: string;
  peerName: string;
}) {
  const { t, locale } = useI18n();
  const [thread, setThread] = useState<DirectThreadView | null>(null);
  const [texts, setTexts] = useState<Record<string, string>>({});
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  /**
   * Mensajes que están saliendo. Se pintan en el acto con su texto en claro y
   * desaparecen cuando el hilo real vuelve del servidor: cifrar y esperar la
   * respuesta tarda lo bastante como para que el silencio se lea como «no se
   * ha enviado».
   */
  const [envios, agregarEnvio] = useOptimistic<
    { id: string; texto: string; hora: string }[],
    { id: string; texto: string; hora: string }
  >([], (previos, envio) => [...previos, envio]);
  const [sending, startTransition] = useTransition();
  const [hasKey, setHasKey] = useState(false);
  const [keyChanged, setKeyChanged] = useState(false);
  const [safety, setSafety] = useState<string | null>(null);
  const [v2Safety, setV2Safety] = useState<string | null>(null);
  const [v2Failed, setV2Failed] = useState(0);
  const [v2Blocked, setV2Blocked] = useState<string | null>(null);
  const privateKeyRef = useRef<CryptoKey | null>(null);
  const myKeyIdRef = useRef<string | null>(null);
  const peerKeysRef = useRef<RecipientKey[]>([]);
  const bottomRef = useRef<HTMLDivElement>(null);

  const load = useCallback(
    () =>
      fetchThread(peerId, true)
        .then(async (prepared) => {
          setThread(prepared.payload);
          privateKeyRef.current = prepared.privateKey;
          myKeyIdRef.current = prepared.myKeyId;
          peerKeysRef.current = prepared.peerKeys;
          setHasKey(Boolean(prepared.privateKey && prepared.peerKeys.length > 0));
          setKeyChanged(prepared.keyChanged);
          setSafety(prepared.safety);
          setV2Safety(prepared.v2Safety);
          setV2Failed(prepared.v2Failed);
          setV2Blocked(prepared.v2Blocked);
          setTexts(prepared.texts);
          if (prepared.payload.messages.length > 0) {
            await api(`/api/direct/${peerId}/read`, { method: "POST" }).catch(() => undefined);
          }
        })
        .catch((caught: unknown) =>
          setError(
            caught instanceof Error ? caught.message : t("No se pudo abrir la conversación."),
          ),
        ),
    [peerId, t],
  );

  /** Trae la página anterior del hilo y la descifra, sin recargar lo ya visto. */
  async function loadOlder() {
    const oldest = thread?.messages[0]?.id;
    if (!thread || !thread.hasMore || !oldest || loadingOlder) return;
    setLoadingOlder(true);
    setError("");
    try {
      const page = await api<DirectThreadView>(
        `/api/direct/${thread.peer.id}?before=${encodeURIComponent(oldest)}`,
      );
      const conversationId = directConversationId(thread.me.id, thread.peer.id);
      const peerKeys = peerKeysRef.current;
      const privateKey = privateKeyRef.current;
      const nextTexts: Record<string, string> = {};
      if (privateKey && peerKeys.length > 0) {
        await Promise.all(
          page.messages.map(async (message) => {
            if (!message.encrypted) return;
            const text = await decryptForThread(
              privateKey,
              myKeyIdRef.current ?? "",
              peerKeys,
              message,
              message.senderId,
              conversationId,
              (senderId, keyId) => directAad(conversationId, senderId, keyId),
            );
            if (text !== null) nextTexts[message.id] = text;
          }),
        );
      }
      const v2Texts = await getV2()
        .then((bridge) =>
          bridge?.decryptV2({
            userId: thread.me.id,
            peerUserId: thread.peer.id,
            conversation: conversationId,
            messages: page.messages.map((message) => ({
              id: message.id,
              senderDeviceId: message.senderDeviceId ?? "",
              envelopes: message.envelopes,
            })),
          }),
        )
        .catch(() => undefined);
      Object.assign(nextTexts, v2Texts?.texts ?? {});
      setTexts((previous) => ({ ...previous, ...nextTexts }));
      setThread((previous) =>
        previous
          ? {
              ...previous,
              messages: [...page.messages, ...previous.messages],
              hasMore: page.hasMore,
            }
          : previous,
      );
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t("No se pudieron cargar los mensajes anteriores."));
    } finally {
      setLoadingOlder(false);
    }
  }

  useEffect(() => {
    if (!open) return;
    void load();
  }, [open, load]);

  useEffect(() => {
    if (!open) return;
    bottomRef.current?.scrollIntoView({ block: "nearest" });
  }, [open, thread?.messages.length, texts, envios.length]);

  // El error de la visita anterior no debería recibir a quien vuelve al
  // diálogo; el borrador sí se conserva.
  useLayoutEffect(() => {
    return () => setError("");
  }, []);

  async function trustNewV2Fingerprint() {
    if (!thread) return;
    trustV2Safety(thread.peer.id);
    const bridge = await getV2().catch(() => null);
    await bridge?.forgetPeerV2(thread.me.id, thread.peer.id);
    await load();
  }

  function send(event: FormEvent) {
    event.preventDefault();
    const body = draft.trim();
    if (!body || !thread) return;
    const peerId = thread.peer.id;
    const meId = thread.me.id;
    const keyId = myKeyIdRef.current;
    const privateKey = privateKeyRef.current;
    setError("");
    // Dentro de una transición: así el mensaje optimista aparece ya y React lo
    // retira solo cuando llega el hilo de verdad (o al fallar).
    startTransition(async () => {
      agregarEnvio({ id: `envio-${Date.now()}`, texto: body, hora: new Date().toISOString() });
      try {
        const conversationId = directConversationId(meId, peerId);
        // Igual que en los intercambios: si la otra persona tiene dispositivo,
        // el mensaje va solo en v2 y no se manda la copia de v1, que usa una
        // clave estática y no tiene forward secrecy.
        const v2 = await getV2()
          .then((bridge) =>
            bridge?.encryptV2({
              userId: meId,
              peerUserId: peerId,
              conversation: conversationId,
              text: body,
            }),
          )
          .catch(() => null);

        const clientMessageId = crypto.randomUUID();
        let payload: Record<string, unknown> = { clientMessageId };
        if (v2?.status === "ok") {
          payload = { clientMessageId, v2: v2.payload };
        } else if (v2?.status === "error") {
          // No se cae a v1: el servidor lo rechazaría si la otra parte tiene
          // dispositivo, y el usuario merece saber por qué no sale el mensaje.
          setError(v2.message);
          return;
        } else {
          if (v2Safety) {
            setError(
              t("No se pudo cargar el cifrado v2. Recarga la página antes de enviar; el mensaje no se ha enviado."),
            );
            return;
          }
          if (!privateKey || !keyId) {
            throw new Error(
              t("Falta la clave de cifrado de la conversación. Vuelve a abrir el intercambio."),
            );
          }
          const envelopes = await encryptForRecipients(
            privateKey,
            peerKeysRef.current,
            conversationId,
            body,
            directAad(conversationId, meId, keyId),
          );
          payload = { clientMessageId, keyId, envelopes };
        }

        const created = await api<{ id: string }>(`/api/direct/${peerId}`, {
          method: "POST",
          body: payload,
        });
        // El sobre no va a este aparato: sin guardar el texto, dejaría de verse
        // al recargar.
        void getV2()
          .then((bridge) => bridge?.rememberSentV2(meId, conversationId, created.id, body))
          .catch(() => undefined);
        setDraft("");
        await load();
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : t("No se pudo enviar el mensaje."));
      }
    });
  }

  const loading = !thread && !error;
  const reason = thread && !thread.canMessage ? thread.reason : null;
  const ready = Boolean(thread?.canMessage && hasKey);

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={peerName}
      overline={t("Mensajes directos")}
      description={t("Solo vosotros dos podéis leer esta conversación.")}
      icon={<Lock size={18} />}
      wide
    >
      <div className="dm-dialog">
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}

        {v2Blocked && (
          <div className="form-error" role="alert">
            <p>
              {t(
                "No se ha podido comprobar la identidad del dispositivo de la otra persona: no se muestra el mensaje. No sigas por otro canal hasta aclararlo.",
              )}
            </p>
            <button
              type="button"
              className="secondary-button small"
              onClick={() => void trustNewV2Fingerprint()}
            >
              {t("He comparado la nueva huella y quiero continuar")}
            </button>
          </div>
        )}

        {v2Failed > 0 && (
          <p className="form-note" role="status">
            {t("Algunos mensajes no se han podido descifrar en este navegador.")}
          </p>
        )}

        {reason === "mutual" && (
          <p className="dm-reason">
            <TriangleAlert size={14} aria-hidden />{" "}
            {t("Solo puedes escribir a lectores que también te siguen. Sigue a {name} y espera a que te siga de vuelta.", {
              name: peerName,
            })}
          </p>
        )}
        {reason === "no-key" && (
          <p className="dm-reason">
            <TriangleAlert size={14} aria-hidden />{" "}
            {t("{name} todavía no ha activado el cifrado en su navegador, así que no se puede abrir una conversación privada.", {
              name: peerName,
            })}
          </p>
        )}
        {reason === "blocked" && (
          <p className="dm-reason">
            <TriangleAlert size={14} aria-hidden />{" "}
            {t("No es posible abrir esta conversación.")}
          </p>
        )}

        {loading && <p className="dm-empty">{t("Abriendo la conversación…")}</p>}

        {keyChanged && (
          <div className="key-warning" role="alert">
            <p>
              {t(
                "Este navegador no puede leer ni escribir esta conversación: su clave no está publicada en tu cuenta o hay otra en su lugar. Publícala desde «Mi cuenta», que pedirá tu contraseña, para seguir.",
              )}
            </p>
            <a className="secondary-button small" href={localePath(locale, "/cuenta#cifrado")}>
              {t("Ir a Mi cuenta")}
            </a>
          </div>
        )}

        {thread?.canMessage && (
          <>
            <ol className="dm-thread">
              {thread.hasMore && (
                <li className="dm-empty">
                  <button
                    type="button"
                    className="secondary-button small"
                    onClick={() => void loadOlder()}
                    disabled={loadingOlder}
                  >
                    {loadingOlder ? t("Cargando…") : t("Cargar mensajes anteriores")}
                  </button>
                </li>
              )}
              {thread.messages.length === 0 && envios.length === 0 && (
                <li className="dm-empty">
                  {t("Aún no hay mensajes. Escribe el primero: se cifra en tu navegador antes de salir.")}
                </li>
              )}
              {thread.messages.map((message) => {
                const text = texts[message.id];
                return (
                  <li key={message.id} className={message.isMine ? "dm-line mine" : "dm-line"}>
                    <div className="dm-bubble">
                      {text ? (
                        <p>{text}</p>
                      ) : (
                        <p className="dm-unreadable">
                          <Lock size={13} aria-hidden />{" "}
                          {t("Mensaje cifrado con otra clave (se leyó en otro navegador).")}
                        </p>
                      )}
                      <time dateTime={message.createdAt}>{formatWhen(message.createdAt, locale)}</time>
                    </div>
                  </li>
                );
              })}
              {envios.map((envio) => (
                <li key={envio.id} className="dm-line mine dm-pending">
                  <div className="dm-bubble">
                    <p>{envio.texto}</p>
                    <time dateTime={envio.hora}>{t("Enviando…")}</time>
                  </div>
                </li>
              ))}
            </ol>
            <div ref={bottomRef} />

            <form className="dm-composer" onSubmit={send}>
              <label className="sr-only" htmlFor="dm-draft">
                {t("Escribe un mensaje")}
              </label>
              <textarea
                id="dm-draft"
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                rows={2}
                maxLength={2000}
                placeholder={t("Escribe un mensaje…")}
              />
              <button
                type="submit"
                className="primary-button small"
                disabled={sending || !draft.trim() || !ready}
              >
                <Send size={14} /> {t("Enviar")}
              </button>
            </form>

            <p className="encryption-note">
              <Lock size={13} aria-hidden /> {t("Cifrado de extremo a extremo · Huella de")}{" "}
              {peerName}: <strong>{t(shortFingerprint(thread.peer.keyId))}</strong>
            </p>

            {safety && (
              <details className="safety-number">
                <summary>{t("Huella de seguridad")}</summary>
                <p>
                  {t(
                    "Compárala con {name} por otro canal. Si cambia, alguien puede haberse interpuesto.",
                    { name: peerName },
                  )}
                </p>
                <code>{safety}</code>
              </details>
            )}

            {v2Safety && (
              <details className="safety-number">
                <summary>{t("Huella de los dispositivos (v2)")}</summary>
                <p>
                  {t(
                    "Huella de los dispositivos (v2). Cambia cuando cualquiera de las dos personas añade un aparato: vuelve a compararla.",
                  )}
                </p>
                <code>{v2Safety}</code>
              </details>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}
