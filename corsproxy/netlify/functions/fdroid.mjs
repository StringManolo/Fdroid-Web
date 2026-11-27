const UPSTREAM = "https://f-droid.org";

const ALLOWED_PREFIXES = [
  "/repo/",
  "/api/v1/packages/"
];

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Max-Age": "86400"
};

export default async (request) => {
  const method = request.method;

  if (method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: CORS_HEADERS
    });
  }

  if (method !== "GET" && method !== "HEAD") {
    return new Response("Method not allowed", {
      status: 405,
      headers: CORS_HEADERS
    });
  }

  const url = new URL(request.url);
  const path = url.searchParams.get("path");

  if (
    !path ||
    !path.startsWith("/") ||
    path.includes("..") ||
    path.includes("\\") ||
    path.includes("://") ||
    !ALLOWED_PREFIXES.some(prefix => path.startsWith(prefix))
  ) {
    return new Response("Invalid path", {
      status: 400,
      headers: CORS_HEADERS
    });
  }

  try {
    const upstream = await fetch(UPSTREAM + path, {
      method,
      headers: {
        "User-Agent": "F-Droid-Web-Proxy/0.1"
      },
      signal: AbortSignal.timeout(25000)
    });

    const headers = new Headers(CORS_HEADERS);

    headers.set(
      "Content-Type",
      upstream.headers.get("Content-Type") || "application/octet-stream"
    );

    headers.set(
      "Cache-Control",
      "public, max-age=300"
    );

    headers.set(
      "X-Proxy-Upstream-Status",
      String(upstream.status)
    );

    return new Response(
      method === "HEAD" ? null : upstream.body,
      {
        status: upstream.status,
        headers
      }
    );

  } catch (error) {
    return new Response(JSON.stringify({
      error: "Upstream request failed",
      message: error.message
    }), {
      status: 502,
      headers: {
        ...CORS_HEADERS,
        "Content-Type": "application/json"
      }
    });
  }
};
