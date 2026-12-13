/** Appels à l'API du site. Toutes les réponses sont du JSON, toutes les erreurs ont un message lisible. */
import type { ApiErrorBody } from "../../shared/types";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      credentials: "same-origin",
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "reseau", "Connexion impossible. Vérifie ta connexion internet et réessaie.");
  }
  const text = await response.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    // Réponse illisible : traitée comme une erreur ci-dessous si le statut n'est pas bon.
  }
  if (!response.ok) {
    const error = (data as ApiErrorBody | null)?.error;
    throw new ApiError(
      response.status,
      error?.code ?? "erreur",
      error?.message ?? "Une erreur est survenue. Réessaie dans un instant.",
    );
  }
  return data as T;
}

export const api = {
  get: <T>(path: string) => request<T>("GET", path),
  post: <T>(path: string, body: unknown = {}) => request<T>("POST", path, body),
  put: <T>(path: string, body: unknown = {}) => request<T>("PUT", path, body),
  patch: <T>(path: string, body: unknown = {}) => request<T>("PATCH", path, body),
  delete: <T>(path: string) => request<T>("DELETE", path),
};

/** Message à afficher pour une erreur, quelle que soit sa provenance. */
export function errorMessage(error: unknown): string {
  return error instanceof ApiError ? error.message : "Une erreur est survenue. Réessaie dans un instant.";
}
