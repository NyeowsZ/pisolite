import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resolveApiUrl } from "../api-url";

describe("api-url", () => {
  it("prioritizes EXPO_PUBLIC_API_URL and strips trailing slashes", () => {
    assert.equal(
      resolveApiUrl({
        envUrl: "  https://api.pisolite.app/// ",
        platformOs: "android",
        hostUri: "192.168.1.50:8081",
      }),
      "https://api.pisolite.app",
    );
  });

  it("uses localhost on web", () => {
    assert.equal(
      resolveApiUrl({ platformOs: "web", hostUri: "192.168.1.50:8081" }),
      "http://localhost:3000",
    );
  });

  it("extracts LAN IP from Expo Metro hostUri", () => {
    assert.equal(
      resolveApiUrl({ platformOs: "android", hostUri: "192.168.1.42:8081" }),
      "http://192.168.1.42:3000",
    );
    assert.equal(
      resolveApiUrl({ platformOs: "ios", hostUri: "exp://10.0.0.15:8081", defaultPort: 4000 }),
      "http://10.0.0.15:4000",
    );
  });

  it("remaps localhost/127.0.0.1 hostUri to 10.0.2.2 on Android", () => {
    assert.equal(
      resolveApiUrl({ platformOs: "android", hostUri: "localhost:8081" }),
      "http://10.0.2.2:3000",
    );
    assert.equal(
      resolveApiUrl({ platformOs: "android", hostUri: "127.0.0.1:8081" }),
      "http://10.0.2.2:3000",
    );
  });

  it("falls back to 10.0.2.2 on Android and localhost elsewhere", () => {
    assert.equal(resolveApiUrl({ platformOs: "android" }), "http://10.0.2.2:3000");
    assert.equal(resolveApiUrl({ platformOs: "ios" }), "http://localhost:3000");
    assert.equal(resolveApiUrl({}), "http://localhost:3000");
  });
});
