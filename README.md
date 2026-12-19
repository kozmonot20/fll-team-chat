# FLL Team Chat

A lightweight Turkish-language chat and WebRTC voice/video app for a team of up to eight people. It uses Socket.IO and PeerJS on one Node.js server; chat history is kept in memory and is cleared when the server restarts.

## Run locally

```sh
npm install
npm start
```

Open `http://localhost:3000`. The default team password is `1234`; set `ROOM_PASSWORD` to change it.

## Deploy to Render

Create a **Web Service** from this repository. Render detects `npm install` and `npm start`; no database or separate signaling service is needed. Add `ROOM_PASSWORD` as a secret environment variable before inviting the team. Render's HTTPS is required for browser microphone, camera, and screen-sharing permissions.

## Features

- Shared-password sign-in, with a maximum of eight simultaneous users
- General chat, two multi-person meeting rooms, and direct messages
- Peer-to-peer audio/video calls, microphone and camera toggles, screen sharing, and leave controls
- In-memory chat history (up to 100 messages per conversation)

Calls use a peer-to-peer mesh. For best performance, use a small group and a modern browser with microphone/camera access. No TURN relay is bundled, so some restrictive networks may prevent calls.
