# FLL Team Chat

A Turkish team chat and WebRTC voice/video app for up to eight simultaneous users. Express, Socket.IO, and PeerJS run together on one Node.js service. There is no database: accounts, team settings, groups, messages, and shared files are stored in RAM and reset when the service restarts.

## Run locally

```sh
npm install
npm start
```

Open `http://localhost:3000`. The default team password is `1234`; set `ROOM_PASSWORD` to change it. Set `ADMIN_PASSWORD` to enable the dedicated `admin` login.

## Deploy to Render

Create a **Web Service** from this repository. Render detects `npm install` and `npm start`; no database or separate signaling service is needed. Add `ADMIN_PASSWORD` and `ROOM_PASSWORD` as secret environment variables in Render before inviting the team. The admin signs in with username `admin` and `ADMIN_PASSWORD`. Members sign in with their username, the shared team password, and their own personal password. The first successful login for a username creates its account; usernames and personal passwords are held in memory and must be created again after a restart. Render's HTTPS is required for browser microphone, camera, and screen-sharing permissions.

## Features

- Admin panel for team name/password, text and voice group management, and member password resets
- Shared team password plus per-member personal passwords; up to 32 in-memory accounts and eight simultaneous users
- General chat, two multi-person meeting rooms, custom groups, and direct messages
- Peer-to-peer audio/video calls, microphone and camera toggles, screen sharing, and leave controls
- File sharing (up to 3 MB per file), with messages removable by their author or the admin
- Bounded in-memory history: 100 messages per group, 2,000 messages total, and 16 MB of retained attachments; older content is discarded as limits are reached

Calls use a peer-to-peer mesh. For best performance, use a small group and a modern browser with microphone/camera access. No TURN relay is bundled, so some restrictive networks may prevent calls. The in-memory setup is intended for a small private team and is not durable storage; restarting or redeploying clears accounts and content.
