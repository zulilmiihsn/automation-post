export async function requestJson(url, options = {}, fallbackError = "Request failed") {
  const { body, headers, parseError = true, ...rest } = options;
  const isFormData = typeof FormData !== "undefined" && body instanceof FormData;
  const init = {
    ...rest,
    headers: isFormData
      ? headers
      : body !== undefined
        ? { "Content-Type": "application/json", ...(headers || {}) }
        : headers,
    body:
      body !== undefined && !isFormData && typeof body !== "string" ? JSON.stringify(body) : body,
  };

  const res = await fetch(url, init);
  if (!res.ok) {
    if (!parseError) {
      throw new Error(fallbackError);
    }
    const err = await res.json().catch(() => ({}));
    const message =
      typeof fallbackError === "function" ? fallbackError(res, err) : err.error || fallbackError;
    const failure = new Error(message);
    if (err.code !== undefined) failure.code = err.code;
    throw failure;
  }
  return res.json();
}

export function toBase64Url(value) {
  return btoa(unescape(encodeURIComponent(value)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}
