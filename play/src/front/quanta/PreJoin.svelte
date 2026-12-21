<script lang="ts">
    // quanta: the way into a room, as a call app's waiting room: yourself on camera with the microphone and camera
    // buttons on the picture, the devices under it, and "Ready to join?" beside it. What the two buttons show is what
    // the room is entered with; both start off, so a class still starts quiet (joinMedia.ts).
    import DeviceSelect from "./DeviceSelect.svelte";
    import Icon from "./Icon.svelte";
    import { QL } from "./i18n";
    import type { MediaAccessIssue } from "../Stores/MediaStore";

    interface Props {
        roomName: string;
        userName: string;
        stream: MediaStream | undefined;
        cameraOn: boolean;
        microphoneOn: boolean;
        /** The microphone's level, 0..1, while it is on. */
        level: number;
        /** Why the camera or microphone could not be had: the browser refused it, or there is none. */
        cameraIssue: MediaAccessIssue | "failed" | null;
        microphoneIssue: MediaAccessIssue | "failed" | null;
        cameras: MediaDeviceInfo[];
        microphones: MediaDeviceInfo[];
        speakers: MediaDeviceInfo[];
        cameraId: string | undefined;
        microphoneId: string | undefined;
        speakerId: string | undefined;
        /** Where to answer the browser's permission prompt, while it is open. */
        permissionHint: string | null;
        ontogglecamera: () => void;
        ontogglemicrophone: () => void;
        onselectcamera: (deviceId: string) => void;
        onselectmicrophone: (deviceId: string) => void;
        onselectspeaker: (deviceId: string) => void;
        onjoin: () => void;
    }

    let {
        roomName,
        userName,
        stream,
        cameraOn,
        microphoneOn,
        level,
        cameraIssue,
        microphoneIssue,
        cameras,
        microphones,
        speakers,
        cameraId,
        microphoneId,
        speakerId,
        permissionHint,
        ontogglecamera,
        ontogglemicrophone,
        onselectcamera,
        onselectmicrophone,
        onselectspeaker,
        onjoin,
    }: Props = $props();

    function srcObject(node: HTMLVideoElement, value: MediaStream | undefined) {
        node.srcObject = value ?? null;
        return {
            update(next: MediaStream | undefined) {
                if (node.srcObject !== (next ?? null)) node.srcObject = next ?? null;
            },
        };
    }

    // Three bars that rise with the voice, in the picture's corner while the microphone hears something (silent, they
    // would read as "…").
    let bars = $derived([0.35, 0.6, 0.35].map((weight) => Math.max(0.25, Math.min(1, level * 3 * weight + 0.25))));
    let showVideo = $derived(cameraOn && !!stream && stream.getVideoTracks().length > 0);
    let blocked = $derived(cameraIssue === "permission_denied" || microphoneIssue === "permission_denied");
    let note = $derived(
        cameraIssue === "permission_denied"
            ? $QL.blockedCamera()
            : cameraIssue === "no_device"
              ? $QL.prejoinNoCamera()
              : cameraIssue === "failed"
                ? $QL.prejoinCameraFailed()
                : microphoneIssue === "permission_denied"
                  ? $QL.blockedMicrophone()
                  : microphoneIssue === "failed"
                    ? $QL.prejoinMicrophoneFailed()
                    : cameraOn
                      ? $QL.prejoinCameraStarting()
                      : $QL.prejoinCameraOff(),
    );
</script>

