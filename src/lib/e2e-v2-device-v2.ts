/**
 * Camino de mensajes v2 sobre vodozemac.
 *
 * Trabaja con `DeviceStateV2`: envía sólo por `sessions` y, al recibir, prueba
 * primero la sesión activa y después `legacySessions` (libolm receive-only).
 * La verificación del directorio, pins y caché de plaintext son las mismas que
 * en el camino v1.
 */
import {
  assertInDirectory,
  cachedPlaintextFor,
  deviceStateKey,
  hasSeenPeer,
  NoDeviceError,
  rememberPlaintext,
  VerificationError,
  type DecryptFailure,
  type DecryptResult,
  type DeviceApi,
  type DeviceState,
  type OutgoingEnvelope,
  type ThreadMessage,
} from "./e2e-v2-device";
import type { DeviceStateV2 } from "./e2e-migration";
import type {
  DeviceBundle,
  Envelope,
  RatchetAccount,
  RatchetBackend,
  RatchetSession,
} from "./e2e-ratchet";
import type { SignatureVerifier } from "./e2e-v2";
import { libolmBackend } from "./e2e-libolm";
import { vodozemacBackend } from "./e2e-vodozemac";
import * as v2 from "./e2e-v2";

export type SessionV2 = {
  state: DeviceStateV2;
  account: RatchetAccount;
  backend: RatchetBackend;
};

function backendFor(lib: "libolm" | "vodozemac"): RatchetBackend {
  return lib === "vodozemac" ? vodozemacBackend : libolmBackend;
}

function verifierFor(session: SessionV2): SignatureVerifier {
  return async (signingKey, message, signature) => {
    try {
      return await session.backend.verify(message, signature, signingKey);
    } catch {
      return false;
    }
  };
}

function pruneV2(state: DeviceStateV2, key: string): void {
  delete state.pins[key];
  delete state.sessions[key];
  if (state.legacySessions) delete state.legacySessions[key];
  if (state.verified) delete state.verified[key];
}

function noActiveV2(): VerificationError {
  return new VerificationError(
    "La otra persona no tiene ningún dispositivo v2 activo, pero este navegador ya vio alguno. No se envía en v1: espera a que vuelva a publicar uno.",
  );
}

export async function encryptForDevicesV2(input: {
  session: SessionV2;
  api: DeviceApi;
  conversation: string;
  text: string;
  peerUserId: string;
}): Promise<{ senderDeviceId: string; envelopes: OutgoingEnvelope[] }> {
  const { session, api, conversation, text, peerUserId } = input;
  const state = session.state;
  const devices = await api.listDevices(peerUserId);
  const peerPrefix = `${peerUserId}:`;
  const pinnedEntries = Object.entries(state.pins).filter(([key]) => key.startsWith(peerPrefix));
  const seenPeer = hasSeenPeer(state as unknown as DeviceState, peerUserId);
  const verify = verifierFor(session);

  if (devices.length === 0) {
    let hiddenActive = false;
    for (const [key, known] of pinnedEntries) {
      const deviceId = key.slice(peerPrefix.length);
      const check = await assertInDirectory(
        { state },
        api,
        peerUserId,
        { deviceId, ...known },
        { force: true, verify },
      );
      if (check.revoked) pruneV2(state, key);
      else hiddenActive = true;
    }
    if (hiddenActive) {
      throw new VerificationError(
        "El servidor no publica un dispositivo activo de la otra persona, pero este navegador ya vio alguno. No se envía el mensaje.",
      );
    }
    if (pinnedEntries.length > 0 || seenPeer) throw noActiveV2();
    throw new NoDeviceError("La otra persona no tiene ningún dispositivo activo.");
  }

  if (!v2.fitsForDevices(conversation, text, devices.length)) {
    throw new Error(
      `El mensaje es demasiado largo para ${devices.length} dispositivo${devices.length === 1 ? "" : "s"}: acórtalo.`,
    );
  }

  const listed = new Set(devices.map((device) => device.deviceId));
  const envelopes: OutgoingEnvelope[] = [];
  for (const device of devices) {
    const key = deviceStateKey(peerUserId, device.deviceId);
    const existing = state.sessions[key];
    const known = state.pins[key];
    if (
      known &&
      (known.identityKey !== device.identityKey || known.signingKey !== device.signingKey)
    ) {
      delete state.sessions[key];
      throw new VerificationError(
        "El dispositivo de la otra persona ha cambiado de clave. Verifica la huella y acepta el cambio antes de volver a enviar.",
      );
    }
    const check = await assertInDirectory({ state }, api, peerUserId, device, { verify });
    if (check.revoked) {
      pruneV2(state, key);
      continue;
    }

    let sessionFor: RatchetSession;
    if (existing) {
      if (existing.lib !== "vodozemac") {
        throw new VerificationError("Una sesión legacy no se puede usar para enviar.");
      }
      sessionFor = await vodozemacBackend.unpickleSession(existing.pickle, state.pickleKey);
    } else {
      const bundle: DeviceBundle = await api.claim(peerUserId, device.deviceId);
      if (
        bundle.deviceId !== device.deviceId ||
        bundle.identityKey !== device.identityKey ||
        bundle.signingKey !== device.signingKey
      ) {
        throw new VerificationError("El paquete reclamado no coincide con el del registro.");
      }
      await v2.verifyBundle(bundle, known, verify);
      sessionFor = await vodozemacBackend.startOutbound(session.account, bundle);
    }

    try {
      const envelope = v2.encrypt(sessionFor as unknown as v2.OlmSession, {
        conversation,
        text,
      });
      envelopes.push({
        recipientDeviceId: device.deviceId,
        type: envelope.type,
        body: envelope.body,
      });
      state.sessions[key] = {
        lib: sessionFor.lib,
        protocol: 2,
        pickle: sessionFor.pickle(state.pickleKey),
      };
      state.pins[key] ??= {
        identityKey: device.identityKey,
        signingKey: device.signingKey,
      };
      (state.knownDevices ??= {})[key] = true;
    } finally {
      sessionFor.free();
    }
  }

  for (const [key, known] of pinnedEntries) {
    const deviceId = key.slice(peerPrefix.length);
    if (listed.has(deviceId)) continue;
    const check = await assertInDirectory(
      { state },
      api,
      peerUserId,
      { deviceId, ...known },
      { force: true, verify },
    );
    if (!check.revoked) {
      throw new VerificationError(
        "El servidor oculta un dispositivo activo de la otra persona. No se envía el mensaje.",
      );
    }
    pruneV2(state, key);
  }

  if (envelopes.length === 0) throw noActiveV2();
  return { senderDeviceId: state.deviceId, envelopes };
}

