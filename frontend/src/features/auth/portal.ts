import type { User } from "@/types";

export type Portal = "consumer" | "merchant" | "rider";

const PORTAL_KEY = (userId: number) => `chilema.portal:${userId}`;
const SESSION_LANDED_KEY = (userId: number) =>
  `chilema.portal-landed:${userId}`;

export function availablePortals(user?: User): Portal[] {
  if (!user) return ["consumer"];
  const list: Portal[] = ["consumer"];
  if (user.role === "MERCHANT") list.push("merchant");
  if (user.canDeliver) list.push("rider");
  return list;
}

export function rememberPortal(userId: number, portal: Portal) {
  try {
    localStorage.setItem(PORTAL_KEY(userId), portal);
    sessionStorage.setItem(SESSION_LANDED_KEY(userId), portal);
  } catch {
    /* ignore storage quota errors */
  }
}

export function getRememberedPortal(userId: number): Portal | null {
  try {
    const raw = localStorage.getItem(PORTAL_KEY(userId));
    if (raw === "consumer" || raw === "merchant" || raw === "rider") return raw;
  } catch {
    /* ignore */
  }
  return null;
}

export function hasSessionLanded(userId: number): boolean {
  try {
    return sessionStorage.getItem(SESSION_LANDED_KEY(userId)) !== null;
  } catch {
    return false;
  }
}

export function markSessionLanded(userId: number, portal: Portal) {
  try {
    sessionStorage.setItem(SESSION_LANDED_KEY(userId), portal);
  } catch {
    /* ignore */
  }
}

export function portalHome(portal: Portal): string {
  if (portal === "merchant") return "/merchant/overview";
  if (portal === "rider") return "/rider";
  return "/";
}

export function portalLabel(portal: Portal): string {
  if (portal === "merchant") return "商家主页";
  if (portal === "rider") return "骑手主页";
  return "点餐商城";
}

export function resolveLandingPath(
  user: User,
  intent?: Portal | null,
): { path: string; portal: Portal } {
  const allowed = availablePortals(user);
  if (intent) {
    if (allowed.includes(intent)) {
      rememberPortal(user.id, intent);
      return { path: portalHome(intent), portal: intent };
    }
    if (intent === "rider") {
      return { path: "/rider", portal: "rider" };
    }
  }
  const saved = getRememberedPortal(user.id);
  if (saved && allowed.includes(saved)) {
    markSessionLanded(user.id, saved);
    return { path: portalHome(saved), portal: saved };
  }
  if (user.role === "MERCHANT") {
    markSessionLanded(user.id, "merchant");
    return { path: "/merchant/overview", portal: "merchant" };
  }
  if (user.canDeliver) {
    markSessionLanded(user.id, "rider");
    return { path: "/rider", portal: "rider" };
  }
  markSessionLanded(user.id, "consumer");
  return { path: "/", portal: "consumer" };
}
