export interface ResolveApiUrlOptions {
  envUrl?: string | null;
  platformOs?: string | null;
  hostUri?: string | null;
  defaultPort?: number;
}

function stripTrailingSlashes(url: string): string {
  return url.replace(/\/+$/, "");
}

function extractHost(hostUri: string): string | null {
  const trimmed = hostUri.trim();
  if (!trimmed) {
    return null;
  }
  // Handle both "192.168.1.10:8081" and "exp://192.168.1.10:8081"
  const withoutScheme = trimmed.replace(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//, "");
  const authority = withoutScheme.split("/")[0] ?? "";
  if (!authority) {
    return null;
  }
  // IPv6 bracket notation [::1]:8081
  if (authority.startsWith("[")) {
    const endIdx = authority.indexOf("]");
    return endIdx > 0 ? authority.slice(0, endIdx + 1) : null;
  }
  const host = authority.split(":")[0]?.trim();
  return host || null;
}

/**
 * Pure, testable API base URL resolver.
 * Priority:
 *  1. EXPO_PUBLIC_API_URL override
 *  2. Web -> http://localhost:<port>
 *  3. Expo Metro hostUri LAN IP (remapping localhost/127.0.0.1 to 10.0.2.2 on Android)
 *  4. Android emulator -> http://10.0.2.2:<port>
 *  5. Fallback -> http://localhost:<port>
 */
export function resolveApiUrl(options: ResolveApiUrlOptions = {}): string {
  const port = options.defaultPort ?? 3000;
  const envUrl = options.envUrl?.trim();
  if (envUrl) {
    return stripTrailingSlashes(envUrl);
  }

  const platform = options.platformOs ?? "unknown";
  if (platform === "web") {
    return `http://localhost:${port}`;
  }

  if (options.hostUri) {
    const host = extractHost(options.hostUri);
    if (host) {
      if (platform === "android" && (host === "localhost" || host === "127.0.0.1")) {
        return `http://10.0.2.2:${port}`;
      }
      return `http://${host}:${port}`;
    }
  }

  if (platform === "android") {
    return `http://10.0.2.2:${port}`;
  }

  return `http://localhost:${port}`;
}

function detectRuntimePlatform(): string {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const rn = require("react-native") as { Platform?: { OS?: string } };
    if (rn?.Platform?.OS) {
      return rn.Platform.OS;
    }
  } catch {
    // Node/tsx test environment
  }
  const g = globalThis as unknown as { window?: unknown; document?: unknown };
  if (typeof g.window !== "undefined" && typeof g.document !== "undefined") {
    return "web";
  }
  return "unknown";
}

function detectExpoHostUri(): string | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const Constants = require("expo-constants") as {
      default?: {
        expoConfig?: { hostUri?: string };
        manifest2?: { extra?: { expoClient?: { hostUri?: string } } };
      };
      expoConfig?: { hostUri?: string };
    };
    const mod = Constants.default ?? Constants;
    return (
      mod?.expoConfig?.hostUri ??
      Constants.default?.manifest2?.extra?.expoClient?.hostUri ??
      null
    );
  } catch {
    return null;
  }
}

/**
 * Zero-config runtime API base URL detector for Expo (LAN IP / Android 10.0.2.2 / Web / Env).
 */
export function getDetectedApiUrl(defaultPort = 3000): string {
  const envUrl =
    typeof process !== "undefined" ? process.env?.EXPO_PUBLIC_API_URL : undefined;
  return resolveApiUrl({
    envUrl,
    platformOs: detectRuntimePlatform(),
    hostUri: detectExpoHostUri(),
    defaultPort,
  });
}
