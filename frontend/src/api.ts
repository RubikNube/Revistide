export interface Connection {
  origin: string;
  token: string;
}
const KEY = "revistide.connection";
export function loadConnection(): Connection {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || "{}");
    return {
      origin: typeof saved.origin === "string" ? saved.origin : "",
      token: typeof saved.token === "string" ? saved.token : "",
    };
  } catch {
    return { origin: "", token: "" };
  }
}
export function saveConnection(connection: Connection) {
  if (connection.origin) {
    const u = new URL(connection.origin);
    if (
      !["http:", "https:"].includes(u.protocol) ||
      u.username ||
      u.password ||
      u.search ||
      u.hash ||
      !["", "/"].includes(u.pathname)
    )
      throw new Error(
        "Bitte nur die Backend-Adresse eingeben, z. B. https://api.example.de (ohne /api).",
      );
    if (location.protocol === "https:" && u.protocol !== "https:")
      throw new Error("Diese Seite benötigt eine HTTPS-Backend-Adresse.");
  }
  localStorage.setItem(
    KEY,
    JSON.stringify({
      origin: connection.origin.replace(/\/$/, ""),
      token: connection.token.trim(),
    }),
  );
}
export async function api<T>(
  path: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  const connection = loadConnection();
  const headers: Record<string, string> = {};
  if (connection.token) headers.Authorization = `Bearer ${connection.token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  let response: Response;
  try {
    response = await fetch(`${connection.origin}/api/v1${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20000),
      cache: "no-store",
    });
  } catch {
    throw new Error(
      "Backend nicht erreichbar. Bitte Verbindung und Backend-Adresse in den Einstellungen prüfen.",
    );
  }
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    throw new Error(
      payload?.error ||
        `Anfrage fehlgeschlagen (${response.status}). Bitte erneut versuchen.`,
    );
  }
  if (response.status === 204) return undefined as T;
  try {
    return (await response.json()) as T;
  } catch {
    throw new Error(
      "Keine gültige API-Antwort. Bitte die Backend-Adresse in den Einstellungen prüfen.",
    );
  }
}
export function download(name: string, data: unknown) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
