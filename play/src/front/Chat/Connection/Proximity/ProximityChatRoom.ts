import * as Sentry from "@sentry/svelte";
import Debug from "debug";
import { ForwardableStore, MapStore, SearchableArrayStore } from "@workadventure/store-utils";
import type { Readable, Writable, Unsubscriber } from "svelte/store";
import { derived, get, readable, writable } from "svelte/store";
import { v4 as uuidv4 } from "uuid";
import { Subscription } from "rxjs";
import type { CharacterTextureMessage } from "@workadventure/messages";
import { AvailabilityStatus, FilterType, type SpaceKind } from "@workadventure/messages";
import { asError } from "catch-unknown";
import { eventToAbortReason } from "@workadventure/shared-utils/src/Abort/raceAbort";
import { AbortError } from "@workadventure/shared-utils/src/Abort/AbortError";
import { Deferred } from "@workadventure/shared-utils";
import type { ProximityPoll, ProximityQuestion, SpaceState } from "@workadventure/shared-utils";
import { abortAny } from "@workadventure/shared-utils/src/Abort/AbortAny";
import { type WAMSettings, WAMSettingsUtils } from "@workadventure/map-editor";
import {
    applyRoomUpdate,
    roomChatStatus,
    roomSyncRetry,
    startModerationBridge,
    type RoomSnapshot,
} from "../../../quanta/moderationBridge";
import { receiveRoomActivity } from "../../../quanta/roomActivity";
import { RoomChatOutbox } from "../../../quanta/roomChatOutbox";
import { QL } from "../../../quanta/i18n";
import { moderationInView, studentViewStore } from "../../../quanta/studentView";
import { openModerationModal } from "../../../Components/Moderation/openModerationModal";
import type {
    AnyKindOfUser,
    ChatAttachmentRecipient,
    ChatAttachmentStatus,
    ChatConversation,
    ChatMessage,
    ChatMessageAttachment,
    ChatMessageContent,
    ChatMessageReaction,
    RoomChatReaction,
    ChatPollCreateOptions,
    ChatPollCreationCapability,
    ChatPollItem,
    ChatMessageType,
    ChatQuestionCreateOptions,
    ChatQuestionCreationCapability,
    ChatQuestionItem,
    ChatRoom,
} from "../ChatConnection";
import LL, { locale } from "../../../../i18n/i18n-svelte";
import { iframeListener } from "../../../Api/IframeListener";
import type { SpaceInterface, SpaceUserExtended } from "../../../Space/SpaceInterface";
import type { MeetingParticipant } from "../../../Stores/MeetingInvitationStore";
import type { SpaceRegistryInterface } from "../../../Space/SpaceRegistry/SpaceRegistryInterface";
import { chatVisibilityStore } from "../../../Stores/ChatStore";
import { isAChatRoomIsVisible, navChat, shouldRestoreChatStateStore } from "../../Stores/ChatStore";
import { roomSidePanelStore } from "../../Stores/RoomSidePanelStore";
import { selectedRoomStore } from "../../Stores/SelectRoomStore";
import { mapExtendedSpaceUserToChatUser } from "../../UserProvider/ChatUserMapper";
import { gameManager } from "../../../Phaser/Game/GameManager";
import { availabilityStatusStore, requestedCameraState, requestedMicrophoneState } from "../../../Stores/MediaStore";
import { localUserStore } from "../../../Connection/LocalUserStore";
import { chatNotificationStore } from "../../../Stores/ProximityNotificationStore";
import { MessageNotification } from "../../../Notification/MessageNotification";
import { notificationManager } from "../../../Notification/NotificationManager";
import { blackListManager } from "../../../WebRtc/BlackListManager";
import { isMediaBreakpointUp } from "../../../Utils/BreakpointsUtils";
import { ScriptingOutputAudioStreamManager } from "../../../WebRtc/AudioStream/ScriptingOutputAudioStreamManager";
import { ScriptingInputAudioStreamManager } from "../../../WebRtc/AudioStream/ScriptingInputAudioStreamManager";
import type { MessageUserJoined } from "../../../Connection/ConnexionModels";
import type { RemotePlayersRepository } from "../../../Phaser/Game/RemotePlayersRepository";
import { hideBubbleConfirmationModal } from "../../../Rules/StatusRules/statusChangerFunctions";
import { statusChanger } from "../../../Components/ActionBar/AvailabilityStatus/statusChanger";
import type { GameScene } from "../../../Phaser/Game/GameScene";
import { faviconManager } from "../../../WebRtc/FaviconManager";
import { screenWakeLock } from "../../../Utils/ScreenWakeLock";
import { PROXIMITY_FILE_TRANSFER_MAX_USERS, QUANTA_UI } from "../../../Enum/EnvironmentVariable";
import type { PictureStore } from "../../../Stores/PictureStore";
import { CharacterLayerManager } from "../../../Phaser/Entity/CharacterLayerManager";
import { BubbleNotification as BasicNotification } from "../../../Notification/BubbleNotification";
import { iceServersManager } from "../../../WebRtc/IceServersManager";
import { analyticsClient } from "../../../Administration/AnalyticsClient";
import { QUANTA_ROOM_CHAT_SPACE } from "../../../quanta/roomChatSpace";
import { chatBodyFromInput, isBlankChatBody } from "../../../../common/quanta/chatBody";
import { DEFAULT_PROXIMITY_SPACE_NAME, type ProximityChatRoomKind } from "./ProximityChatRoomManager";
import { ProximityChatQuestion } from "./ProximityChatQuestion";
import { canCreateProximityContent } from "./ProximityCreationPermissions";
import { ProximityChatPoll } from "./ProximityChatPoll";
import { muteProximityChatNotifications, unmuteProximityChatNotifications } from "./ProximityNotificationControl";
import { sortByCreatedAt } from "./ProximityPollState";
import { createProximityTimelineItemsStore } from "./ProximityTimelineItemsStore";
import {
    getMessageTypeFromMimeType,
    ProximityFileTransferService,
    shouldAutoAcceptProximityFile,
    type IncomingProximityFileTransferOffer,
    type OutgoingProximityFileTransferUpdate,
    type ProximityFileTransferUpdate,
} from "./ProximityFileTransferService";
import { isAxiosError } from "axios";
import { chatFileBody, chatFileFromBody, isServerChatFile, uploadChatFile } from "../../../quanta/chatFiles";
import { estimateProximityFileTransferRemainingSeconds } from "./ProximityFileTransferEta";
import { ProximityFileStorage } from "./ProximityFileStorage";
import { normalizeChatImage } from "./ProximityImageNormalizer";
import { directEntriesStore, type DirectEntry } from "../../../quanta/directEntries";
import { conversationOf, groupMembers, isGroupConversation } from "../../../quanta/conversationKey";
import { mentionIdsIn, type Mention } from "../../../quanta/mentions";
import { announceMention } from "../../../quanta/mentionAlert";
import { pinnedMessagesStore } from "../../../quanta/pinnedMessages";
import { receivePoke } from "../../../quanta/poke";

const debug = Debug("ProximityChatRoom");

export class ProximityChatMessage implements ChatMessage {
    isQuotedMessage = undefined;
    quotedMessage = undefined;
    isDeleted = writable(false);
    isModified = writable(false);
    canEdit = writable(false);
    canReact = writable(false);
    canDelete = writable(false);
    reactions: MapStore<string, ChatMessageReaction> = new MapStore();
    roomReactions: Writable<RoomChatReaction[]> = writable([]);
    /** quanta: who the message names with @ (quanta/mentions.ts). */
    mentions: Writable<Mention[]> = writable([]);
    /** quanta: staff pin a class message at the top of the chat (quanta/pinnedMessages.ts). */
    canPin = writable(false);
    isPinned = writable(false);
    onPin?: (on: boolean) => void;
    onReact?: (emoji: string) => void;
    constructor(
        public id: string,
        public sender: AnyKindOfUser,
        public content: Readable<ChatMessageContent>,
        public date: Date,
        public isMyMessage: boolean,
        public type: ChatMessageType,
        public attachment?: ChatMessageAttachment,
    ) {}

    onRemove?: () => void;
    remove(): void {
        this.onRemove?.();
    }
    onEdit?: (newContent: string) => Promise<void>;
    edit(newContent: string): Promise<void> {
        if (this.onEdit) return this.onEdit(newContent);
        console.info("Function not implemented.", newContent);
        return Promise.resolve();
    }
    addReaction(reaction: string): Promise<void> {
        if (this.onReact) this.onReact(reaction);
        else console.info("Function not implemented.", reaction);
        return Promise.resolve();
    }
}

type SoundManager = Pick<
    GameScene,
    "playBubbleInSound" | "playBubbleOutSound" | "playMeetingInSound" | "playMeetingOutSound"
>;

const MAX_PARTICIPANTS_FOR_SOUND_NOTIFICATIONS = 5;

// Deadlock backstop for getFirstUsers: if the peer's browser never registers in the space,
// observeUserJoined would never fire and joinSpace would hang forever. Set below the LockByKey
// backstop (ROOM_OPERATION_LOCK_TIMEOUT_MS = 10_000) so this fires first, letting joinSpace finish
// cleanly before the room operation lock queue is released. High enough to only fire on a genuine
// hang, never on ordinary slowness.
const GET_FIRST_USERS_TIMEOUT_MS = 9_000;

/**
 * What the space behind a room is, for the back: the proximity room is the bubble, a
 * meeting room is a meeting area, the speaker and listener rooms share the speaker
 * zone's space. A plain area chat room has no media and is nobody's session.
 */
const SPACE_KIND_OF_ROOM: Record<ProximityChatRoomKind, SpaceKind | undefined> = {
    default: "bubble",
    proximity: "bubble",
    meeting: "area",
    speaker: "speaker_zone",
    listener: "speaker_zone",
    area: undefined,
};

