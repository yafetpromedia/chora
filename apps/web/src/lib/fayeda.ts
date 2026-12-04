import { apiPost, getApiBaseUrl } from "@/lib/api";

export type FayedaSendCodeResult = {
  sessionId: string;
  maskedPhone: string;
  identifierType: "FAN" | "FCN";
};

export type FayedaVerifiedProfile = {
  verificationToken: string;
  fan: string;
  fcn: string | null;
  firstName: string;
  middleName: string | null;
  lastName: string;
  gender: "MALE" | "FEMALE" | "OTHER";
  dateOfBirth: string;
  nationality: string;
  phone: string | null;
  region: string | null;
  zone: string | null;
  woreda: string | null;
  photoUrl: string;
};

export async function sendFayedaCode(identifier: string) {
  return apiPost<FayedaSendCodeResult>("/schools/fayeda/send-code", { identifier });
}

export async function verifyFayedaCode(sessionId: string, code: string) {
  return apiPost<FayedaVerifiedProfile>("/schools/fayeda/verify", { sessionId, code });
}

async function publicFayedaPost<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(`${getApiBaseUrl()}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const data = (await response.json().catch(() => null)) as {
      message?: string | string[];
    } | null;
    const message = Array.isArray(data?.message) ? data.message[0] : data?.message;
    throw new Error(message || "Fayeda verification failed");
  }
  return response.json() as Promise<T>;
}

export function sendSignupFayedaCode(identifier: string) {
  return publicFayedaPost<FayedaSendCodeResult>("/auth/fayeda/send-code", { identifier });
}

export function verifySignupFayedaCode(sessionId: string, code: string) {
  return publicFayedaPost<FayedaVerifiedProfile>("/auth/fayeda/verify", { sessionId, code });
}
