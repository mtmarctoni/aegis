export interface HttpOptions {
  headers?: Record<string, string>;
  method?: "GET" | "POST";
  body?: string;
}

export async function fetchJson<T>(
  url: string,
  options: HttpOptions = {},
): Promise<T> {
  const response = await fetch(url, {
    method: options.method ?? "GET",
    headers: {
      accept: "application/json",
      "user-agent": "aegis-cli/0.1.0",
      ...(options.body ? { "content-type": "application/json" } : {}),
      ...options.headers,
    },
    ...(options.body ? { body: options.body } : {}),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(
      `HTTP ${response.status} for ${url}: ${body.slice(0, 200)}`,
    );
  }

  return (await response.json()) as T;
}

export async function fetchText(
  url: string,
  options: HttpOptions = {},
): Promise<string> {
  const response = await fetch(url, {
    method: options.method ?? "GET",
    headers: {
      "user-agent": "aegis-cli/0.1.0",
      ...options.headers,
    },
    ...(options.body ? { body: options.body } : {}),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(
      `HTTP ${response.status} for ${url}: ${body.slice(0, 200)}`,
    );
  }

  return response.text();
}

export async function tryFetchJson<T>(
  url: string,
  options: HttpOptions = {},
): Promise<T | undefined> {
  try {
    return await fetchJson<T>(url, options);
  } catch (error) {
    if (error instanceof Error && error.message.includes("HTTP 404")) {
      return undefined;
    }
    throw error;
  }
}