export class ProximityChatRoom implements ChatRoom {
    id: string;
    conversationKind = "room" as const;
    name: Writable<string>;
    kind: Writable<ProximityChatRoomKind>;
    type = readable<"direct" | "multiple">("multiple");
    hasUnreadMessages = writable(false);
    unreadMessagesCount = writable(0);
    unreadNotificationCount = writable(0);
    initializationState = readable<"ready">("ready");
    initializationError = readable<Error | undefined>(undefined);
    pictureStore = readable(undefined);
    avatarFallbackColor = readable(undefined);
    messages: SearchableArrayStore<string, ChatMessage> = new SearchableArrayStore((item) => item.id);
    /** Space users of the current space (forwarded from _space.usersStore on join, empty map on leave). */
    public readonly spaceUsersStore = new ForwardableStore<Map<string, SpaceUserExtended>>(new Map());
    // The polls and questions of the space state (owned by the back).
    // One store per slice, set only when the slice changed: a raised hand must not rebuild the polls.
    private readonly pollsStore = writable<SpaceState["polls"]>({});
    private readonly questionsStore = writable<SpaceState["questions"]>({});
    // Student view (studentViewStore) offers staff what a student is offered, so it is an input of each.
    readonly pollItems: Readable<readonly ChatPollItem[]> = derived(
        [this.pollsStore, this.spaceUsersStore, studentViewStore],
        ([$polls, $users]) => this.createPollItems($polls, $users),
    );
    readonly canModerateQuestions: Readable<boolean> = derived([this.spaceUsersStore, studentViewStore], ([users]) =>
        this.computeCanModerateQuestions(users),
    );
    readonly canDeleteQuestions: Readable<boolean> = derived([this.spaceUsersStore, studentViewStore], ([users]) =>
        this.computeCanDeleteAnyQuestion(users),
    );
    readonly qaItems: Readable<readonly ChatQuestionItem[]> = derived(
        [this.questionsStore, this.spaceUsersStore, this.canModerateQuestions, this.canDeleteQuestions],
        ([$questions, $users, $canModerateQuestions, $canDeleteQuestions]) =>
            this.createQuestionItems($questions, $users, $canModerateQuestions, $canDeleteQuestions),
    );
    private readonly unreadQuestionIdsStore = writable<ReadonlySet<string>>(new Set());
    readonly unreadQuestionCount: Readable<number> = derived(this.unreadQuestionIdsStore, (ids) => ids.size);
    timelineItems = createProximityTimelineItemsStore(this.messages, this.pollItems, this.qaItems);
    readonly pollCreation: ChatPollCreationCapability;
    readonly questionCreation: ChatQuestionCreationCapability;
    messageReactions: MapStore<string, MapStore<string, ChatMessageReaction>> = new MapStore();
    hasPreviousMessage = writable(false);
    isEncrypted = writable(false);
    typingMembers: Writable<Array<{ id: string; name: string | null; pictureStore: PictureStore }>>;
    private _space: SpaceInterface | undefined;
    private spaceMessageSubscription: Subscription | undefined;
    private spaceIsTypingSubscription: Subscription | undefined;
    private chatActionSubscription: Subscription | undefined;
    /** quanta: a nearby chat's messages by the id their sender gave them, for reactions and edits (QuantaChatAction). */
    private nearbyMessages = new Map<string, { message: ProximityChatMessage; senderId: string }>();
    /** quanta: each nearby message's reactions: emoji, then who (space user id) with their name. */
    private nearbyReactions = new Map<string, Map<string, Map<string, string>>>();
    private spaceStateUnsubscriber: Unsubscriber | undefined;
    private roomSidePanelUnsubscriber: Unsubscriber;
    private selectedRoomUnsubscriber: Unsubscriber;
    private readonly proximityPolls = new Map<string, ProximityChatPoll>();
    private readonly proximityQuestions = new Map<string, ProximityChatQuestion>();
    private fileTransferSubscriptions = new Subscription();
    private observeUserJoinedSubscription: Subscription | undefined;
    private observeUserLeftSubscription: Subscription | undefined;
    // Users by spaceUserId
    private users: Map<string, SpaceUserExtended> | undefined;
    private usersUnsubscriber: Unsubscriber | undefined;
    private spaceWatcherUserJoinedObserver: Subscription | undefined;
    private spaceWatcherUserLeftObserver: Subscription | undefined;
    private joinSpaceAbortController: AbortController | undefined;
    private moderationBridgeAbortController: AbortController | undefined;
    areNotificationsMuted = writable(false);
    isRoomFolder = false;
    lastMessageTimestamp = 0;
    hasUserInProximityChat = writable(false);
    isJoined = writable(false);
    isChatDisabled = writable(false);
    /** quanta: the teacher muted this person in the room's chat: the composer says so instead of taking messages. */
    private roomChatOutbox: RoomChatOutbox | undefined;
    /** quanta: the room's server sent its chat history at least once since this page opened. */
    private roomChatHistoryLoaded = false;
    /** quanta: this account as the room's server knows it, from its last snapshot: a group's own member. */
    private roomChatSelf: string | undefined;
    readonly chatMutedByTeacher = writable(false);
    // The class chat as last shown, shown again when staff switch student view on or off.
    private lastRoomSnapshot: RoomSnapshot | undefined;
    private readonly stopStudentViewWatch = studentViewStore.subscribe(() => {
        if (this.lastRoomSnapshot) this.renderRoomChat(this.lastRoomSnapshot);
    });
    /** quanta: the room server's word on what was just sent (too fast, refused), shown by the composer. */
    readonly chatNotice = writable<string | undefined>(undefined);
    readonly canSendMessages = derived(this.chatMutedByTeacher, (muted) => !muted);
    intentionallyClosed = writable(false);
    // quanta: the lecture's audio (a megaphone space) is joined and left without a chime. In a class it says nothing,
    // and a teacher crossing the room or a student arriving rang it for everyone.
    private lectureQuiet(): boolean {
        const kind = get(this.kind);
        return QUANTA_UI && (kind === "listener" || kind === "speaker");
    }

    /** quanta: the whole room's chat (quanta/roomChat.ts), not a conversation's. */
    private get roomWide(): boolean {
        return this.spaceName === QUANTA_ROOM_CHAT_SPACE;
    }
    hasUserMessages = writable(false);
    readonly joinedMemberCount = derived(this.spaceUsersStore, (users) => users.size);
    // Files travel peer to peer: the sender uploads a copy to every recipient, which does not scale to a crowd.
    readonly canSendFiles = derived(this.joinedMemberCount, (count) => count <= PROXIMITY_FILE_TRANSFER_MAX_USERS);
    /** Participants currently in the same meeting/space (reactive list from space users). */
    private _currentMeetingParticipantsStore = writable<MeetingParticipant[]>([]);
    public readonly currentMeetingParticipantsStore: Readable<MeetingParticipant[]> =
        this._currentMeetingParticipantsStore;

    ensureInitialized(): Promise<void> {
        return Promise.resolve();
    }
    ensureTimelineInitialized(): Promise<void> {
        return Promise.resolve();
    }
    ensureMembersInitialized(): Promise<void> {
        return Promise.resolve();
    }
    currentMatrixRoom: ChatConversation | undefined;
    currentChatVisibility = false;
    private chatOpenedByItself = false;

    private unknownUser = {
        chatId: "0",
        uuid: "0",
        availabilityStatus: writable(AvailabilityStatus.ONLINE),
        username: get(LL).chat.question.unknownAuthor(),
        pictureStore: readable(undefined),
        roomName: undefined,
        playUri: undefined,
        color: undefined,
        spaceUserId: undefined,
    } as AnyKindOfUser;

    private isDefaultProximityRoom(): boolean {
        return this.spaceName === DEFAULT_PROXIMITY_SPACE_NAME;
    }

    private get unknownUserName(): string {
        return this.unknownUser.username ?? get(LL).chat.question.unknownAuthor();
    }

    private scriptingOutputAudioStreamManager: ScriptingOutputAudioStreamManager | undefined;
    private scriptingInputAudioStreamManager: ScriptingInputAudioStreamManager | undefined;
    private fileTransferService: ProximityFileTransferService | undefined;
    private fileTransfers = new Map<
        string,
        {
            message: ProximityChatMessage;
            content: Writable<ChatMessageContent>;
            status: Writable<ChatAttachmentStatus>;
            decision: Writable<"pending" | "accepted" | "declined">;
            sizeBytes: number;
            downloadStartedAt?: number;
        }
    >();
    // For each file we sent, how each recipient's copy is doing.
    private outgoingFileTransfers = new Map<string, Writable<ChatAttachmentRecipient[]>>();
    private fileTransferObjectUrls = new Set<string>();
    // Lives as long as the room, so photos received in one bubble still show after leaving it.
    private fileStorage: ProximityFileStorage | undefined;
    private screenWakeRelease: undefined | (() => Promise<void>);

    constructor(
        public readonly spaceName: string,
        displayName: string,
        kind: ProximityChatRoomKind,
        private _spaceUserId: string,
        private spaceRegistry: SpaceRegistryInterface,
        _iframeListenerInstance: Pick<typeof iframeListener, "newChatMessageWritingStatusStream">,
        private remotePlayersRepository: RemotePlayersRepository,
        private soundManager: SoundManager,
        private wamSettings: WAMSettings | undefined,
        private tags: string[],
        private notifyNewMessage = (message: ProximityChatMessage) => {
            const canPlaySound = localUserStore.getChatSounds();
            const isRoomIsDisplayed = get(selectedRoomStore)?.id === this.id && get(chatVisibilityStore);
            const isNotificationIsMuted = get(this.areNotificationsMuted);

            if (canPlaySound && !isRoomIsDisplayed && !isNotificationIsMuted) {
                gameManager.getCurrentGameScene().playSound("new-message");
            }

            if (isNotificationIsMuted || isRoomIsDisplayed) {
                return;
            }

            notificationManager.createNotification(
                new MessageNotification(
                    message.sender.username ?? this.unknownUserName,
                    get(message.content).body,
                    this.id,
                    get(this.name),
                ),
            );
        },
    ) {
        this.id = `proximity:${spaceName}`;
        this.name = writable(displayName);
        this.kind = writable(kind);
        this.typingMembers = writable([]);
        this.pollCreation = {
            canCreate: derived(
                [this.isChatDisabled, this.chatMutedByTeacher],
                ([disabled, muted]) => canCreateProximityContent(disabled) && !muted,
            ),
            supportedKinds: ["open", "closed"],
            limits: {
                questionMaxLength: 340,
                answerMaxLength: 240,
                minAnswers: 2,
                maxAnswers: 20,
            },
            create: (options) => this.createPoll(options),
        };
        this.questionCreation = {
            canCreate: derived(
                [this.isChatDisabled, this.chatMutedByTeacher],
                ([disabled, muted]) => canCreateProximityContent(disabled) && !muted,
            ),
            maxLength: 500,
            create: (options) => this.createQuestion(options),
        };

        this.roomSidePanelUnsubscriber = roomSidePanelStore.subscribe(() =>
            this.markQuestionsAsReadIfQuestionsSectionOpen(),
        );
        this.selectedRoomUnsubscriber = selectedRoomStore.subscribe(() =>
            this.markQuestionsAsReadIfQuestionsSectionOpen(),
        );
    }

    /** quanta: a message or an edit, sent again after the wait when the room's server says it came too fast. */
    private sendRoomChatCommand(command: { op: string } & Record<string, unknown>): Promise<void> {
        if (this.roomChatOutbox) return this.roomChatOutbox.send(command);
        this.sendRoomCommand(command);
        return Promise.resolve();
    }

    /** quanta: tells staff what this student just did on the map (quanta/roomActivity.ts). */
    public reportActivity(kind: string, text: string): void {
        if (this.roomWide) this.sendRoomCommand({ op: "activity", kind, text });
    }

    private sendRoomCommand(command: object): void {
        this._space?.emitPublicMessage({
            $case: "spaceMessage",
            spaceMessage: {
                message: JSON.stringify(command),
                characterTextures: [],
                name: "",
            },
        });
    }

    /** quanta: a private message, through the class chat (quanta/directMessages.ts): to one person, or to a group's
     *  people when the conversation is a group's (quanta/conversationKey.ts). */
    public sendDirectMessage(peerId: string, body: string): Promise<void> {
        if (!this.roomWide) return Promise.reject(new Error("Not the room's chat."));
        if (isGroupConversation(peerId)) {
            const group = groupMembers(peerId).filter((id) => id !== this.roomChatSelf);
            return this.sendRoomChatCommand({ op: "send", body, group, mentions: mentionIdsIn(body, peerId) });
        }
        return this.sendRoomChatCommand({ op: "send", body, to: peerId, mentions: mentionIdsIn(body, peerId) });
    }

