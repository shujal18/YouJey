YouJey Transformation Plan - From YouJey to YouTube Alternative

## AUDIT COMPLETE (Dec 9, 2026)

### YouTube FUNCTIONALITY TO PRESERVE (ALL WORKING IMPLEMENTATIONS):
1. YouTube API integration via innertube layer (no Data API key needed)
2. Video extraction and stream resolution (ytFormat.js, ytInner.js, ytPlayback.js)
3. YouTube search (backend /api/yt/search, mobile youtubeApi.js)
4. Recommended video algorithm (backend recommendedFeed(), mobile getRecommendationSeeds)
5. Watch history (AsyncStorage WATCH_HISTORY_KEY, backend DB)
6. Shorts feed generation (backend shortsFeed.js, mobile ReelsScreen/ShortsStrip)
7. Shorts playback (mobile video player)
8. Video playback engine (YoutubePlayer.jsx web, YouJeyVideoPlayer.jsx mobile)
9. Video quality selection (ytPlayback.js backend /api/yt/streams)
10. Audio track selection (backend /api/yt/streams defaultAudio)
11. Subtitle selection - verify
12. Fullscreen playback (web and mobile)
13. Playback speed - verify
14. Picture-in-pipeline (YouJeyPipPackage Android)
15. Background playback - verify
16. Video downloads (downloadsStore.js, backend /api/yt/streams/:videoId, /api/yt/media/:videoId)
17. Audio-only downloads (downloadsStore.js mode='audio')
18. Download quality selection (maxHeight option in downloadsStore)
19. Download progress and management (downloadsStore.js full state machine)
20. Channel browsing (backend /api/yt/channel/:channelId, mobile YoutubeChannelScreen)
21. Playlist browsing (backend /api/yt/playlist/:playlistId, mobile YoutubePlaylistScreen)
22. Video information (backend /api/yt/video/:videoId)
23. Local video library (mobile library.js, YoutubeLibraryScreen)
24. Watch position and playback resume (watch history integration)
25. Caching and feed pagination (both web and mobile)
26. Watch Together - server-authoritative shared rooms (retention to be determined)

### CHAT FUNCTIONALITY TO REMOVE:
1. Chat homepage (web: ChatListScreen, mobile: none specific but ContactsScreen)
2. Contacts section (web: NavRail/chats, mobile: ContactsScreen)
3. Chat list (web: ChatListScreen + ChatListPane, mobile: none direct but in HomeScreen header)
4. Individual chat rooms (web: ChatRoomScreen, mobile: ChatRoomScreen)
5. Message bubbles (web: MessageBubble.jsx, mobile: ChatImageMessage, ChatVideoMessage)
6. Message composer (web: part of ChatRoomScreen, mobile: not separate but in chat forms)
7. Image and video messaging (web: ChatRoomSocket, mobile: ChatImageMessage, ChatVideoMessage)
8. Voice messages (mobile: voice.js service, voice_messages DB table)
9. File attachments for messaging (media DB table, stored_media)
10. Calling screens (web: CallScreen, mobile: VideoCallView, CallScreen)
11. Incoming call notifications (CallContext incoming call handling)
12. Chat heads (Android: ChatHeadService, YouJeyChatHeadPackage, YouJeyChatHeadModule)
13. Nudge functionality (nudge.js service)
14. Chat unread counts (NavRail totalUnread, MobileBottomTabBar totalUnread)
15. Message notifications (FCM push for chat messages)
16. Chat-specific Socket.IO listeners (wt:* events in watchtogether.js)
17. Chat-related user presence (user_presence DB table, Socket.IO presence)
18. Chat-specific profile features (profile_pic_url, bio in users DB)
19. Chat wallpapers and chat colors (wallpaper_url, wallpapers DB tables)
20. Chat-specific settings (notifications_enabled, sound_enabled, vibration_enabled, wallpaper_url, wallpapers)
21. Chat navigation and routing (HomeLayout section='chats', MobileNav chats item, BottomTabBar - chats removed)
22. Conversation endpoints and routes
23. Contact endpoints and routes
24. Calling API endpoints
25. Chat media upload routes (/api/upload - currently generic, may keep if YouTube-adjacent)
26. Chat-specific background tasks (MainApplication notification channel setup)

### DATABASE TABLES TO REMOVE (chat-specific):
- conversations, messages, message_reactions, media, voice_messages
- user_presence (or keep if used by YouTube)
- settings chat-related fields (notifications_enabled, sound_enabled, vibration_enabled, wallpaper_url, wallpapers, wallpapers)
- device_tokens (keep if YouTube needs FCM for notifications)
- notifications (keep if YouTube needs FCM for stream updates, remove chat-specific)

### BACKEND ROUTES TO REMOVE:
- /api/notifications/send (chat notifications)
- /api/users (contact listing - chat-related)
- /api/devices/token, /api/devices/token/deactivate (FCM token management - keep if YouTube needs it)
- /api/nested chat/conversation routes
- All wt:* Socket.IO events
- Chat media upload routes (if separate from general /api/upload)

### BACKEND ROUTES TO PRESERVE:
- /api/login (auth - keep if YouTube needs auth)
- /api/youtube/feed (home feed)
- /api/youtube/categories
- /api/yt/search, /api/yt/suggestions
- /api/yt/channel/:channelId
- /api/yt/playlist/:playlistId
- /api/yt/subfeed
- /api/yt/video/:videoId
- /api/yt/related/:videoId
- /api/yt/sponsorblock/:videoId
- /api/yt/dislikes/:videoId
- /api/yt/streams/:videoId
- /api/yt/media/:videoId
- /api/shorts/feed
- /api/reels/report
- /api/version, /api/config

