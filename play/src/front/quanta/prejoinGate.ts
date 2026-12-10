// quanta: the waiting room (PreJoin.svelte) stands before every entry into a room, but not again in the same tab: a
// reload mid-class (an update, a reconnect) goes straight back in.
const KEY = "quanta:prejoin-passed";

function here(): string {
    return location.pathname;
}

export function prejoinPassed(): boolean {
    try {
        return sessionStorage.getItem(KEY) === here();
    } catch {
        return false;
    }
}

export function markPrejoinPassed(): void {
    try {
        sessionStorage.setItem(KEY, here());
    } catch {
        // No storage: the waiting room shows again on the next entry.
    }
}
