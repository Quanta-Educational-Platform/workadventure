// quanta: a link into the room with a hash (Quanta's "Open in WA Editor" adds #mapEditor=entity) loses it on the way
// through sign-in: the login screen returns to the room's key alone. The hash is kept for the round trip and put back
// when the room loads with the new token, so the editor still opens.
const KEY = "quanta:return-hash";
const KEEP_MS = 10 * 60 * 1000;

export function keepHashForLogin(): void {
    try {
        if (window.location.hash.length > 1) {
            sessionStorage.setItem(KEY, JSON.stringify({ hash: window.location.hash, at: Date.now() }));
        }
    } catch {
        // No storage: the room still opens, without its hash.
    }
}

export function restoreHashAfterLogin(): void {
    try {
        const raw = sessionStorage.getItem(KEY);
        sessionStorage.removeItem(KEY);
        if (!raw || window.location.hash.length > 1) return;
        const kept = JSON.parse(raw) as { hash?: unknown; at?: unknown };
        if (typeof kept.hash !== "string" || typeof kept.at !== "number" || Date.now() - kept.at > KEEP_MS) return;
        history.replaceState(history.state, "", window.location.pathname + window.location.search + kept.hash);
    } catch {
        // Nothing kept, or unreadable: the room opens as asked.
    }
}