<div class="qpj" data-testid="quanta-prejoin">
    <div class="qpj-row">
        <div class="qpj-stage">
            <div class="qpj-video">
                {#if showVideo}
                    <video use:srcObject={stream} autoplay muted playsinline></video>
                {:else}
                    <div class="qpj-video-note" role="status">
                        <p>{note}</p>
                        {#if blocked}<p class="qpj-video-sub">{$QL.prejoinBlockedHint()}</p>{/if}
                    </div>
                {/if}
                <span class="qpj-shade top" aria-hidden="true"></span>
                <span class="qpj-shade bottom" aria-hidden="true"></span>
                {#if userName}<span class="qpj-name">{userName}</span>{/if}
                {#if microphoneOn && level > 0.04}
                    <span class="qpj-level" aria-hidden="true">
                        {#each bars as bar, i (i)}<span style="transform: scaleY({bar})"></span>{/each}
                    </span>
                {/if}
                <div class="qpj-toggles">
                    <button
                        type="button"
                        class="qpj-toggle"
                        class:off={!microphoneOn}
                        aria-pressed={microphoneOn}
                        aria-label={microphoneOn ? $QL.microphoneOff() : $QL.microphoneOn()}
                        title={microphoneOn ? $QL.microphoneOff() : $QL.microphoneOn()}
                        data-testid="quanta-prejoin-microphone"
                        onclick={ontogglemicrophone}
                    >
                        <Icon name={microphoneOn ? "mic" : "micOff"} size={24} />
                    </button>
                    <button
                        type="button"
                        class="qpj-toggle"
                        class:off={!cameraOn}
                        aria-pressed={cameraOn}
                        aria-label={cameraOn ? $QL.cameraOff() : $QL.cameraOn()}
                        title={cameraOn ? $QL.cameraOff() : $QL.cameraOn()}
                        data-testid="quanta-prejoin-camera"
                        onclick={ontogglecamera}
                    >
                        <Icon name={cameraOn ? "videocam" : "videocamOff"} size={24} />
                    </button>
                </div>
            </div>
            <div class="qpj-devices">
                <DeviceSelect
                    icon="mic"
                    label={$QL.prejoinMicrophone()}
                    devices={microphones}
                    selectedId={microphoneId}
                    fallbackLabel={() => $QL.prejoinMicrophone()}
                    onselect={onselectmicrophone}
                    onunnamed={microphoneOn ? undefined : ontogglemicrophone}
                />
                {#if speakers.length > 0}
                    <DeviceSelect
                        icon="speaker"
                        label={$QL.prejoinSpeaker()}
                        devices={speakers}
                        selectedId={speakerId}
                        fallbackLabel={() => $QL.prejoinSpeaker()}
                        onselect={onselectspeaker}
                    />
                {/if}
                <DeviceSelect
                    icon="videocam"
                    label={$QL.prejoinCamera()}
                    devices={cameras}
                    selectedId={cameraId}
                    fallbackLabel={() => $QL.prejoinCamera()}
                    onselect={onselectcamera}
                    onunnamed={cameraOn ? undefined : ontogglecamera}
                />
            </div>
        </div>
        <div class="qpj-join">
            <h1>{$QL.prejoinReady()}</h1>
            {#if roomName}<p class="qpj-room">{roomName}</p>{/if}
            <button type="button" class="qpj-go" data-testid="quanta-prejoin-join" onclick={onjoin}>
                {$QL.prejoinJoin()}
            </button>
            {#if permissionHint}
                <p class="qpj-hint" role="status">{permissionHint}</p>
            {/if}
        </div>
    </div>
</div>

<style>
    .qpj {
        position: fixed;
        inset: 0;
        z-index: 30;
        display: flex;
        align-items: center;
        justify-content: center;
        overflow-y: auto;
        padding: 32px 16px;
        /* The room bar's own dark (the website's frame over the room), so the bar and this page are one surface. */
        background: #101217;
        color: #e8eaed;
        pointer-events: auto;
    }
    .qpj-row {
        display: flex;
        width: 100%;
        max-width: 1120px;
        align-items: center;
        justify-content: center;
        gap: 56px;
    }
    .qpj-stage {
        flex: 1 1 auto;
        min-width: 0;
        max-width: 740px;
    }
    .qpj-video {
        position: relative;
        aspect-ratio: 16 / 9;
        overflow: hidden;
        border-radius: 8px;
        background: #23262c;
        display: flex;
        align-items: center;
        justify-content: center;
    }
    .qpj-video video {
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
        object-fit: cover;
        transform: scaleX(-1);
    }
    .qpj-video-note {
        max-width: 420px;
        padding: 0 24px;
        text-align: center;
    }
    .qpj-video-note p {
        margin: 0;
        font-size: 22px;
        line-height: 1.3;
        color: #e8eaed;
    }
    .qpj-video-note .qpj-video-sub {
        margin-top: 8px;
        font-size: 14px;
        line-height: 1.4;
        color: #bdc1c6;
    }
    .qpj-name {
        position: absolute;
        top: 14px;
        left: 16px;
        font-size: 15px;
        font-weight: 500;
        color: #fff;
        text-shadow: 0 1px 2px rgb(0 0 0 / 0.6);
    }
    .qpj-toggles {
        position: absolute;
        left: 0;
        right: 0;
        bottom: 16px;
        display: flex;
        justify-content: center;
        gap: 16px;
    }
    .qpj-toggle {
        width: 56px;
        height: 56px;
        border-radius: 9999px;
        border: 1px solid rgb(255 255 255 / 0.85);
        background: transparent;
        color: #fff;
        display: flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        transition: background-color 0.15s ease;
    }
    .qpj-toggle:hover {
        background: rgb(255 255 255 / 0.12);
    }
    .qpj-toggle.off {
        border-color: #ea4335;
        background: #ea4335;
    }
    .qpj-toggle.off:hover {
        background: #d93025;
    }
    .qpj-toggle:focus-visible,
    .qpj-go:focus-visible {
        outline: 2px solid #8ab4f8;
        outline-offset: 2px;
    }
    /* The microphone's level, in the picture's bottom-left corner, as a call app shows it. */
    .qpj-level {
        position: absolute;
        left: 16px;
        bottom: 26px;
        width: 36px;
        height: 36px;
        border-radius: 9999px;
        background: #1a73e8;
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 3px;
    }
    .qpj-level span {
        width: 4px;
        height: 16px;
        border-radius: 2px;
        background: #fff;
        transform-origin: center;
        transition: transform 0.08s linear;
    }
    .qpj-devices {
        margin-top: 16px;
        display: flex;
        flex-wrap: wrap;
        gap: 12px;
    }
    /* A dark fade under the name and the buttons, so they read on any picture. */
    .qpj-shade {
        position: absolute;
        left: 0;
        right: 0;
        height: 96px;
        pointer-events: none;
    }
    .qpj-shade.top {
        top: 0;
        background: linear-gradient(to bottom, rgb(0 0 0 / 0.45), transparent);
    }
    .qpj-shade.bottom {
        bottom: 0;
        background: linear-gradient(to top, rgb(0 0 0 / 0.55), transparent);
    }
    .qpj-devices :global(.qd-select) {
        position: relative;
        flex: 1 1 0;
        min-width: 0;
    }
    .qpj-devices :global(.qd-select-button) {
        width: 100%;
        height: 40px;
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 0 8px 0 12px;
        border: 1px solid rgb(255 255 255 / 0.28);
        border-radius: 9999px;
        background: transparent;
        color: #e8eaed;
        font-size: 14px;
        cursor: pointer;
    }
    .qpj-devices :global(.qd-select-button:hover),
    .qpj-devices :global(.qd-list button:hover),
    .qpj-devices :global(.qd-list button:focus-visible) {
        background: rgb(255 255 255 / 0.08);
    }
    .qpj-devices :global(.qd-select-button span) {
        flex: 1;
        min-width: 0;
        overflow: hidden;
        white-space: nowrap;
        text-overflow: ellipsis;
        text-align: start;
    }
    .qpj-devices :global(.qd-select-button svg) {
        flex: none;
    }
    .qpj-devices :global(.qd-list) {
        position: absolute;
        z-index: 2;
        left: 0;
        top: calc(100% + 8px);
        min-width: 100%;
        width: max-content;
        max-width: 360px;
        max-height: 280px;
        overflow-y: auto;
        margin: 0;
        padding: 8px 0;
        list-style: none;
        border-radius: 8px;
        background: #1c1f25;
        box-shadow: 0 4px 16px rgb(0 0 0 / 0.45);
    }
    .qpj-devices :global(.qd-list button) {
        width: 100%;
        white-space: nowrap;
        display: flex;
        align-items: center;
        gap: 12px;
        padding: 10px 16px 10px 12px;
        border: 0;
        background: transparent;
        color: inherit;
        font-size: 14px;
        text-align: start;
        cursor: pointer;
    }
    .qpj-devices :global(.qd-check) {
        width: 20px;
        flex: none;
        display: flex;
    }
    .qpj-join {
        flex: 0 0 300px;
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 16px;
        text-align: center;
    }
    .qpj-join h1 {
        margin: 0;
        font-size: 28px;
        font-weight: 400;
        line-height: 1.25;
        color: #e8eaed;
    }
    .qpj-room {
        margin: -8px 0 0;
        font-size: 14px;
        color: #9aa0a6;
    }
    .qpj-go {
        height: 48px;
        min-width: 160px;
        padding: 0 28px;
        border: 0;
        border-radius: 9999px;
        background: #a8c7fa;
        color: #062e6f;
        font-size: 15px;
        font-weight: 500;
        cursor: pointer;
    }
    .qpj-go:hover {
        background: #bcd3fb;
    }
    .qpj-hint {
        margin: 0;
        font-size: 13px;
        color: #9aa0a6;
    }
    @media (max-width: 600px) {
        .qpj-devices {
            flex-direction: column;
        }
        .qpj-devices :global(.qd-select) {
            flex: none;
        }
    }
    @media (max-width: 900px) {
        .qpj {
            align-items: flex-start;
        }
        .qpj-row {
            flex-direction: column;
            gap: 28px;
        }
        .qpj-stage {
            width: 100%;
        }
        .qpj-join {
            flex: none;
        }
    }
</style>