    /** quanta: the room chat as last heard, in place of whatever was shown; its direct messages go to theirs. */
    private renderRoomChat(snapshot: RoomSnapshot): void {
        this.lastRoomSnapshot = snapshot;
        const canModerate = moderationInView(snapshot.canModerate, get(studentViewStore));
        const { muted, notice } = roomChatStatus(snapshot);
        const attachments = [...this.messages].filter((message) => message.attachment);
        this.messages.clear();
        const direct: DirectEntry[] = [];
        let classCount = 0;
        let newestId = 0;
        const pinned = new Set((snapshot.pins ?? []).map((pin) => pin.id));
        for (const entry of snapshot.messages) {
            newestId = Math.max(newestId, Number(entry.id) || 0);
            // quanta: blank bodies a pusher accepted before it checked for them.
            if (isBlankChatBody(entry.body)) continue;
            const conversation = conversationOf(entry, snapshot.self);
            // A teacher's mute is the class chat's: a muted student still writes and reacts to a teacher directly.
            const silenced = muted && conversation === undefined;
            const message = new ProximityChatMessage(
                entry.id,
                {
                    ...this.unknownUser,
                    username: entry.name,
                    spaceUserId: entry.sender,
                    uuid: entry.sender,
                },
                writable(chatFileContent(entry.body).content),
                new Date(entry.at),
                entry.sender === snapshot.self,
                chatFileContent(entry.body).type ?? "proximity",
            );
            message.canDelete.set(canModerate || message.isMyMessage);
            message.onRemove = () => this.sendRoomCommand({ op: "delete", id: entry.id });
            message.isModified.set(entry.edited === true);
            message.canReact.set(!silenced);
            message.onReact = (emoji) => this.sendRoomCommand({ op: "react", id: entry.id, emoji });
            message.mentions.set(entry.mentions ?? []);
            if (conversation === undefined) {
                message.isPinned.set(pinned.has(entry.id));
                message.canPin.set(canModerate);
                message.onPin = (on) => this.pinRoomMessage(entry.id, on);
            }
            message.roomReactions.set(
                Object.entries(entry.reactions ?? {}).map(([emoji, people]) => ({
                    emoji,
                    people: people.map(({ id, name }) => ({ uuid: id, name })),
                    mine: people.some(({ id }) => id === snapshot.self),
                })),
            );
            if (message.isMyMessage && !silenced) {
                message.canEdit.set(true);
                message.onEdit = (input) => this.editRoomMessage(entry, input);
            }
            if (conversation !== undefined) {
                const mine = entry.sender === snapshot.self;
                // A group's name: its other people, as the server last named them.
                const peerName = entry.group
                    ? [{ id: entry.sender, name: entry.name }, ...entry.group]
                          .filter((member) => member.id !== snapshot.self)
                          .map((member) => member.name)
                          .join(", ")
                    : mine
                      ? (entry.toName ?? "")
                      : entry.name;
                direct.push({ id: entry.id, peerId: conversation, peerName, mine, message });
                continue;
            }
            classCount++;
            this.messages.push(message);
        }
        for (const message of attachments) this.messages.push(message);
        // A state-only update renders before the history arrives: its empty list is no baseline for what is news.
        this.roomChatSelf = snapshot.self;
        directEntriesStore.set({
            entries: direct,
            newestId: this.roomChatHistoryLoaded ? newestId : undefined,
            self: snapshot.self,
        });
        pinnedMessagesStore.set({
            pins: snapshot.pins ?? [],
            canPin: canModerate,
            unpin: (id) => this.pinRoomMessage(id, false),
        });
        this.chatMutedByTeacher.set(muted);
        this.chatNotice.set(notice);
        this.hasUserMessages.set(classCount > 0 || attachments.length > 0);
    }

    /**
     * quanta: a nearby chat's message (a table's, a bubble's) reacts, edits and deletes as the class chat's does. The id
     * is the sender's (SpaceMessage.id), so everyone names it alike; reactions are anyone's, an edit or deletion only
     * its sender's, here and on every other client (applyNearbyAction).
     */
    private makeNearbyMessage(message: ProximityChatMessage, senderId: string): void {
        if (this.roomWide) return;
        this.nearbyMessages.set(message.id, { message, senderId });
        message.canReact.set(true);
        message.onReact = (emoji) => {
            this.applyNearbyAction(this._spaceUserId, { messageId: message.id, op: "react", emoji, text: "" });
            this.emitNearbyAction({ messageId: message.id, op: "react", emoji, text: "" });
        };
        if (senderId !== this._spaceUserId) return;
        message.canEdit.set(true);
        message.canDelete.set(true);
        message.onEdit = (input) => {
            const text = input.trim().slice(0, 4000);
            if (!text) return Promise.reject(new Error("Blank message."));
            this.applyNearbyAction(this._spaceUserId, { messageId: message.id, op: "edit", emoji: "", text });
            this.emitNearbyAction({ messageId: message.id, op: "edit", emoji: "", text });
            return Promise.resolve();
        };
        message.onRemove = () => {
            this.applyNearbyAction(this._spaceUserId, { messageId: message.id, op: "delete", emoji: "", text: "" });
            this.emitNearbyAction({ messageId: message.id, op: "delete", emoji: "", text: "" });
        };
    }

    private emitNearbyAction(action: { messageId: string; op: string; emoji: string; text: string }): void {
        this._space?.emitPublicMessage({ $case: "quantaChatAction", quantaChatAction: action });
    }

    private applyNearbyAction(
        from: string,
        action: { messageId: string; op: string; emoji: string; text: string },
    ): void {
        const known = this.nearbyMessages.get(action.messageId);
        if (!known) return;
        const { message, senderId } = known;
        if (action.op === "react" && action.emoji) {
            const byEmoji = this.nearbyReactions.get(message.id) ?? new Map<string, Map<string, string>>();
            this.nearbyReactions.set(message.id, byEmoji);
            const people = byEmoji.get(action.emoji) ?? new Map<string, string>();
            if (people.has(from)) people.delete(from);
            else people.set(from, this.nearbyName(from));
            if (people.size) byEmoji.set(action.emoji, people);
            else byEmoji.delete(action.emoji);
            message.roomReactions.set(
                [...byEmoji].map(([emoji, who]) => ({
                    emoji,
                    people: [...who].map(([uuid, name]) => ({ uuid, name })),
                    mine: who.has(this._spaceUserId),
                })),
            );
            return;
        }
        // Only the sender edits or deletes their own message.
        if (from !== senderId) return;
        if (action.op === "edit" && action.text) {
            (message.content as Writable<ChatMessageContent>).set({ body: action.text, url: undefined });
            message.isModified.set(true);
        } else if (action.op === "delete") {
            message.isDeleted.set(true);
            message.canEdit.set(false);
            message.canReact.set(false);
            message.canDelete.set(false);
        }
    }

    private nearbyName(spaceUserId: string): string {
        return this.users?.get(spaceUserId)?.name ?? this.unknownUserName;
    }

    /** quanta: the room chat's own messages are edited on the room's server, which checks the author again. */
    private editRoomMessage(
        entry: { id: string; body: string; sender: string; to?: string; group?: { id: string }[] },
        input: string,
    ): Promise<void> {
        const body = chatBodyFromInput(input);
        if (isBlankChatBody(body) || body.length > 4000) return Promise.reject(new Error("Blank or too long."));
        // Our own message: in a direct one, the other person is its recipient.
        const mentions = mentionIdsIn(
            body,
            entry.group ? conversationOf(entry, this.roomChatSelf ?? entry.sender) : entry.to,
        );
        // Done once the room's server took it: a refused edit keeps the editor open with the failure.
        return body !== entry.body
            ? this.sendRoomChatCommand({ op: "edit", id: entry.id, body, mentions })
            : Promise.resolve();
    }

    /** quanta: staff pin a class message at the top of the chat; the room's server checks they are staff. */
    private pinRoomMessage(id: string, on: boolean): void {
        if (this.roomWide) this.sendRoomCommand({ op: "pin", id, on });
    }

    sendMessage(message: string, action: ChatMessageType = "proximity", broadcast = true): void {
        if (this.roomWide && action === "proximity") {
            if (broadcast)
                void this.sendRoomChatCommand({ op: "send", body: message, mentions: mentionIdsIn(message) });
            return;
        }
        const shown = chatFileContent(message);

        const spaceUser = this.users?.get(this._spaceUserId);
        let chatUser: AnyKindOfUser = this.unknownUser;
        if (spaceUser) {
            chatUser = mapExtendedSpaceUserToChatUser(spaceUser);
        }

        // Create message
        const newMessage = new ProximityChatMessage(
            uuidv4(),
            chatUser,
            writable(shown.content),
            new Date(),
            true,
            action === "proximity" ? (shown.type ?? action) : action,
        );
        if (action === "proximity") this.makeNearbyMessage(newMessage, this._spaceUserId);

        // Add message to the list
        this.messages.push(newMessage);
        if (action === "proximity") {
            this.hasUserMessages.set(true);
        }

        this.lastMessageTimestamp = newMessage.date.getTime();

        // Use the room connection to send the message to other users of the space
        if (broadcast) {
            this._space?.emitPublicMessage({
                $case: "spaceMessage",
                spaceMessage: {
                    message: message,
                    characterTextures: spaceUser?.characterTextures ?? [],
                    name: chatUser.username ?? this.unknownUserName,
                    id: newMessage.id,
                },
            });
        }

        if (action === "proximity") {
            // Send local message to WorkAdventure scripting API
            try {
                iframeListener.sendUserInputChat(message, undefined);
            } catch (e) {
                console.error("Error while sending message to WorkAdventure scripting API", e);
            }
        }
    }

    private addEnteringChatWithUsers(users: SpaceUserExtended[]) {
        // No peer to announce (e.g. getFirstUsers hit its backstop while alone). A late peer will
        // be announced by the observeUserJoined observers instead, so skip the empty message here.
        if (users.length === 0) {
            return;
        }
        let userNames: string;
        if (Intl.ListFormat) {
            const formatter = new Intl.ListFormat(get(locale), { style: "long", type: "conjunction" });
            userNames = formatter.format(users.map((user) => user.name));
        } else {
            // For old browsers
            userNames = users.map((user) => user.name).join(", ");
        }
        this.sendMessage(get(LL).chat.timeLine.newDiscussion({ userNames }), "incoming", false);
    }

    private addIncomingUser(spaceUser: SpaceUserExtended): void {
        this.sendMessage(get(LL).chat.timeLine.incoming({ userName: spaceUser.name }), "incoming", false);
    }

    private addOutcomingUser(spaceUser: SpaceUserExtended): void {
        this.sendMessage(get(LL).chat.timeLine.outcoming({ userName: spaceUser.name }), "outcoming", false);
        this.removeTypingUserbyID(spaceUser.spaceUserId.toString());
    }

    /**
     * Add a message from a remote user to the proximity chat.
     */
    private addNewMessage(
        message: string,
        senderUserId: string,
        characterTextures: CharacterTextureMessage[],
        name: string,
        id?: string,
    ): void {
        // Ignore messages from the current user
        if (senderUserId === this._spaceUserId) {
            return;
        }

        const shown = chatFileContent(message);

        const spaceUser = this.users?.get(senderUserId);
        let chatUser: AnyKindOfUser = { ...this.unknownUser, spaceUserId: senderUserId };
        if (spaceUser) {
            chatUser = mapExtendedSpaceUserToChatUser(spaceUser);
        }

        if (characterTextures.length > 0) {
            chatUser.pictureStore = readable<string | undefined>(undefined, (set) => {
                CharacterLayerManager.wokaBase64(characterTextures)
                    .then((wokaBase64) => {
                        set(wokaBase64);
                    })
                    .catch((e) => {
                        Sentry.captureException(e);
                        console.warn("Error while getting woka base64", e);
                    });
            });
        }

        if (name) {
            chatUser.username = name;
        }

        // Create message
        const newMessage = new ProximityChatMessage(
            id || uuidv4(),
            chatUser,
            writable(shown.content),
            new Date(),
            false,
            shown.type ?? "proximity",
        );
        this.makeNearbyMessage(newMessage, senderUserId);

        // Add message to the list
        this.messages.push(newMessage);
        this.hasUserMessages.set(true);

        this.lastMessageTimestamp = newMessage.date.getTime();

        this.notifyNewMessage(newMessage);

        if (get(selectedRoomStore) !== this) {
            this.hasUnreadMessages.set(true);
            this.unreadNotificationCount.set(get(this.unreadNotificationCount) + 1);
        }
        // Send bubble message to WorkAdventure scripting API
        try {
            iframeListener.sendUserInputChat(message, senderUserId);
        } catch (e) {
            console.error("Error while sending message to WorkAdventure scripting API", e);
        }
    }

    async sendFiles(files: FileList): Promise<void> {
        // quanta: pictures and PDFs go to Quanta and into the chat as a message; anything else still travels
        // browser to browser below.
        const prepared = await Promise.all(Array.from(files).map((file) => normalizeChatImage(file)));
        const kept = prepared.filter((file) => isServerChatFile(file));
        const direct = prepared.filter((file) => !isServerChatFile(file));
        let failed: unknown;
        for (const file of kept) {
            try {
                const ref = await uploadChatFile(file);
                this.sendMessage(chatFileBody(ref));
                analyticsClient.trackAdminEvent("chat.proximity_file.sent", { sizeBytes: file.size, recipientCount: 0 });
            } catch (error) {
                // A room server without the upload route (an older image) still gets the file across directly.
                if (isAxiosError(error) && error.response?.status === 404) direct.push(file);
                else failed = error;
            }
        }
        if (direct.length > 0) await this.sendFilesDirectly(direct);
        if (failed) throw failed instanceof Error ? failed : new Error("Could not send the file.");
    }

