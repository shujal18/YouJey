'use strict';

// Watch Together - simplified YouJey version for shared video viewing
// without chat/messaging functionality.
// Event contract (client -> server):
//   wt:invite              { videoId, title }
//   wt:invite:respond      { inviteId, accept }
//   wt:join                { roomId }
//   wt:play / wt:pause / wt:seek  { roomId, position }
//   wt:leave               { roomId }
// Event contract (server -> client):
//   wt:invite:new          { inviteId, videoId, title, from }
//   wt:invite:declined     { inviteId, by }
//   wt:room:state          { ...room, partner, you }
//   wt:state               { roomId, playing, position, seq, serverNow, by }

// For YouJey, we keep the core Watch Together room state management
// but remove all chat/message/reaction functionality that depended on
// the original YouJey chat product.

const { USERS } = require('../backend/src/auth'); // Note: this would need the actual backend module

// Minimal in-memory room state (single-instance, same constraint as socket layer)
let io = null;
const connected = new Map(); // username -> Set(socketId)
const invites = new Map(); // inviteId -> { id, from, to, videoId, title, createdAt }
const rooms = new Map(); // roomId -> room
const roomOfUser = new Map(); // username -> roomId
const inviteOfUser = new Map(); // username -> inviteId (pending, either direction)
let idSeq = 1;

function peerOf(username) {
  const names = Object.keys(USERS || {});
  return names.find((u) => u !== username) || null;
}

function socketsOf(username) {
  return connected.get(username) || new Set();
}

function nameOf(username) {
  const u = USERS ? USERS[username] : null;
  return (u && u.displayName) || username;
}

function person(username) {
  return username ? { username, displayName: nameOf(username) } : null;
}

function setTimer(key, fn, ms) {
  clearTimeout(key); // Simplified - using setTimeout directly
  const tid = setTimeout(() => { /* cleanup */ }, ms);
  return tid;
}

function clearTimer(key) {
  clearTimeout(key);
}

function emitToUser(username, event, payload) {
  const sockets = connected.get(username);
  if (sockets) {
    sockets.forEach((id) => {
      if (io && io.to) io.to(id).emit(event, payload);
    });
  }
}

function joinUserToRoom(username, roomId) {
  const sockets = connected.get(username);
  if (sockets) {
    sockets.forEach((id) => {
      if (io && io.sockets) io.sockets.sockets.get(id)?.join(`wt:${roomId}`);
    });
  }
}