### MOBILE SERVICES TO REMOVE:
- chatHead.js service
- call.js (full WebRTC call service)
- videoCall.js (WebRTC)
- CallContext.jsx (call provider)
- ChatContext.jsx (chat context)
- nudge.js service
- voice.js service
- chat-related UI components

### MOBILE SERVICES TO PRESERVE:
- ytPlayback.js (video playback resolution)
- downloadsStore.js (download management)
- recommendation.js (watch history, search seeds)
- library.js (offline library)
- auth.js (authentication)
- socket.js (keep if YouTube needs socket, remove chat listeners)
- innertube.js (YouTube data layer)
- youtubeApi.js (YouTube API wrapper)
- videoThumbnail.js
- cache.js
- permissions.js
- pip.js (Picture-in-Picture - KEEP)

### ANDROID JAVA CLASSES TO REMOVE:
- ChatHeadService.kt
- YouJeyChatHeadPackage.kt
- YouJeyChatHeadModule.kt
- MainApplication.kt: notification channel setup for chat, WebRTC config, battery/brightness/orientation packages
- YouJeyChatHeadModule: canDrawOverlay, openOverlaySettings, showChatHead, hideChatHead, vibrate
- VideoCallView, VideoCall related XML layouts
- ChatRoomScreen and related UI
- ContactsScreen

### ANDROID MANIFEST CHANGES:
- android:label: "YouJey" → "YouJey"
- android:icon: update to YouJey icon
- Remove ChatHeadService declaration
- Remove PIP receiver if no longer needed (or repurpose)
- Remove SYSTEM_ALERT_WINDOW permission if chat heads removed
- Update firebase notifications metadata
- Update applicationId if changing package

### WEB COMPONENTS TO REMOVE:
- ChatListScreen.jsx
- ChatRoomScreen.jsx
- EmptyConversation
- ChatListPane
- MessageBubble.jsx
- NavRail chats item
- MobileNav chats item
- DeepLinkOpener
- WatchTogetherBridge (if chat-dependent, keep YouTube-specific part)
- CallScreen
- Header buttons for chats
- EmptyConversation explanations about chatting

### WEB COMPONENTS TO PRESERVE:
- YoutubeHomeScreen, YoutubeBrowse
- YoutubePlayer, YoutubeEmbed
- ShortsStrip, CategoryChips
- FeedCard, WatchModal (remove chat parts: messages, reactions)
- HomeLayout (remove ChatProvider, ChatList, calls)
- AuthContext, WatchTogetherContext (keep YouTube-specific)
- DownloadMenu, Download management
- Recommendation and watch history
- Settings (remove chat sections)

### MOBILE SCREENS TO REMOVE/REPLACE:
- ChatRoomScreen.jsx
- ContactsScreen.jsx
- Chat-related header buttons in YoutubeHomeScreen
- FloatingCall, CallProvider related UI

### MOBILE SCREENS TO PRESERVE:
- YoutubeHomeScreen (transformed to open directly to videos)
- YoutubeSearchScreen
- YoutubeChannelScreen
- YoutubePlaylistScreen
- YoutubeLibraryScreen
- ReelsScreen/Shorts (keep)
- DownloadsScreen
- SettingsScreen (remove chat sections)
- HomeScreen (transformed - remove chat tab)

### BRANDING CHANGES:
- Application name: YouJey → YouJey
- Logo: Create original YouJey logo (not YouTube logo)
- Visual identity: Purple accent colors, dark theme
- Web page title, metadata, headers, loading screens, splash screen
- Android application label, launcher icon, About screen
- Error messages, notifications (relevant ones)
- README documentation, deployment config
- Backend application identification (server.js app name)
- Package metadata

### ANDROID PACKAGE:
- Current: com.youjey
- May need: com.youjey (document migration required, preserve signing config)

### DEPENDENCIES TO REVIEW:
- Keep: react, react-native, react-native-video, innertube, rn-fetch-blob, firebase (if YouTube notifications needed)
- Remove: socket.io-client (if no chat, but keep if YouTube needs it), notifee (chat notifications), react-native-webrtc (call service), react-native-permissions (chat-related), react-native-image-picker (chat media), react-native-audio-recorder-player (voice messages), react-native-document-picker (file attachments)
- Keep conditionally: @react-native-firebase/app, @react-native-firebase/messaging (if keeping YouTube notification features)

## EXECUTION PHASES:

### Phase 1: Backend Cleanup
1. Remove chat API endpoints
2. Remove chat DB tables/queries
3. Remove Socket.IO chat events
4. Remove FCM chat handlers
5. Purge chat-related DB schema
6. Update backend app identification (YouJey → YouJey)
7. Preserve YouTube routes and infrastructure

### Phase 2: Web Transformation
1. Remove chat UI components
2. Update HomeLayout to open directly to YouTube
3. Remove ChatProvider, CallProvider, WatchTogetherProvider (or adapt)
4. Update NavRail/BottomNav (remove chats, update branding)
5. Update YouJey homepage design
6. Remove chat-specific settings from SettingsScreen
7. Update branding: YouJey → YouJey everywhere

### Phase 3: Android Transformation
1. Remove chat Java classes (ChatHeadService, ChatHeadPackage, etc.)
2. Update AndroidManifest (label, icon, permissions)
3. Remove chat-related dependencies (review carefully)
4. Update HomeScreen to open directly to YouTube
5. Remove call/WebRTC functionality
6. Update branding

### Phase 4: Testing and Validation
1. Web production build
2. Android debug APK build
3. Test all YouTube features
4. Verify no broken imports
5. Verify chat removal complete

### Phase 5: Final Acceptance
All criteria from the 13-point acceptance checklist.