    private async sendFilesDirectly(files: File[]): Promise<void> {
        if (!this.fileTransferService) {
            return Promise.reject(new Error("Proximity file transfer service is not initialized"));
        }
        if (!get(this.canSendFiles)) {
            return Promise.reject(new Error("Too many users in the proximity chat to send files"));
        }

        const recipients = Array.from(this.users?.values() ?? [])
            .filter((user) => user.spaceUserId !== this._spaceUserId)
            .filter((user) => !blackListManager.isBlackListed(user.uuid));

        const spaceUser = this.users?.get(this._spaceUserId);
        const chatUser = spaceUser ? mapExtendedSpaceUserToChatUser(spaceUser) : this.unknownUser;
        const offers = this.fileTransferService.createOutgoingOffers(
            files,
            recipients.map((user) => user.spaceUserId),
        );
        for (const offer of offers) {
            analyticsClient.trackAdminEvent("chat.proximity_file.sent", {
                sizeBytes: offer.file.size,
                recipientCount: recipients.length,
            });
            const objectUrl = URL.createObjectURL(offer.file);
            this.fileTransferObjectUrls.add(objectUrl);
            const attachmentRecipients = writable<ChatAttachmentRecipient[]>(
                recipients.map((user) => ({
                    spaceUserId: user.spaceUserId,
                    uuid: user.uuid,
                    name: user.name,
                    pictureStore: user.pictureStore,
                    color: user.color,
                    state: "waiting",
                    progress: 0,
                })),
            );
            this.outgoingFileTransfers.set(offer.transferId, attachmentRecipients);
            const message = new ProximityChatMessage(
                offer.transferId,
                chatUser,
                writable<ChatMessageContent>({ body: offer.file.name, url: objectUrl }),
                new Date(),
                true,
                getMessageTypeFromMimeType(offer.file.type),
                {
                    status: readable<ChatAttachmentStatus>({ state: "ready" }),
                    size: offer.file.size,
                    delivery: attachmentRecipients,
                },
            );
            message.canDelete.set(true);
            message.onRemove = () => {
                if (!this.fileTransferService?.deleteOutgoing(offer.transferId)) {
                    this.markFileMessageDeleted(offer.transferId);
                }
            };
            this.messages.push(message);
            this.lastMessageTimestamp = message.date.getTime();
        }
    }

    private createPoll(options: ChatPollCreateOptions): Promise<void> {
        return this._space?.state.createPoll({ ...options, maxSelections: 1 }) ?? Promise.resolve();
    }

    private createQuestion(options: ChatQuestionCreateOptions): Promise<void> {
        const body = options.body.trim();
        if (body.length === 0) {
            return Promise.resolve();
        }

        return this._space?.state.askQuestion(body) ?? Promise.resolve();
    }

    private notifyNewPolls(previousPolls: SpaceState["polls"], nextPolls: SpaceState["polls"]): void {
        const currentVoterId = this.getCurrentVoterId(this.users ?? new Map());
        const newPolls = Object.values(nextPolls).filter(
            (poll) => !(poll.id in previousPolls) && poll.senderId !== currentVoterId,
        );
        if (newPolls.length === 0) {
            return;
        }

        if (get(selectedRoomStore) !== this) {
            this.hasUnreadMessages.set(true);
            this.unreadNotificationCount.set(get(this.unreadNotificationCount) + newPolls.length);
        }

        if (!get(this.intentionallyClosed)) {
            this.openChatByItself();
            chatNotificationStore.clearRoom(this.id);
            return;
        }

        this.unreadMessagesCount.set(get(this.unreadMessagesCount) + newPolls.length);
        for (const poll of newPolls) {
            chatNotificationStore.addNotification(
                poll.senderName ?? this.unknownUserName,
                `${get(LL).chat.poll.title()}: ${poll.question}`,
                this,
                poll.id,
            );
        }
    }

    private notifyNewQuestions(
        previousQuestions: SpaceState["questions"],
        nextQuestions: SpaceState["questions"],
    ): void {
        const currentVoterId = this.getCurrentVoterId(this.users ?? new Map());
        const newQuestions = Object.values(nextQuestions).filter(
            (question) => !(question.id in previousQuestions) && question.senderId !== currentVoterId,
        );
        const newQuestionIds = newQuestions.map((question) => question.id);
        if (newQuestions.length === 0) {
            return;
        }

        if (this.isQuestionsSectionOpen()) {
            this.markQuestionsAsRead();
        } else {
            this.addUnreadQuestionIds(newQuestionIds);
        }

        // Notify every participant of a new question (not only moderators), mirroring notifyNewPolls.
        if (get(selectedRoomStore) !== this) {
            this.hasUnreadMessages.set(true);
            this.unreadNotificationCount.set(get(this.unreadNotificationCount) + newQuestions.length);
        }

        if (!get(this.intentionallyClosed)) {
            this.openChatByItself();
            chatNotificationStore.clearRoom(this.id);
            return;
        }

        this.unreadMessagesCount.set(get(this.unreadMessagesCount) + newQuestions.length);
        for (const question of newQuestions) {
            // No sidePanelSection: clicking the toast scrolls to and highlights the question card in the timeline.
            chatNotificationStore.addNotification(
                question.senderName ?? this.unknownUserName,
                get(LL).chat.question.notification({ question: question.body }),
                this,
                question.id,
            );
        }
    }

    private createPollItems(
        polls: SpaceState["polls"],
        users: Map<string, SpaceUserExtended>,
    ): readonly ChatPollItem[] {
        const space = this._space;
        if (!space) {
            return [];
        }
        const activePollIds = new Set<string>();
        const currentVoterId = this.getCurrentVoterId(users);
        const canDeleteAny = this.isCurrentUserAdmin(this.getCurrentSpaceUser(users));

        const pollItems = sortByCreatedAt(polls).map((poll) => {
            activePollIds.add(poll.id);
            const sender = this.findPollSender(poll, users);
            const existingPoll = this.proximityPolls.get(poll.id);

            if (existingPoll) {
                existingPoll.update({ poll, currentVoterId, sender, canDeleteAny });
                return existingPoll;
            }

            const proximityPoll = new ProximityChatPoll({
                poll,
                currentVoterId,
                sender,
                canDeleteAny,
                spaceState: space.state,
            });
            this.proximityPolls.set(poll.id, proximityPoll);
            return proximityPoll;
        });
        this.deleteInactivePolls(activePollIds);
        return pollItems;
    }

    private createQuestionItems(
        questions: SpaceState["questions"],
        users: Map<string, SpaceUserExtended>,
        canMarkAnswered: boolean,
        canDeleteAny: boolean,
    ): readonly ChatQuestionItem[] {
        const space = this._space;
        if (!space) {
            return [];
        }
        const activeQuestionIds = new Set<string>();
        const currentVoterId = this.getCurrentVoterId(users);

        const questionItems = sortByCreatedAt(questions)
            .map((question) => {
                activeQuestionIds.add(question.id);
                const sender = this.findQuestionSender(question, users);
                const existingQuestion = this.proximityQuestions.get(question.id);

                if (existingQuestion) {
                    existingQuestion.update({ question, currentVoterId, sender, canMarkAnswered, canDeleteAny });
                    return existingQuestion;
                }

                const proximityQuestion = new ProximityChatQuestion({
                    question,
                    currentVoterId,
                    sender,
                    canMarkAnswered,
                    canDeleteAny,
                    spaceState: space.state,
                });

                this.proximityQuestions.set(question.id, proximityQuestion);
                return proximityQuestion;
            })
            .sort((left, right) => {
                const leftState = get(left.state);
                const rightState = get(right.state);
                return (
                    rightState.upvoteCount - leftState.upvoteCount ||
                    (left.date?.getTime() ?? 0) - (right.date?.getTime() ?? 0)
                );
            });

        this.deleteInactiveQuestions(activeQuestionIds);
        return questionItems;
    }

    private deleteInactivePolls(activePollIds: Set<string>): void {
        for (const pollId of this.proximityPolls.keys()) {
            if (!activePollIds.has(pollId)) {
                this.proximityPolls.delete(pollId);
            }
        }
    }

    private deleteInactiveQuestions(activeQuestionIds: Set<string>): void {
        for (const questionId of this.proximityQuestions.keys()) {
            if (!activeQuestionIds.has(questionId)) {
                this.proximityQuestions.delete(questionId);
            }
        }
    }

    private findPollSender(poll: ProximityPoll, users: Map<string, SpaceUserExtended>): AnyKindOfUser | undefined {
        for (const user of users.values()) {
            if (this.getUserVoterId(user) === poll.senderId) {
                return mapExtendedSpaceUserToChatUser(user);
            }
        }

        return {
            ...this.unknownUser,
            chatId: poll.senderId,
            uuid: poll.senderId,
            username: poll.senderName ?? this.unknownUserName,
            spaceUserId: poll.senderId,
        };
    }

    private findQuestionSender(
        question: ProximityQuestion,
        users: Map<string, SpaceUserExtended>,
    ): AnyKindOfUser | undefined {
        for (const user of users.values()) {
            if (this.isUserIdentity(user, question.senderId)) {
                return mapExtendedSpaceUserToChatUser(user);
            }
        }

        return {
            ...this.unknownUser,
            chatId: question.senderId,
            uuid: question.senderId,
            username: question.senderName ?? this.unknownUserName,
            spaceUserId: question.senderId,
        };
    }

    private getCurrentVoterId(users: Map<string, SpaceUserExtended>): string {
        const user = users.get(this._spaceUserId);

        if (!user) {
            return this._spaceUserId;
        }

        return this.getUserVoterId(user);
    }

    private getCurrentUserName(): string | undefined {
        return (
            this.users?.get(this._spaceUserId)?.name ??
            this._space?.getSpaceUserBySpaceUserId(this._spaceUserId)?.name ??
            localUserStore.getDisplayNameForMatrixProfile() ??
            localUserStore.getName() ??
            undefined
        );
    }

    private getUserVoterId(user: SpaceUserExtended): string {
        return user.uuid || user.spaceUserId;
    }

    private isUserIdentity(user: SpaceUserExtended, identity: string): boolean {
        return identity === user.spaceUserId || identity === user.uuid;
    }

    private computeCanModerateQuestions(users: Map<string, SpaceUserExtended>): boolean {
        const user = this.getCurrentSpaceUser(users);

        return this.isCurrentUserAdmin(user) || user?.megaphoneState === true;
    }

    private computeCanDeleteAnyQuestion(users: Map<string, SpaceUserExtended>): boolean {
        return this.isCurrentUserAdmin(this.getCurrentSpaceUser(users));
    }

    private getCurrentSpaceUser(users: Map<string, SpaceUserExtended>): SpaceUserExtended | undefined {
        return users.get(this._spaceUserId) ?? this._space?.getSpaceUserBySpaceUserId(this._spaceUserId);
    }

    private isCurrentUserAdmin(user: SpaceUserExtended | undefined): boolean {
        return moderationInView((user?.tags ?? this.tags).includes("admin"), get(studentViewStore));
    }

    private addUnreadQuestionIds(questionIds: string[]): void {
        this.unreadQuestionIdsStore.update((currentIds) => new Set([...currentIds, ...questionIds]));
    }

    private markQuestionsAsRead(): void {
        if (get(this.unreadQuestionIdsStore).size === 0) {
            return;
        }

        this.unreadQuestionIdsStore.set(new Set());
    }

    private markQuestionsAsReadIfQuestionsSectionOpen(): void {
        if (this.isQuestionsSectionOpen()) {
            this.markQuestionsAsRead();
        }
    }

    private isQuestionsSectionOpen(): boolean {
        const sidePanelState = get(roomSidePanelStore);
        return sidePanelState.isOpen && sidePanelState.activeSection === "questions" && get(selectedRoomStore) === this;
    }

