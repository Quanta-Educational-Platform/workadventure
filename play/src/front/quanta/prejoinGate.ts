// quanta: the waiting room (PreJoin.svelte) stands before every entry into a room, but not again in the same tab: a
// reload mid-class (an update, a reconnect) goes straight back in.
import { localUserStore } from "../Connection/LocalUserStore";
import { requestedCameraState, requestedMicrophoneState } from "../Stores/MediaStore";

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

/**
 * Entered to edit the map (#mapEditor=… in the address): no waiting room, and nobody seen or heard by accident while
 * furnishing. The choice kept for the next class (the waiting room's starting state) stays as it was.
 */
export function enteringToEdit(): boolean {
    if (!/(^#|&)mapEditor=/.test(location.hash)) return false;
    const camera = localUserStore.getRequestedCameraState();
    const microphone = localUserStore.getRequestedMicrophoneState();
    requestedCameraState.disableWebcam();
    requestedMicrophoneState.disableMicrophone();
    localUserStore.setRequestedCameraState(camera);
    localUserStore.setRequestedMicrophoneState(microphone);
    return true;
}