function shouldRecheck(state: DeviceStateV2, key: string, type: number): boolean {
  if (type === 0) return true;
  if (!state.sessions[key] && !state.legacySessions?.[key]) return true;
  const seen = state.verified?.[key];
  return !seen || Date.now() - Date.parse(seen.checkedAt) >= 6 * 60 * 60 * 1000;
}

async function decryptActive(
  session: SessionV2,
  envelope: Envelope,
  conversation: string,
  key: string,
): Promise<string> {
  const record = session.state.sessions[key];
  if (!record) throw new Error("sin sesión activa");
  const active = await backendFor(record.lib).unpickleSession(record.pickle, session.state.pickleKey);
  try {
    const text = v2.decrypt(active as unknown as v2.OlmSession, envelope, conversation);
    session.state.sessions[key] = {
      lib: active.lib,
      protocol: record.protocol,
      pickle: active.pickle(session.state.pickleKey),
    };
    // Una sesión importada que ya ha descifrado deja de ser sospechosa: si más
    // adelante gana la legacy será por un mensaje antiguo, no por una
    // importación rota.
    if (session.state.sessionStatus?.[key] === "imported-unverified") {
      delete session.state.sessionStatus[key];
    }
    return text;
  } finally {
    active.free();
  }
}

async function decryptLegacy(
  session: SessionV2,
  envelope: Envelope,
  conversation: string,
  key: string,
): Promise<string> {
  const pickle = session.state.legacySessions?.[key];
  if (!pickle) throw new Error("sin sesión legacy");
  const legacy = await libolmBackend.unpickleSession(pickle, session.state.pickleKey);
  try {
    const text = v2.decrypt(legacy as unknown as v2.OlmSession, envelope, conversation);
    (session.state.legacySessions ??= {})[key] = legacy.pickle(session.state.pickleKey);
    // Solo se descarta una sesión **importada y aún no probada**: si fuera una
    // sesión nueva, o una importada que ya descifró, el fallback puede ser un
    // mensaje antiguo del peer y borrarla haría ilegibles los mensajes de la
    // sesión activa.
    if (session.state.sessionStatus?.[key] === "imported-unverified") {
      delete session.state.sessions[key];
      delete session.state.sessionStatus[key];
    }
    return text;
  } finally {
    legacy.free();
  }
}