    private setupFileTransferService(space: SpaceInterface): void {
        this.fileTransferService?.destroy();
        this.fileTransferSubscriptions.unsubscribe();
        this.fileTransferSubscriptions = new Subscription();
        this.fileStorage ??= new ProximityFileStorage();
        this.fileTransferService = new ProximityFileTransferService({
            localSpaceUserId: this._spaceUserId,
            space,
            getIceServers: () => iceServersManager.getIceServersConfig(),
            canExchangeWith: (spaceUserId) => !this.isBlackListedSpaceUser(spaceUserId),
            storage: this.fileStorage,
        });
        this.fileTransferSubscriptions.add(
            this.fileTransferService.deletions.subscribe((transferId) => this.markFileMessageDeleted(transferId)),
        );
        this.fileTransferSubscriptions.add(
            this.fileTransferService.incomingOffers.subscribe((offer) => {
                if (this.isBlackListedSpaceUser(offer.senderSpaceUserId)) {
                    return;
                }
                this.addIncomingFileOffer(offer);
            }),
        );
        this.fileTransferSubscriptions.add(
            this.fileTransferService.transferUpdates.subscribe((update) => this.applyFileTransferUpdate(update)),
        );
        this.fileTransferSubscriptions.add(
            this.fileTransferService.outgoingUpdates.subscribe((update) =>
                this.applyOutgoingFileTransferUpdate(update),
            ),
        );
    }

    private addIncomingFileOffer(offer: IncomingProximityFileTransferOffer): void {
        if (this.fileTransfers.has(offer.transferId)) {
            return;
        }

        const spaceUser = this.users?.get(offer.senderSpaceUserId);
        let chatUser: AnyKindOfUser = { ...this.unknownUser, spaceUserId: offer.senderSpaceUserId };
        if (spaceUser) {
            chatUser = mapExtendedSpaceUserToChatUser(spaceUser);
        }

        if (offer.characterTextures.length > 0) {
            chatUser.pictureStore = readable<string | undefined>(undefined, (set) => {
                CharacterLayerManager.wokaBase64(offer.characterTextures)
                    .then((wokaBase64) => set(wokaBase64))
                    .catch((e) => {
                        Sentry.captureException(e);
                        console.warn("Error while getting woka base64", e);
                    });
            });
        }

        if (offer.name) {
            chatUser.username = offer.name;
        }

        const content = writable<ChatMessageContent>({ body: offer.fileName, url: undefined });
        const status = writable<ChatAttachmentStatus>({ state: "loading", progress: 0 });
        const decision = writable<"pending" | "accepted" | "declined">("pending");
        const message = new ProximityChatMessage(
            offer.transferId,
            chatUser,
            content,
            new Date(),
            false,
            getMessageTypeFromMimeType(offer.mimeType),
            {
                status,
                size: offer.size,
                consent: {
                    decision,
                    accept: () => this.fileTransferService?.download(offer.transferId) ?? Promise.resolve(),
                    decline: () => this.refuseIncomingFileOffer(offer.transferId),
                },
            },
        );

        this.fileTransfers.set(offer.transferId, { message, content, status, decision, sizeBytes: offer.size });
        this.messages.push(message);
        this.lastMessageTimestamp = message.date.getTime();
        this.notifyNewMessage(message);

        // quanta: a class chat shows a small photo straight away instead of asking to accept it first.
        if (QUANTA_UI && shouldAutoAcceptProximityFile(offer)) {
            this.fileTransferService?.download(offer.transferId).catch((error) => {
                console.warn("Unable to fetch a proximity image", error);
            });
        }

        const isRoomDisplayed = get(selectedRoomStore)?.id === this.id && get(chatVisibilityStore);
        if (!isRoomDisplayed) {
            this.hasUnreadMessages.set(true);
            this.unreadNotificationCount.set(get(this.unreadNotificationCount) + 1);
            this.unreadMessagesCount.set(get(this.unreadMessagesCount) + 1);

            if (!get(this.areNotificationsMuted)) {
                chatNotificationStore.addNotification(
                    message.sender.username ?? "unknown",
                    get(LL).chat.notification.file({ fileName: offer.fileName }),
                    this,
                    message.id,
                );
            }
        }
    }

    private applyFileTransferUpdate(update: ProximityFileTransferUpdate): void {
        const transfer = this.fileTransfers.get(update.transferId);
        if (!transfer) {
            return;
        }
        const { content, status, decision } = transfer;

        if (update.state === "ready") {
            analyticsClient.trackAdminEvent("chat.proximity_file.received", {
                sizeBytes: transfer.sizeBytes,
                durationMs: update.durationMs,
                relay: update.route?.relay,
                relayProtocol: update.route?.relay ? update.route.protocol : undefined,
            });
            transfer.downloadStartedAt = undefined;
            this.fileTransferObjectUrls.add(update.url);
            content.update((currentContent) => ({ ...currentContent, url: update.url }));
            decision.set("accepted");
            status.set({ state: "ready" });
            return;
        }

        if (update.state === "error") {
            transfer.downloadStartedAt = undefined;
            // A file already received stays usable whatever happens to the connection afterwards.
            if (get(content).url === undefined) {
                status.set({ state: "error", error: attachmentErrorFor(update.error) });
            }
            return;
        }

        let remainingSeconds: number | undefined;
        if (update.state === "downloading") {
            transfer.downloadStartedAt ??= Date.now();
            remainingSeconds = estimateProximityFileTransferRemainingSeconds(
                update.progress,
                Date.now() - transfer.downloadStartedAt,
            );
        } else {
            transfer.downloadStartedAt = undefined;
        }
        decision.set(update.state === "pending" ? "pending" : "accepted");
        status.set({ state: "loading", progress: update.progress, remainingSeconds });
    }

    private refuseIncomingFileOffer(transferId: string): void {
        this.fileTransferService?.decline(transferId);
        const transfer = this.fileTransfers.get(transferId);
        if (transfer && get(transfer.content).url === undefined) {
            transfer.decision.set("declined");
        }
    }

    private applyOutgoingFileTransferUpdate(update: OutgoingProximityFileTransferUpdate): void {
        this.updateOutgoingRecipients(update.transferId, (recipient) =>
            recipient.spaceUserId === update.recipientSpaceUserId
                ? { ...recipient, state: update.state, progress: update.progress }
                : recipient,
        );
    }

    private updateOutgoingRecipients(
        transferId: string,
        change: (recipient: ChatAttachmentRecipient) => ChatAttachmentRecipient,
    ): void {
        // Received and declined are final: a later failure (the recipient leaving afterwards) must not undo them.
        this.outgoingFileTransfers
            .get(transferId)
            ?.update((recipients) =>
                recipients.map((recipient) =>
                    recipient.state === "received" || recipient.state === "declined" ? recipient : change(recipient),
                ),
            );
    }

    /** Recipients who will not get our files any more: the one who left, or all of them when we leave. */
    private failUnfinishedOutgoingRecipients(spaceUserId?: string): void {
        for (const transferId of this.outgoingFileTransfers.keys()) {
            this.updateOutgoingRecipients(transferId, (recipient) =>
                spaceUserId === undefined || recipient.spaceUserId === spaceUserId
                    ? { ...recipient, state: "failed" }
                    : recipient,
            );
        }
    }

    private isBlackListedSpaceUser(spaceUserId: string): boolean {
        const uuid = this.users?.get(spaceUserId)?.uuid;
        return uuid !== undefined && blackListManager.isBlackListed(uuid);
    }

    private markFileOffersFromSenderUnavailable(spaceUserId: string): void {
        for (const [transferId, { message }] of this.fileTransfers.entries()) {
            if (message.sender?.spaceUserId !== spaceUserId || get(message.content).url !== undefined) {
                continue;
            }
            this.applyFileTransferUpdate({ transferId, state: "error", progress: 0, error: "unavailable" });
        }
    }

    setTimelineAsRead(): void {
        console.info("setTimelineAsRead => Method not implemented yet!");
    }

    muteNotification(): Promise<void> {
        return muteProximityChatNotifications(this.areNotificationsMuted);
    }

    unmuteNotification(): Promise<void> {
        return unmuteProximityChatNotifications(this.areNotificationsMuted);
    }

    loadMorePreviousMessages(): Promise<void> {
        return Promise.resolve();
    }

    addExternalMessage(type: "local" | "bubble", message: string, authorName?: string): void {
        // Create content message
        const newChatMessageContent = {
            body: message,
            url: undefined,
        };

        // Create message
        const newMessage = new ProximityChatMessage(
            uuidv4(),
            {
                ...this.unknownUser,
                username: authorName ?? this.unknownUserName,
            },
            writable(newChatMessageContent),
            new Date(),
            false,
            "proximity",
        );

        // Add message to the list
        this.messages.push(newMessage);
        this.hasUserMessages.set(true);

        // If type is bubble, we need to forward the message to the other users
        if (type === "bubble") {
            this._space?.emitPublicMessage({
                $case: "spaceMessage",
                spaceMessage: {
                    message: message,
                    characterTextures: [],
                },
            });
        }
    }

    startTyping(): Promise<object> {
        this._space?.emitPublicMessage({
            $case: "spaceIsTyping",
            spaceIsTyping: {
                isTyping: true,
                characterTextures: [],
            },
        });
        return Promise.resolve({});
    }
    stopTyping(): Promise<object> {
        this._space?.emitPublicMessage({
            $case: "spaceIsTyping",
            spaceIsTyping: {
                isTyping: false,
                characterTextures: [],
            },
        });

        return Promise.resolve({});
    }

    private addTypingUser(
        senderUserId: string,
        characterTextures: CharacterTextureMessage[],
        name: string | undefined,
    ): void {
        this.typingMembers.update((typingMembers) => {
            if (typingMembers.find((user) => user.id === senderUserId) == undefined) {
                typingMembers.push({
                    id: senderUserId,
                    name: name ?? null,
                    pictureStore: readable<string | undefined>(undefined, (set) => {
                        CharacterLayerManager.wokaBase64(characterTextures)
                            .then((wokaBase64) => {
                                set(wokaBase64);
                            })
                            .catch((e) => {
                                Sentry.captureException(e);
                                console.warn("Error while getting woka base64", e);
                            });
                    }),
                });
            }
            return typingMembers;
        });
    }

    private removeTypingUser(senderUserId: string): void {
        const sender = this.users?.get(senderUserId);
        let userIdToRemove = senderUserId;
        if (sender !== undefined) {
            userIdToRemove = sender.spaceUserId.toString();
        }

        this.typingMembers.update((typingMembers) => {
            return typingMembers.filter((user) => user.id !== userIdToRemove);
        });
    }

    private removeTypingUserbyID(id: string) {
        this.typingMembers.update((typingMembers) => {
            return typingMembers.filter((user) => user.id !== id);
        });
    }

    addExternalTypingUser(id: string, name: string, avatarUrl: string | null): void {
        this.typingMembers.update((typingMembers) => {
            if (typingMembers.find((user) => user.id === id) == undefined) {
                typingMembers.push({ id, name, pictureStore: readable(avatarUrl ?? undefined) });
            }
            return typingMembers;
        });
    }

    removeExternalTypingUser(id: string) {
        this.typingMembers.update((typingMembers) => {
            return typingMembers.filter((user) => user.id !== id);
        });
    }

    public setDisplayName(displayName: string): void {
        this.name.set(displayName);
    }

