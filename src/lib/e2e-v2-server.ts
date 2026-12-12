/**
 * Cliente HTTP de dispositivos v2, extraído del puente para que la migración y
 * el runtime compartan el mismo contrato con el servidor.
 */
import { api } from "./client-api";
import type { DeviceApi } from "./e2e-v2-device";

export const deviceApi: DeviceApi = {
  async publish(input) {
    const response = await api<{ device: { oneTimeKeys: number } }>(
      `/api/account/devices/${encodeURIComponent(input.deviceId)}`,
      { method: "PUT", body: input },
    );
    return { oneTimeKeys: response.device.oneTimeKeys };
  },
  async listDevices(userId) {
    const response = await api<{
      devices: {
        deviceId: string;
        identityKey: string;
        signingKey: string;
        bundleSignature: string;
      }[];
    }>(`/api/users/${encodeURIComponent(userId)}/devices`);
    return response.devices;
  },
  async deviceProof(userId, deviceId) {
    return api<{
      proof: import("./e2e-v2-directory").DeviceProof;
      snapshot: import("./e2e-v2-directory").KeySnapshotHeader;
    }>(
      `/api/users/${encodeURIComponent(userId)}/devices/${encodeURIComponent(deviceId)}/proof`,
    );
  },
  async ownDevices(_userId, options) {
    const query = options?.usedKeyIds
      ? `?usedKeyIds=${encodeURIComponent(options.usedKeyIds.join(","))}`
      : "";
    const response = await api<{
      devices: {
        deviceId: string;
        identityKey: string;
        signingKey: string;
        bundleSignature: string;
        oneTimeKeys: number;
        stateGeneration?: number;
        oneTimeKeyIds?: string[];
        usedOneTimeKeyIds?: string[];
      }[];
    }>(`/api/account/devices${query}`);
    return response.devices.map((device) => ({
      deviceId: device.deviceId,
      identityKey: device.identityKey,
      signingKey: device.signingKey,
      bundleSignature: device.bundleSignature,
      oneTimeKeys: device.oneTimeKeys,
      stateGeneration: device.stateGeneration,
      oneTimeKeyIds: device.oneTimeKeyIds,
      usedOneTimeKeyIds: device.usedOneTimeKeyIds,
    }));
  },
  async consistencyProof(fromId, toId) {
    return api(
      `/api/transparency/keys/consistency?from=${encodeURIComponent(fromId)}&to=${encodeURIComponent(toId)}`,
    );
  },
  async claim(userId, deviceId) {
    const response = await api<{ bundle: Awaited<ReturnType<DeviceApi["claim"]>> }>(
      `/api/users/${encodeURIComponent(userId)}/devices/${encodeURIComponent(deviceId)}/claim`,
      { method: "POST" },
    );
    return response.bundle;
  },
};


/**
 * Retira un dispositivo de la cuenta. La ruta pide contraseña/2FA cuando quedan
 * más dispositivos; el llamador debe pasarlos.
 */
export async function revokeAccountDevice(
  deviceId: string,
  password?: string,
  code?: string,
): Promise<void> {
  await api(`/api/account/devices/${encodeURIComponent(deviceId)}`, {
    method: "DELETE",
    ...(password || code ? { body: { password, code } } : {}),
  });
}