export async function decryptThreadV2(input: {
  session: SessionV2;
  api: DeviceApi;
  conversation: string;
  peerUserId: string;
  messages: ThreadMessage[];
}): Promise<DecryptResult> {
  const { session, api, conversation, peerUserId, messages } = input;
  const state = session.state;
  const verify = verifierFor(session);
  const mine = state.deviceId;
  const cache = state.decrypted ?? {};
  const envelopes = new Map<string, { type?: number; ciphertext: string }>();
  for (const message of messages) {
    const envelope = message.envelopes.find(
      (item) => item.protocol === 2 && item.keyId === mine,
    );
    if (envelope) envelopes.set(message.id, envelope);
  }
  const registryNeeded = messages.some((message) => {
    if (!envelopes.has(message.id)) return false;
    if (message.senderId === state.userId) return false;
    if (cache[`${conversation}:${message.id}`] !== undefined) return false;
    return shouldRecheck(
      state,
      deviceStateKey(peerUserId, message.senderDeviceId),
      envelopes.get(message.id)?.type ?? 0,
    );
  });
  const registry = registryNeeded
    ? new Map(
        (await api.listDevices(peerUserId)).map((device) => [device.deviceId, device] as const),
      )
    : new Map<
        string,
        Awaited<ReturnType<DeviceApi["listDevices"]>>[number]
      >();
  const texts: { messageId: string; text: string }[] = [];
  const failures: DecryptFailure[] = [];

  for (const message of messages) {
    if (message.senderId !== peerUserId && message.senderId !== state.userId) {
      throw new VerificationError("El remitente del mensaje no coincide con esta conversación.");
    }
    const known = cachedPlaintextFor(state, conversation, message, peerUserId);
    if (known !== undefined) {
      texts.push({ messageId: message.id, text: known });
      continue;
    }
    if (message.senderId === state.userId) {
      if (envelopes.has(message.id)) {
        throw new VerificationError("Un mensaje propio no debe traer sobre para este dispositivo.");
      }
      continue;
    }
    const envelope = envelopes.get(message.id);
    if (!envelope) continue;
    const device = registry.get(message.senderDeviceId) ?? null;
    const key = deviceStateKey(peerUserId, message.senderDeviceId);
    try {
      if (shouldRecheck(state, key, envelope.type ?? 0)) {
        if (!state.sessions[key] && !state.legacySessions?.[key] && !device) {
          throw new VerificationError(
            "Un mensaje viene de un dispositivo que ya no está en el registro. No se muestra.",
          );
        }
        if (device) {
          const check = await assertInDirectory(
            { state },
            api,
            peerUserId,
            device,
            { force: true, verify },
          );
          if (check.revoked && !state.sessions[key] && !state.legacySessions?.[key]) {
            throw new VerificationError("Ese dispositivo está retirado en el directorio.");
          }
          const pinned = state.pins[key];
          if (
            pinned &&
            (pinned.identityKey !== device.identityKey || pinned.signingKey !== device.signingKey)
          ) {
            throw new VerificationError(
              "El dispositivo de la otra persona ha cambiado de clave sin avisar.",
            );
          }
        }
      }

      let text: string | null = null;
      try {
        text = await decryptActive(
          session,
          { type: envelope.type ?? 0, body: envelope.ciphertext },
          conversation,
          key,
        );
      } catch (error) {
        if (error instanceof VerificationError) throw error;
        try {
          text = await decryptLegacy(
            session,
            { type: envelope.type ?? 0, body: envelope.ciphertext },
            conversation,
            key,
          );
        } catch (legacyError) {
          if (legacyError instanceof VerificationError) throw legacyError;
          if (envelope.type !== 0 || !device) throw error;
        }
      }

      if (text === null) {
        if (!device) throw new VerificationError("No hay dispositivo para abrir la sesión.");
        const check = await assertInDirectory(
          { state },
          api,
          peerUserId,
          device,
          { force: true, verify },
        );
        if (check.revoked) throw new VerificationError("Ese dispositivo está retirado.");
        const inbound = await vodozemacBackend.startInbound(
          session.account,
          device.identityKey,
          { type: envelope.type ?? 0, body: envelope.ciphertext },
        );
        try {
          // La OTK ya se consumió al abrir el prekey. La sesión se guarda
          // antes de validar el sobre de aplicación: si el contenido no
          // cuadra, el mensaje falla, pero los mensajes posteriores del mismo
          // peer siguen siendo descifrables.
          state.sessions[key] = {
            lib: "vodozemac",
            protocol: 2,
            pickle: inbound.session.pickle(state.pickleKey),
          };
          state.pins[key] = {
            identityKey: device.identityKey,
            signingKey: device.signingKey,
          };
          (state.knownDevices ??= {})[key] = true;
          if (state.sessionStatus?.[key]) delete state.sessionStatus[key];
          text = v2.openSealedRecord(inbound.plaintext, conversation);
        } finally {
          inbound.session.free();
        }
      }

      rememberPlaintext(state as unknown as DeviceState, conversation, message.id, text, {
        senderId: message.senderId,
        senderDeviceId: message.senderDeviceId,
      });
      texts.push({ messageId: message.id, text });
    } catch (error) {
      if (error instanceof VerificationError) throw error;
      failures.push({
        messageId: message.id,
        reason: error instanceof Error ? error.message : "No se pudo descifrar el mensaje.",
      });
    }
  }

  state.accounts.vodozemac = session.account.pickle(state.pickleKey);
  return { messages: texts, failures };
}
