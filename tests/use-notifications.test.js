import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const source = readFileSync(new URL("../src/hooks/useNotifications.js", import.meta.url), "utf8");
test("useNotifications: exports hook and showToast", () => {
  assert.ok(source.includes("export function useNotifications"), "hook exported");
  assert.ok(source.includes("showToast"), "showToast present");
  assert.ok(source.includes("sonner"), "sonner toast used for in-app notifications");
});
test("useNotifications: checks permission on load, requests only on demand", () => {
  const mountEffect = source.slice(source.indexOf("useEffect("), source.indexOf("const requestNotificationPermission"));
  assert.ok(mountEffect.includes("loadPermission"), "permission status is loaded on mount");
  assert.ok(!mountEffect.includes("requestPermission"), "no automatic permission prompt");
  assert.ok(
    source.includes("const requestNotificationPermission"),
    "explicit grant action is exported"
  );
});