    public async joinSpace(
        spaceName: string,
        propertiesToSync: string[],
        isMeetingRoomChat: boolean = false,
        filterType: FilterType = FilterType.ALL_USERS,
        disableChat: boolean = false,
        signal?: AbortSignal,
    ): Promise<SpaceInterface> {
        if (spaceName !== this.spaceName && !this.isDefaultProximityRoom()) {
            throw new Error(`Cannot join proximity room "${this.spaceName}" with different space "${spaceName}"`);
        }
        if (this._space && !this._space.destroyed) {
            if (this._space.getName() !== spaceName && this.isDefaultProximityRoom()) {
                await this.leaveSpace(this._space.getName(), isMeetingRoomChat);
            } else {
                return this._space;
            }
        }
        if (this.joinSpaceAbortController) {
            this.joinSpaceAbortController.abort(new AbortError("A space is already being joined"));
            this.joinSpaceAbortController = undefined;
            this.scriptingOutputAudioStreamManager?.close();
            this.scriptingInputAudioStreamManager?.close();
        }

        this.joinSpaceAbortController = new AbortController();
        const joinSignal =
            signal !== undefined
                ? abortAny([this.joinSpaceAbortController.signal, signal])
                : this.joinSpaceAbortController.signal;

        try {
            this._space = await this.spaceRegistry.joinSpace(spaceName, filterType, propertiesToSync, joinSignal, {
                canRecord: WAMSettingsUtils.canStartRecording(this.wamSettings, this.tags, localUserStore.isLogged()),
                spaceKind: SPACE_KIND_OF_ROOM[get(this.kind)],
            });
        } catch (e) {
            this.joinSpaceAbortController = undefined;
            throw e;
        }

        const spaceForThisJoin = this._space;
        await this.throwIfAborted(joinSignal, spaceForThisJoin);

        this.isChatDisabled.set(disableChat);
        this.intentionallyClosed.set(false);
        this.isJoined.set(true);
        this.setupFileTransferService(this._space);

        await this.throwIfAborted(joinSignal, spaceForThisJoin);

        let hasUserInProximityChat = false;

        this.spaceUsersStore.forward(this._space.usersStore);
        this.spaceStateUnsubscriber?.();
        const joinedSpace = this._space;
        // The polls and questions already there when we joined are not news. They are only known once the whole
        // state has arrived, which can be after we subscribe (the store is empty until then).
        let hasBaseline = false;
        this.spaceStateUnsubscriber = joinedSpace.state.store.subscribe((state) => {
            if (hasBaseline) {
                this.notifyNewPolls(get(this.pollsStore), state.polls);
                this.notifyNewQuestions(get(this.questionsStore), state.questions);
            }
            hasBaseline ||= joinedSpace.state.isInitialized();
            // writable.set() notifies for any object, even the same one: compare first.
            if (state.polls !== get(this.pollsStore)) {
                this.pollsStore.set(state.polls);
            }
            if (state.questions !== get(this.questionsStore)) {
                this.questionsStore.set(state.questions);
            }
        });

        this.usersUnsubscriber = this._space.usersStore.subscribe((users) => {
            this.users = users;
            this._currentMeetingParticipantsStore.set(this.mapSpaceUsersToMeetingParticipants(users));
            if (!hasUserInProximityChat && users.size > 1 && !this.roomWide) {
                let name = this.unknownUserName;
                // Let's find the first user that is not us
                for (const user of users.values()) {
                    if (user.spaceUserId !== this._spaceUserId) {
                        name = user.name;
                        break;
                    }
                }

                const notificationText = get(LL).notification.discussion({
                    name,
                });
                notificationManager.createNotification(new BasicNotification(notificationText));
            }
            hasUserInProximityChat = users.size > 1;
            this.hasUserInProximityChat.set(users.size > 1);
        });

        const isBlackListed = (sender: string) => {
            const uuid = this.users?.get(sender)?.uuid;
            return uuid && blackListManager.isBlackListed(uuid);
        };

        this.spaceMessageSubscription?.unsubscribe();
        this.moderationBridgeAbortController?.abort();
        this.moderationBridgeAbortController = new AbortController();
        const moderationSignal = abortAny([joinSignal, this.moderationBridgeAbortController.signal]);
        let lastRoomMessageId: string | undefined;
        let currentRoomSnapshot: ReturnType<typeof applyRoomUpdate>;
        const retrySync = roomSyncRetry(() => this.sendRoomCommand({ op: "sync" }), moderationSignal);
        this.roomChatOutbox?.dispose();
        const outbox = this.roomWide
            ? new RoomChatOutbox(
                  (command) => this.sendRoomCommand(command),
                  (seconds) => {
                      if (!currentRoomSnapshot) return;
                      currentRoomSnapshot = { ...currentRoomSnapshot, notice: get(QL).chatSlowDown({ seconds }) };
                      this.renderRoomChat(currentRoomSnapshot);
                  },
              )
            : undefined;
        this.roomChatOutbox = outbox;
        moderationSignal.addEventListener("abort", () => outbox?.dispose(), { once: true });
        const publishModeration = this.roomWide
            ? startModerationBridge((command) => this.sendRoomCommand(command), moderationSignal, openModerationModal)
            : undefined;
        this.spaceMessageSubscription = this._space.observePublicEvent("spaceMessage").subscribe((event) => {
            if (this.roomWide) {
                if (event.sender !== "quanta-server") return;
                try {
                    const update: unknown = JSON.parse(event.spaceMessage.message);
                    retrySync(update);
                    outbox?.answer(update);
                    if (receiveRoomActivity(update) || receivePoke(update)) return;
                    const before = currentRoomSnapshot;
                    const snapshot = applyRoomUpdate(before, update);
                    if (!snapshot) return;
                    currentRoomSnapshot = snapshot;
                    // A valid update carrying the messages is the room's history (a refused one leaves the snapshot as it was).
                    if (snapshot !== before && typeof update === "object" && update !== null && "messages" in update)
                        this.roomChatHistoryLoaded = true;
                    // Direct messages count in their own conversation (quanta/directMessages.ts), not the class's.
                    let newest: (typeof snapshot.messages)[number] | undefined;
                    for (let i = snapshot.messages.length - 1; i >= 0 && !newest; i--)
                        if (conversationOf(snapshot.messages[i], snapshot.self) === undefined) newest = snapshot.messages[i];
                    if (
                        lastRoomMessageId !== undefined &&
                        newest &&
                        Number(newest.id) > Number(lastRoomMessageId) &&
                        newest.sender !== snapshot.self &&
                        !(get(chatVisibilityStore) && get(selectedRoomStore) === this)
                    ) {
                        this.unreadMessagesCount.set(get(this.unreadMessagesCount) + 1);
                        chatNotificationStore.addNotification(newest.name, newest.body.slice(0, 60), this, newest.id);
                    }
                    if (
                        lastRoomMessageId !== undefined &&
                        typeof update === "object" &&
                        update !== null &&
                        "append" in update
                    ) {
                        const appended = snapshot.messages.find(
                            (entry) => entry.id === (update as { append?: { id?: unknown } }).append?.id,
                        );
                        if (
                            appended &&
                            appended.sender !== snapshot.self &&
                            appended.mentions?.some((mention) => mention.id === snapshot.self)
                        )
                            announceMention(appended, this, snapshot.self);
                    }
                    lastRoomMessageId = newest?.id ?? lastRoomMessageId ?? "0";
                    this.renderRoomChat(snapshot);
                    publishModeration?.(snapshot);
                } catch (error) {
                    console.warn("Invalid room chat snapshot", error);
                }
                return;
            }
            if (isBlackListed(event.sender)) {
                return;
            }

            this.addNewMessage(
                event.spaceMessage.message,
                event.sender,
                event.spaceMessage.characterTextures ?? [],
                event.spaceMessage.name ?? "",
                event.spaceMessage.id,
            );

            // Get the last message to use for notification
            const lastMessage = this.messages.length > 0 ? this.messages[this.messages.length - 1] : undefined;

            // if the proximity chat is not open, open it to see the message
            // quanta: the room's chat never opens on its own; read where it is open, unread elsewhere.
            const readingRoomChat = this.roomWide && get(chatVisibilityStore) && get(selectedRoomStore) === this;
            if (readingRoomChat || (!this.roomWide && !get(this.intentionallyClosed))) {
                if (!this.roomWide) {
                    this.openChatByItself();
                }
                chatNotificationStore.clearRoom(this.id);
            } else {
                const previousCount = get(this.unreadMessagesCount);
                this.unreadMessagesCount.set(previousCount + 1);

                // Show proximity notification when unread count increases
                if (lastMessage && lastMessage.sender) {
                    const userName = lastMessage.sender.username ?? this.unknownUserName;
                    const messageBody = get(lastMessage.content).body;
                    const numberOfChar = 60;
                    const messageToDisplay =
                        messageBody.length > numberOfChar ? messageBody.slice(0, numberOfChar) + "..." : messageBody;
                    chatNotificationStore.addNotification(userName, messageToDisplay, this, lastMessage.id);
                }
            }
            if (get(selectedRoomStore) == undefined) selectedRoomStore.set(this);
        });

        if (this.roomWide) this.sendRoomCommand({ op: "sync" });

        // quanta: a nearby chat's reactions, edits and deletions, as the class chat has them (its server does those).
        this.chatActionSubscription?.unsubscribe();
        if (!this.roomWide) {
            this.chatActionSubscription = this._space.observePublicEvent("quantaChatAction").subscribe((event) => {
                if (isBlackListed(event.sender)) return;
                this.applyNearbyAction(event.sender, event.quantaChatAction);
            });
        }

        this.spaceIsTypingSubscription?.unsubscribe();
        this.spaceIsTypingSubscription = this._space.observePublicEvent("spaceIsTyping").subscribe((event) => {
            if (isBlackListed(event.sender) || disableChat) {
                return;
            }
            if (event.spaceIsTyping.isTyping) {
                this.addTypingUser(event.sender, event.spaceIsTyping.characterTextures, event.spaceIsTyping.name);
            } else {
                this.removeTypingUser(event.sender);
            }
        });
        await this.throwIfAborted(joinSignal, spaceForThisJoin);

        this.saveChatState();

        const actualStatus = get(availabilityStatusStore);
        if (!isAChatRoomIsVisible() && !this.roomWide) {
            selectedRoomStore.set(this);
            navChat.switchToChat();
            if (
                !get(requestedMicrophoneState) &&
                !get(requestedCameraState) &&
                (actualStatus === AvailabilityStatus.ONLINE || actualStatus === AvailabilityStatus.AWAY)
            ) {
                // If the user is not on the mobile, open the chat
                // The user experience is disrupted by the chat on mobile
                // quanta: nor where its column would cover the whole map (a room under 320px of map beside it, as in
                // a guest call's room beside the board); the dock's Chat button keeps the unread count.
                const chatWouldCover = QUANTA_UI && window.innerWidth - 320 - 12 < 320;
                if (!isMediaBreakpointUp("md") && !chatWouldCover) {
                    this.openChatByItself();
                    chatNotificationStore.clearRoom(this.id);
                }
            }
        }
        await this.throwIfAborted(joinSignal, spaceForThisJoin);

        let users: SpaceUserExtended[] = [];
        if (!isMeetingRoomChat) {
            // Let's wait for the users to be loaded
            try {
                users = await this.getFirstUsers(this._space, {
                    signal: joinSignal,
                });
            } catch (e) {
                await this.cleanupJoinAttemptAndLeave(spaceForThisJoin);
                throw e;
            }
            await this.throwIfAborted(joinSignal, spaceForThisJoin);

            faviconManager.pushNotificationFavicon();

            // Note: by design, if someone comes talk to us, there should be only one new user in the space.
            // So we know for sure that there is only one new user.
            const peer = Array.from(users.values()).find((user) => user.spaceUserId !== this._spaceUserId);

            if (peer) {
                statusChanger.setUserNameInteraction(peer.name ?? this.unknownUserName);
                statusChanger.applyInteractionRules();
            }
        }
        await this.throwIfAborted(joinSignal, spaceForThisJoin);
        if (!isMeetingRoomChat) {
            this.addEnteringChatWithUsers(users);
            this.soundManager.playBubbleInSound();
        } else if (!this.roomWide) {
            this.sendMessage(get(LL).chat.timeLine.youJoinedMeetingRoom(), "incoming", false);
            if (!this.lectureQuiet()) this.soundManager.playMeetingInSound();
        }

        // Request a screen wake lock so the device does not go to sleep while chatting (proximity or meeting room).
        // quanta: not for the room's chat, which is joined for as long as the room is open.
        if (!this.roomWide) {
            screenWakeLock
                .requestWakeLock()
                .then((release) => {
                    if (joinSignal.aborted || this._space !== spaceForThisJoin) {
                        // The join attempt was aborted while we were acquiring the lock. Release it right away,
                        // the cleanup code already ran and will not do it for us.
                        release?.().catch((error) => console.error(error));
                        return;
                    }
                    this.screenWakeRelease = release;
                })
                .catch((error) => console.error(error));
        }

        await this.throwIfAborted(joinSignal, spaceForThisJoin);

        this.spaceWatcherUserJoinedObserver = this._space.observeUserJoined.subscribe((spaceUser) => {
            debug("User joined space: ", spaceUser);
            if (spaceUser.spaceUserId === this._spaceUserId || isMeetingRoomChat) {
                return;
            }
            this.addIncomingUser(spaceUser);
        });

        this.spaceWatcherUserLeftObserver = this._space.observeUserLeft.subscribe((spaceUser) => {
            if (isMeetingRoomChat) return;
            this.markFileOffersFromSenderUnavailable(spaceUser.spaceUserId);
            this.failUnfinishedOutgoingRecipients(spaceUser.spaceUserId);
            this.addOutcomingUser(spaceUser);
        });
        await this.throwIfAborted(joinSignal, spaceForThisJoin);

        // Now that we have the complete user list we can listen to incoming and outgoing users.
        // The initial join events (sent below) may still be waiting for the zone data of the users already in the
        // space, so late joiners are held back until those events are out: a user is announced exactly once, either
        // in the initial list or as a participant joining afterwards.
        const initialJoinEvents = new Deferred<void>();
        initialJoinEvents.promise.catch(() => {});
        const announcedUserIds = new Set<number>();
        let joinEventsSent = false;
        this.observeUserJoinedSubscription = this._space.observeUserJoined.subscribe((spaceUser) => {
            // quanta: arrivals in the room's chat are no meeting's, for scripts or sounds.
            if (this.roomWide) {
                return;
            }
            (async () => {
                const player = await this.waitForRemotePlayer(spaceUser.spaceUserId);
                await initialJoinEvents.promise;
                // The wait may outlive the meeting (we left, or joined another space) or the user (already gone).
                if (this._space !== spaceForThisJoin || !this.users?.has(spaceUser.spaceUserId)) {
                    return;
                }
                if (!player || announcedUserIds.has(player.userId)) {
                    return;
                }
                announcedUserIds.add(player.userId);
                if (!joinEventsSent) {
                    // Nobody was known when we joined (getFirstUsers backstop, or zone data that never came):
                    // this first peer IS the meeting we joined, not a participant joining an existing one.
                    joinEventsSent = true;
                    this.sendJoinEvents(spaceName, [player]);
                    return;
                }
                iframeListener.sendParticipantJoinMeetingEvent(spaceName, player);
                if (this.isDefaultProximityRoom()) {
                    iframeListener.sendParticipantJoinProximityMeetingEvent(player);
                }
                if (!isMeetingRoomChat) {
                    if (this.users && this.users.size <= MAX_PARTICIPANTS_FOR_SOUND_NOTIFICATIONS) {
                        this.soundManager.playBubbleInSound();
                    }
                    return;
                }

                if (this.users && this.users.size <= MAX_PARTICIPANTS_FOR_SOUND_NOTIFICATIONS) {
                    if (!this.lectureQuiet()) this.soundManager.playMeetingInSound();
                }
            })().catch((e) => {
                if (!(e instanceof AbortError)) {
                    console.error("Error while announcing a user joining the proximity space", e);
                }
            });
        });

        this.observeUserLeftSubscription = this._space.observeUserLeft.subscribe((spaceUser) => {
            this.markFileOffersFromSenderUnavailable(spaceUser.spaceUserId);
            this.failUnfinishedOutgoingRecipients(spaceUser.spaceUserId);
            const player = this.roomWide ? undefined : this.getRemotePlayerFromSpaceUserId(spaceUser.spaceUserId);
            // Only announce the departure of users we did announce (one still waiting for zone data is unknown to
            // scripts), and forget them so they are announced again if they come back.
            if (player && announcedUserIds.delete(player.userId)) {
                iframeListener.sendParticipantLeaveMeetingEvent(spaceName, player);
                if (this.isDefaultProximityRoom()) {
                    iframeListener.sendParticipantLeaveProximityMeetingEvent(player);
                }
                if (!isMeetingRoomChat) {
                    if (this.users && this.users.size <= MAX_PARTICIPANTS_FOR_SOUND_NOTIFICATIONS) {
                        this.soundManager.playBubbleOutSound();
                    }
                    return;
                }

                if (this.users && this.users.size <= MAX_PARTICIPANTS_FOR_SOUND_NOTIFICATIONS) {
                    if (!this.lectureQuiet()) this.soundManager.playMeetingOutSound();
                }
            }
            this.removeTypingUserbyID(spaceUser.spaceUserId);
        });
        try {
            await this.throwIfAborted(joinSignal, spaceForThisJoin);

            // quanta: nobody in the room's chat is a meeting's participant (sendJoinEvents skips it too).
            const playersInMeeting = this.roomWide
                ? []
                : await this.mapSpaceUsersToRemotePlayers(Array.from((this.users ?? new Map()).values()));
            await this.throwIfAborted(joinSignal, spaceForThisJoin);

            // A bubble with nobody known yet is not announced: the first peer to show up will trigger the join
            // events (see observeUserJoinedSubscription above). Being alone in a meeting room is legitimate though.
            if (isMeetingRoomChat || playersInMeeting.length > 0) {
                joinEventsSent = true;
                for (const player of playersInMeeting) {
                    announcedUserIds.add(player.userId);
                }
                this.sendJoinEvents(spaceName, playersInMeeting);
            }
            initialJoinEvents.resolve();
        } catch (e) {
            initialJoinEvents.reject(asError(e));
            throw e;
        }

        this.joinSpaceAbortController = undefined;
        return this._space;
    }