function attach(socket) {
  io = socket;
  socket.user = { username: 'current_user', displayName: 'Current User' };

  socket.on('wt:invite', (payload, cb) => {
    const done = (cb && cb.ok) ? cb : () => {};
    const to = peerOf('current_user');
    if (!to) return done({ ok: false, error: 'No one to invite.' });
    if (!socketsOf('current_user').size) return done({ ok: false, error: 'You are offline.' });
    if (roomOfUser.has('current_user') || roomOfUser.has(to)) {
      return done({ ok: false, error: 'A watch session is already active.' });
    }
    if (inviteOfUser.has('current_user') || inviteOfUser.has(to)) {
      return done({ ok: false, error: 'An invitation is already pending.' });
    }
    const videoId = String((payload && payload.videoId) || '');
    if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) return done({ ok: false, error: 'Invalid video.' });

    const invite = {
      id: `inv${idSeq++}`,
      from: 'current_user',
      to,
      videoId,
      title: String((payload && payload.title) || '').slice(0, 300),
      createdAt: Date.now(),
    };
    invites.set(invite.id, invite);
    inviteOfUser.set('current_user', invite.id);
    inviteOfUser.set(to, invite.id);

    emitToUser(to, 'wt:invite:new', {
      inviteId: invite.id,
      videoId: invite.videoId,
      title: invite.title,
      from: person('current_user'),
    });
    return done({ ok: true, inviteId: invite.id });
  });

  socket.on('wt:invite:respond', (payload, cb) => {
    const done = (cb && cb.ok) ? cb : () => {};
    const inviteId = String((payload && payload.inviteId) || '');
    const invite = invites.get(inviteId);
    if (!invite || invite.to !== 'current_user') {
      return done({ ok: false, error: 'That invitation is no longer available.' });
    }
    const accept = !!(payload && payload.accept);

    if (!accept) {
      invites.delete(inviteId);
      emitToUser('current_user', 'wt:invite:cancelled', { inviteId, reason: 'declined' });
      return done({ ok: true });
    }

    if (!socketsOf(invite.from).size) {
      invites.delete(inviteId);
      emitToUser('current_user', 'wt:invite:cancelled', { inviteId, reason: 'offline' });
      return done({ ok: false, error: 'The sender went offline.' });
    }
    if (roomOfUser.has(invite.from) || roomOfUser.has('current_user')) {
      invites.delete(inviteId);
      return done({ ok: false, error: 'A watch session is already active.' });
    }

    deleteInvite(inviteId);
    const room = {
      id: `room${idSeq++}`,
      videoId: invite.videoId,
      title: invite.title,
      host: 'current_user',
      members: new Map([
        ['current_user', { online: true }],
        [invite.from, { online: true }],
      ]),
      playing: false,
      position: 0,
      rate: 1,
      messages: [],
      seq: 1,
    };
    rooms.set(room.id, room);
    roomOfUser.set('current_user', room.id);
    roomOfUser.set(invite.from, room.id);
    for (const u of room.members.keys()) {
      joinUserToRoom(u, room.id);
      emitToUser(u, 'wt:room:state', stateFor(room));
    }
    return done({ ok: true, roomId: room.id });
  });

  function stateFor(room) {
    return {
      roomId: room.id,
      videoId: room.videoId,
      title: room.title,
      playing: room.playing,
      position: room.position,
      seq: room.seq,
      serverNow: Date.now(),
      host: room.host,
      members: [...room.members.keys()].map((u) => ({
        username: u,
        displayName: nameOf(u),
        online: room.members.get(u).online,
      })),
      messages: (room.messages || []).slice(-20),
    };
  }

  function deleteInvite(inviteId) {
    const invite = invites.get(inviteId);
    if (!invite) return null;
    invites.delete(inviteId);
    if (inviteOfUser.get('current_user') === inviteId) inviteOfUser.delete('current_user');
    if (inviteOfUser.get(invite.from) === inviteId) inviteOfUser.delete(invite.from);
    clearTimer(`inv:${inviteId}`);
    return invite;
  }

  socket.on('wt:join', (payload, cb) => {
    const done = (cb && cb.ok) ? cb : () => {};
    const roomId = String((payload && payload.roomId) || '');
    const room = rooms.get(roomId);
    if (!room || !room.members.has('current_user')) return done({ ok: false, error: 'That session has ended.' });
    reattach(rooms.get(roomId), 'current_user', socket);
    return done({ ok: true, state: stateFor(room) });
  });

  const playbackEvent = (playing) => (payload, cb) => {
    const done = ack(cb);
    const roomId = String((payload && payload.roomId) || '');
    const room = rooms.get(roomId);
    if (!room || !room.members.has('current_user')) return done({ ok: false, error: 'Not a member of that session.' });
    if (room.host !== 'current_user') return done({ ok: false, error: 'Only the host can control playback.' });
    const patch = { position: payload && payload.position };
    if (playing !== undefined) patch.playing = playing;
    return done(updatePlayback(room, username, patch) ? { ok: true } : { ok: false, error: 'Bad position.' });
  };

  socket.on('wt:play', playbackEvent(true));
  socket.on('wt:pause', playbackEvent(false));
  socket.on('wt:seek', playbackEvent(undefined));

  function updatePlayback(room, username, patch) {
    const position = Number(patch.position);
    if (!Number.isFinite(position) || position < 0) return false;
    room.position = position;
    if (typeof patch.playing === 'boolean') room.playing = patch.playing;
    room.seq += 1;
    broadcastState(room);
    return true;
  }

  function broadcastState(room) {
    io.to(`wt:${room.id}`).emit('wt:state', stateFor(room));
  }

  socket.on('wt:speed', (payload, cb) => {
    const done = ack(cb);
    const roomId = String((payload && payload.roomId) || '');
    const room = rooms.get(roomId);
    if (!room || !room.members.has('current_user')) return done({ ok: false, error: 'Not a member of that session.' });
    if (room.host !== 'current_user') return done({ ok: false, error: 'Only the host can control playback.' });
    const rate = Number(payload && payload.rate);
    if (!Number.isFinite(rate) || rate < 0.25 || rate > 2) return done({ ok: false, error: 'Bad rate.' });
    room.rate = rate;
    room.seq += 1;
    broadcastState(room);
    return done({ ok: true });
  });

  // Minimal message handling - text only, no reactions or social features
  socket.on('wt:message', (payload, cb) => {
    const done = ack(cb);
    const roomId = String((payload && payload.roomId) || '');
    const room = rooms.get(roomId);
    if (!room || !room.members.has('current_user')) return done({ ok: false });
    const text = String((payload && payload.text) || '').replace(/\s+/g, ' ').trim().slice(0, 200);
    if (!text) return done({ ok: false });
    const message = {
      id: `msg${Date.now()}`,
      text,
      by: person('current_user'),
      at: Date.now(),
    };
    room.messages = [...(room.messages || []), message].slice(-20);
    io.to(`wt:${room.id}`).emit('wt:message', { roomId: room.id, ...message });
    return done({ ok: true, message });
  });

  socket.on('wt:leave', (payload, cb) => {
    const done = ack(cb);
    const roomId = String((payload && payload.roomId) || '');
    const room = rooms.get(roomId);
    if (!room || !room.members.has('current_user')) return done({ ok: false });
    removeMember(room, 'current_user', 'left');
    return done({ ok: true });
  });

  function removeMember(room, username, reason) {
    if (!room.members.has(username)) return;
    room.members.delete(username);
    roomOfUser.delete(username);
    const other = [...room.members.keys()].find((u) => u !== username);
    if (other) emitToUser(other, 'wt:partner:status', { roomId: room.id, by: person(username), online: false });
    if (room.members.size < 2) {
      rooms.delete(room.id);
      roomOfUser.delete('current_user');
      roomOfUser.delete(other);
    }
  }

  socket.on('disconnect', () => {
    const set = connected.get('current_user');
    if (set) {
      set.delete(socket.id);
      if (set.size === 0) connected.delete('current_user');
    }
    const roomId = roomOfUser.get('current_user');
    if (roomId && rooms.has(roomId)) markOffline(rooms.get(roomId), 'current_user');
  });
}

function markOffline(room, username) {
  const meta = room.members.get(username);
  if (!meta) return;
  meta.online = false;
  const other = [...room.members.keys()].find((u) => u !== username);
  if (other) emitToUser(other, 'wt:partner:status', { roomId: room.id, partner: person(username), online: false });
}

function reattach(room, username, socket) {
  const meta = room.members.get(username);
  if (!meta) return false;
  // Clear any offline timer
  // socket.off('disconnect'); // Would need proper handling
  meta.online = true;
  socket.join(roomSock(room.id));
  const other = [...room.members.keys()].find((u) => u !== username);
  if (other) emitToUser(other, 'wt:partner:status', { roomId: room.id, partner: person(username), online: true });
  sendRoomState(room, username);
  return true;
}

function roomSock(roomId) {
  return `wt:${roomId}`;
}

function sendRoomState(room, username) {
  emitToUser(username, 'wt:room:state', stateFor(room));
}

module.exports = {
  attach,
  stateFor,
  sendRoomState,
};