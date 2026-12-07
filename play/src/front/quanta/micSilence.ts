// quanta: a microphone that is on but gives the room pure digital silence (muted by a headset switch or a hardware key,
// the wrong input chosen) is logged once each time it is turned on, so "nobody hears me" can be looked up afterwards.
// Reads the browser's level meter only, and only until the first sound; nothing of the sound is kept or sent.
import { derived, type Unsubscriber } from "svelte/store";
import { analyticsClient } from "../Administration/AnalyticsClient";
import { effectiveMicrophoneStateStore, localVolumeStore, requestedMicrophoneState } from "../Stores/MediaStore";

/** A real microphone's noise floor is never exactly zero for this long; one opening is silent for a moment at most. */
export const NO_INPUT_MS = 60_000;

/** Whether a stretch of meter readings, all at zero since `since`, has lasted long enough to report. */
export function silentLongEnough(bands: number[] | undefined, since: number, now: number): "sound" | "silent" | "wait" {
    if (!bands || bands.length === 0) return "wait";
    if (bands.some((band) => band > 0)) return "sound";
    return now - since >= NO_INPUT_MS ? "silent" : "wait";
}

let started = false;

export function startMicSilenceWatch(): void {
    if (started) return;
    started = true;
    const micOn = derived(
        [requestedMicrophoneState, effectiveMicrophoneStateStore],
        ([$requested, $capturing]) => !!$requested && !!$capturing,
    );
    let stopMeter: Unsubscriber | undefined;
    const stop = () => {
        stopMeter?.();
        stopMeter = undefined;
    };
    // A singleton for the page's lifetime, like the stores it reads.
    // eslint-disable-next-line svelte/no-ignored-unsubscribe
    micOn.subscribe((on) => {
        stop();
        if (!on) return;
        const since = Date.now();
        let done = false;
        const unsubscribe: Unsubscriber = localVolumeStore.subscribe((bands) => {
            if (done) return;
            const verdict = silentLongEnough(bands, since, Date.now());
            if (verdict === "wait") return;
            done = true;
            if (verdict === "silent") {
                analyticsClient.trackAdminEvent("media.microphone.no_input", { durationMs: Date.now() - since });
            }
            // Not from inside its own callback, where the subscription may not be returned yet; and only this one,
            // not one a later switch-on started meanwhile.
            queueMicrotask(() => {
                unsubscribe();
                if (stopMeter === unsubscribe) stopMeter = undefined;
            });
        });
        stopMeter = unsubscribe;
    });
}