    private sendJoinEvents(spaceName: string, players: MessageUserJoined[]): void {
        // quanta: the room's chat is no meeting for the room's scripts.
        if (this.roomWide) {
            return;
        }
        if (this.isDefaultProximityRoom()) {
            iframeListener.sendJoinProximityMeetingEvent(players);
        }
        iframeListener.sendJoinMeetingEvent(spaceName, get(this.name), get(this.kind), players);
    }

    /**
     * Leaves the given space (so it is not leaked) and, only if that space is still the current one,
     * clears all state and subscriptions. If a newer join has already overwritten this._space,
     * we only leave the aborted join's space and do not touch the current instance state.
     */
    private async cleanupJoinAttemptAndLeave(space: SpaceInterface | undefined): Promise<void> {
        if (space) {
            try {
                await this.spaceRegistry.leaveSpace(space);
            } catch (error) {
                console.error("Error leaving space after abort: ", error);
                Sentry.captureException(error);
            }
        }
        if (this._space !== space) {
            return;
        }
        this.usersUnsubscriber?.();
        this.usersUnsubscriber = undefined;
        this.spaceMessageSubscription?.unsubscribe();
        this.moderationBridgeAbortController?.abort();
        this.spaceMessageSubscription = undefined;
        this.spaceIsTypingSubscription?.unsubscribe();
        this.chatActionSubscription?.unsubscribe();
        this.nearbyMessages.clear();
        this.nearbyReactions.clear();
        this.spaceIsTypingSubscription = undefined;
        this.spaceStateUnsubscriber?.();
        this.spaceStateUnsubscriber = undefined;
        this.cleanupFileTransferService();
        this.spaceWatcherUserJoinedObserver?.unsubscribe();
        this.spaceWatcherUserJoinedObserver = undefined;
        this.spaceWatcherUserLeftObserver?.unsubscribe();
        this.spaceWatcherUserLeftObserver = undefined;
        this.observeUserJoinedSubscription?.unsubscribe();
        this.observeUserJoinedSubscription = undefined;
        this.observeUserLeftSubscription?.unsubscribe();
        this.observeUserLeftSubscription = undefined;
        this.scriptingOutputAudioStreamManager?.close();
        this.scriptingOutputAudioStreamManager = undefined;
        this.scriptingInputAudioStreamManager?.close();
        this.scriptingInputAudioStreamManager = undefined;
        if (this.screenWakeRelease) {
            this.screenWakeRelease().catch((error) => console.error(error));
            this.screenWakeRelease = undefined;
        }
        this.spaceUsersStore.forward(readable(new Map()));
        this.pollsStore.set({});
        this.questionsStore.set({});
        this.unreadQuestionIdsStore.set(new Set());
        this._space = undefined;
        this.isJoined.set(false);
        this.isChatDisabled.set(false);
        this.joinSpaceAbortController = undefined;
        this._currentMeetingParticipantsStore.set([]);
    }

    /**
     * Maps the space users map to the public MeetingParticipant list (for current meeting participants).
     */
    private mapSpaceUsersToMeetingParticipants(users: Map<string, SpaceUserExtended>): MeetingParticipant[] {
        return Array.from(users.values()).map((user) => ({
            spaceUserId: user.spaceUserId,
            name: user.name,
            uuid: user.uuid,
            pictureStore: user.pictureStore,
            playUri: user.playUri,
            roomName: user.roomName,
            tags: user.tags ?? [],
            cameraState: user.cameraState ?? false,
            microphoneState: user.microphoneState ?? false,
            screenSharingState: user.screenSharingState ?? false,
        }));
    }

    /**
     * If joinSignal is aborted, cleans up join state (for the given space only), leaves that space, and throws AbortError.
     * spaceForThisJoin is the space this join attempt created; it is used so we never clear state that a newer join has set.
     */
    private async throwIfAborted(joinSignal: AbortSignal, spaceForThisJoin: SpaceInterface | undefined): Promise<void> {
        if (!joinSignal.aborted) {
            return;
        }
        await this.cleanupJoinAttemptAndLeave(spaceForThisJoin);
        throw new AbortError(
            typeof joinSignal.reason === "object" && joinSignal.reason instanceof Error
                ? joinSignal.reason.message
                : "Join space aborted",
        );
    }

    /**
     * Wait for some users (that are not us) to be in the space, and return them.
     */
    private async getFirstUsers(space: SpaceInterface, options: { signal: AbortSignal }): Promise<SpaceUserExtended[]> {
        const users = await space.getUsers({ signal: options.signal });

        const otherUsers = Array.from(users.values()).filter((user) => user.spaceUserId !== this._spaceUserId);
        if (otherUsers.length > 0) {
            return otherUsers;
        }

        return new Promise<SpaceUserExtended[]>((resolve, reject) => {
            const cleanup = () => {
                subscription.unsubscribe();
                clearTimeout(timeout);
                options.signal.removeEventListener("abort", onAbort);
            };
            const onAbort = (event: Event) => {
                cleanup();
                reject(asError(eventToAbortReason(event)));
            };
            const subscription = space.observeUserJoined.subscribe((user) => {
                if (user.spaceUserId !== this._spaceUserId) {
                    cleanup();
                    resolve([user]);
                }
            });
            // Deadlock backstop: if the peer's browser never registers in the space, observeUserJoined
            // never fires. Resolve with no peer rather than hanging joinSpace forever; a late peer is
            // still handled by the observeUserJoined observers wired later in joinSpace.
            const timeout = setTimeout(() => {
                Sentry.captureMessage(
                    `getFirstUsers backstop fired: no peer joined space "${space.getName()}" within ${GET_FIRST_USERS_TIMEOUT_MS}ms`,
                );
                cleanup();
                resolve([]);
            }, GET_FIRST_USERS_TIMEOUT_MS);
            options.signal.addEventListener("abort", onAbort, { once: true });
        });
    }

    private getRemotePlayerFromSpaceUserId(spaceUserId: string) {
        const { /*roomUrl,*/ userId } = this.extractUserIdAndRoomUrlFromSpaceId(spaceUserId);
        // Technically, we should check the roomUrl is the same as the current one.
        // In practice, all users in this space are in the same room.
        return this.remotePlayersRepository.getPlayers().get(userId);
    }

    /**
     * Resolves the remote player data of a space user. A user can be registered in the space before their
     * userJoinedMessage reaches us through the zone system (typically someone spawning right next to us), so we
     * wait for it rather than dropping the user. Resolves to undefined for ourselves and for users whose data
     * never arrives.
     */
    private async waitForRemotePlayer(spaceUserId: string): Promise<MessageUserJoined | undefined> {
        if (spaceUserId === this._spaceUserId) {
            return undefined;
        }
        const { userId } = this.extractUserIdAndRoomUrlFromSpaceId(spaceUserId);
        try {
            return await this.remotePlayersRepository.getPlayer(userId);
        } catch (e) {
            console.warn(`User ${spaceUserId} is in the proximity space but never showed up in the players list`, e);
            return undefined;
        }
    }

    private async mapSpaceUsersToRemotePlayers(spaceUsers: SpaceUserExtended[]): Promise<MessageUserJoined[]> {
        const players = await Promise.all(
            spaceUsers.map(async (spaceUser) => {
                const player = await this.waitForRemotePlayer(spaceUser.spaceUserId);
                // The user may have left the space while we were waiting for their zone data.
                return this.users?.has(spaceUser.spaceUserId) ? player : undefined;
            }),
        );
        return players.filter((player): player is MessageUserJoined => player !== undefined);
    }

    private extractUserIdAndRoomUrlFromSpaceId(spaceId: string): { roomUrl: string; userId: number } {
        const lastUnderscoreIndex = spaceId.lastIndexOf("_");
        if (lastUnderscoreIndex === -1) {
            throw new Error("Invalid spaceId format: no underscore found");
        }
        const userId = parseInt(spaceId.substring(lastUnderscoreIndex + 1));
        if (isNaN(userId)) {
            throw new Error("Invalid userId format: not a number");
        }
        const roomUrl = spaceId.substring(0, lastUnderscoreIndex);
        return { roomUrl, userId };
    }

    public async leaveSpace(spaceName: string, isMeetingRoomChat: boolean = false): Promise<boolean> {
        // Capture space before aborting so we still run full leave (UI + leaveSpace) even if
        // joinSpace's cleanup runs first and clears this._space.
        const space = this._space;
        if (this.joinSpaceAbortController) {
            this.joinSpaceAbortController.abort(new AbortError("Leave space called while joining a space"));
            this.joinSpaceAbortController = undefined;

            if (!space) {
                // We aborted the join before it completed (no space yet), so we are done.
                return false;
            }
        }
        if (!space) {
            console.error("Trying to leave a space that is not joined");
            return false;
        }
        if (space.getName() !== spaceName) {
            console.error(
                "Trying to leave a space different from the one joined : " + space.getName() + " !== " + spaceName,
            );
            return false;
        }

        this.isChatDisabled.set(false);
        this.intentionallyClosed.set(false);
        this.unreadMessagesCount.set(0);
        chatNotificationStore.clearRoom(this.id);

        this.spaceUsersStore.forward(readable(new Map()));
        this.pollsStore.set({});
        this.questionsStore.set({});
        this.unreadQuestionIdsStore.set(new Set());
        this._space = undefined;
        this.isJoined.set(false);
        this._currentMeetingParticipantsStore.set([]);

        hideBubbleConfirmationModal();
        if (!this.roomWide) {
            iframeListener.sendLeaveMeetingEvent(spaceName);
        }
        if (this.isDefaultProximityRoom()) {
            iframeListener.sendLeaveProximityMeetingEvent();
        }
        faviconManager.pushOriginalFavicon();

        if (!isMeetingRoomChat) {
            this.soundManager.playBubbleOutSound();
        } else if (!this.roomWide) {
            if (!this.lectureQuiet()) this.soundManager.playMeetingOutSound();
        }

        if (this.screenWakeRelease) {
            this.screenWakeRelease().catch((error) => console.error(error));
            this.screenWakeRelease = undefined;
        }

        if (this.users) {
            if (this.users.size > 2) {
                if (isMeetingRoomChat) {
                    this.sendMessage(get(LL).chat.timeLine.youleftMeetingRoom(), "outcoming", false);
                } else {
                    this.sendMessage(get(LL).chat.timeLine.youLeft(), "outcoming", false);
                }
            } else {
                for (const user of this.users.values()) {
                    if (user.spaceUserId === this._spaceUserId) {
                        continue;
                    }
                    if (isMeetingRoomChat) {
                        this.sendMessage(get(LL).chat.timeLine.youleftMeetingRoom(), "outcoming", false);
                    } else {
                        this.sendMessage(get(LL).chat.timeLine.outcoming({ userName: user.name }), "outcoming", false);
                    }
                }
            }
            this.typingMembers.set([]);
        }
        this.hasUserInProximityChat.set(false);

        this.restoreChatState();

        this.spaceWatcherUserJoinedObserver?.unsubscribe();
        this.spaceWatcherUserLeftObserver?.unsubscribe();
        this.spaceWatcherUserJoinedObserver = undefined;
        this.spaceWatcherUserLeftObserver = undefined;
        this.observeUserJoinedSubscription?.unsubscribe();
        this.observeUserLeftSubscription?.unsubscribe();
        this.observeUserJoinedSubscription = undefined;
        this.observeUserLeftSubscription = undefined;
        if (this.usersUnsubscriber) {
            this.usersUnsubscriber();
        }
        this.users = undefined;

        this.spaceMessageSubscription?.unsubscribe();
        this.moderationBridgeAbortController?.abort();
        this.spaceIsTypingSubscription?.unsubscribe();
        this.chatActionSubscription?.unsubscribe();
        this.nearbyMessages.clear();
        this.nearbyReactions.clear();
        this.spaceStateUnsubscriber?.();
        this.spaceStateUnsubscriber = undefined;
        this.cleanupFileTransferService();

        this.scriptingOutputAudioStreamManager?.close();
        this.scriptingInputAudioStreamManager?.close();
        this.scriptingOutputAudioStreamManager = undefined;
        this.scriptingInputAudioStreamManager = undefined;

        try {
            await this.spaceRegistry.leaveSpace(space);
        } catch (error) {
            console.error("Error leaving space: ", error);
            Sentry.captureException(error);
        }
        return true;
    }

    private restoreChatState() {
        if (get(selectedRoomStore) == this && get(shouldRestoreChatStateStore)) {
            selectedRoomStore.set(this.currentMatrixRoom);
        }

        // quanta: a chat its owner opened stays open when the bubble ends; they may be writing in it.
        if (!QUANTA_UI || this.chatOpenedByItself) chatVisibilityStore.set(this.currentChatVisibility);
        this.chatOpenedByItself = false;
        shouldRestoreChatStateStore.set(false);
    }

    private openChatByItself() {
        if (!get(chatVisibilityStore)) this.chatOpenedByItself = true;
        chatVisibilityStore.set(true);
    }

    private saveChatState() {
        const currentChatVisibility = get(chatVisibilityStore);
        const currentRoom = get(selectedRoomStore);
        this.currentChatVisibility = currentChatVisibility;
        this.currentMatrixRoom = currentRoom;
        shouldRestoreChatStateStore.set(true);
    }

    public dispatchSound(url: URL): Promise<void> {
        if (!this._space) {
            console.error("Trying to dispatch sound in a space that is not joined");
            return Promise.resolve();
        }
        return this._space.dispatchSound(url);
    }

    public async startScriptingAudioStream(sampleRate: number): Promise<void> {
        await this.getOrCreateScriptingOutputAudioStreamManager().startStream(sampleRate);
    }

    public async appendScriptingAudioData(float32Array: Float32Array): Promise<void> {
        await this.getOrCreateScriptingOutputAudioStreamManager().appendPCMData(float32Array);
    }

    public stopScriptingAudioStream(): void {
        this.scriptingOutputAudioStreamManager?.stopStream();
    }

    public async resetScriptingAudioBuffer(): Promise<void> {
        await this.getOrCreateScriptingOutputAudioStreamManager().resetAudioBuffer();
    }

    public async startListeningToScriptingAudioStream(sampleRate: number, meetingId?: string): Promise<void> {
        await this.getOrCreateScriptingInputAudioStreamManager().startListeningToAudioStream(sampleRate, meetingId);
    }

    public stopListeningToScriptingAudioStream(): void {
        this.scriptingInputAudioStreamManager?.stopListeningToAudioStream();
    }

    private getOrCreateScriptingOutputAudioStreamManager(): ScriptingOutputAudioStreamManager {
        if (!this._space) {
            throw new Error("Trying to start a scripting audio stream in a space that is not joined");
        }
        if (!this.scriptingOutputAudioStreamManager) {
            this.scriptingOutputAudioStreamManager = new ScriptingOutputAudioStreamManager(this._space);
        }
        return this.scriptingOutputAudioStreamManager;
    }

    private getOrCreateScriptingInputAudioStreamManager(): ScriptingInputAudioStreamManager {
        if (!this._space) {
            throw new Error("Trying to listen to scripting audio streams in a space that is not joined");
        }
        if (!this.scriptingInputAudioStreamManager) {
            this.scriptingInputAudioStreamManager = new ScriptingInputAudioStreamManager(this._space);
        }
        return this.scriptingInputAudioStreamManager;
    }

    /**
     * Returns the name of the currently joined space, or undefined if not in any space.
     */
    public getCurrentSpaceName(): string | undefined {
        return this._space?.getName();
    }

    /**
     * Returns the currently joined space, or undefined if not in any space.
     */
    public getCurrentSpace(): SpaceInterface | undefined {
        return this._space;
    }

    public destroy(): void {
        this.stopStudentViewWatch();
        this.spaceMessageSubscription?.unsubscribe();
        this.moderationBridgeAbortController?.abort();
        this.spaceIsTypingSubscription?.unsubscribe();
        this.chatActionSubscription?.unsubscribe();
        this.nearbyMessages.clear();
        this.nearbyReactions.clear();
        this.spaceStateUnsubscriber?.();
        this.roomSidePanelUnsubscriber();
        this.selectedRoomUnsubscriber();
        this.cleanupFileTransferService(true);

        this.scriptingOutputAudioStreamManager?.close();
        this.scriptingInputAudioStreamManager?.close();
        this.spaceWatcherUserJoinedObserver?.unsubscribe();
        this.spaceWatcherUserLeftObserver?.unsubscribe();
        this.observeUserJoinedSubscription?.unsubscribe();
        this.observeUserLeftSubscription?.unsubscribe();
        if (this.usersUnsubscriber) {
            this.usersUnsubscriber();
        }
    }

    private markFileMessageDeleted(transferId: string): void {
        const message = [...this.messages].find((entry) => entry.id === transferId && entry.attachment);
        if (!(message instanceof ProximityChatMessage)) return;
        const url = get(message.content).url;
        if (url) {
            URL.revokeObjectURL(url);
            this.fileTransferObjectUrls.delete(url);
        }
        this.fileTransfers.get(transferId)?.content.update((content) => ({ ...content, url: undefined }));
        this.outgoingFileTransfers.delete(transferId);
        message.isDeleted.set(true);
        message.canDelete.set(false);
    }

    /**
     * Leaving a bubble ends the transfers still under way: say so on each card, instead of leaving an
     * Accept button or a progress bar that no longer lead anywhere. Files already sent or received
     * stay on their cards until deleted or the room is destroyed.
     */
    private cleanupFileTransferService(destroyFiles = false): void {
        this.fileTransferSubscriptions.unsubscribe();
        this.fileTransferService?.destroy();
        this.fileTransferService = undefined;
        for (const { content, status, decision } of this.fileTransfers.values()) {
            if (get(decision) !== "declined" && (destroyFiles || get(content).url === undefined)) {
                content.update((currentContent) => ({ ...currentContent, url: undefined }));
                status.set({ state: "error", error: "unavailable" });
            }
        }
        this.fileTransfers.clear();
        this.failUnfinishedOutgoingRecipients();
        this.outgoingFileTransfers.clear();
        if (!destroyFiles) return;
        for (const objectUrl of this.fileTransferObjectUrls) {
            URL.revokeObjectURL(objectUrl);
        }
        this.fileTransferObjectUrls.clear();
        this.fileStorage?.destroy().catch((error) => console.warn("Unable to clean up proximity file storage", error));
        this.fileStorage = undefined;
    }
}

function attachmentErrorFor(failure: string): "download" | "unavailable" | "connection" | "interrupted" {
    return failure === "unavailable" || failure === "connection" || failure === "interrupted" ? failure : "download";
}

/** quanta: a message that carries a file kept on Quanta shows as that file; any other shows its text. */
function chatFileContent(body: string): { content: ChatMessageContent; type: ChatMessageType | undefined } {
    const file = chatFileFromBody(body);
    if (!file) return { content: { body, url: undefined }, type: undefined };
    return { content: { body: file.name, url: file.url }, type: getMessageTypeFromMimeType(file.mime) };
}
