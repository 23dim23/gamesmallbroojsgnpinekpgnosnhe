import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import crypto from 'crypto';
import { WebSocketServer, WebSocket } from 'ws';
import type {
  ClientWsMessage,
  MultiplayerMatchType,
  MultiplayerPlayerState,
  PublicRoomSummary,
  RoomSnapshot,
  RoomStatus,
  ServerWsMessage,
} from './src/shared/protocol.ts';

interface InternalPlayer extends MultiplayerPlayerState {
  ws: WebSocket;
}

interface InternalRoom {
  roomId: string;
  name: string;
  hostId: string;
  seed: number;
  status: RoomStatus;
  matchType: MultiplayerMatchType;
  countdown: number;
  startedAt: number;
  timeRemainingSec: number;
  players: Map<string, InternalPlayer>;
  countdownTimer: ReturnType<typeof setInterval> | null;
  tickTimer: ReturnType<typeof setInterval> | null;
  cleanupTimer: ReturnType<typeof setTimeout> | null;
}

const MAX_PLAYERS_PER_ROOM = 8;
const SPRINT_DURATION_SEC = 90;

const rooms = new Map<string, InternalRoom>();
const socketToRoom = new Map<WebSocket, { roomId: string; playerId: string }>();

function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += chars[crypto.randomInt(0, chars.length)];
  }
  return rooms.has(code) ? generateRoomCode() : code;
}

function generateSeed(): number {
  return crypto.randomInt(100000, 999999999);
}

function sanitizeName(raw: unknown, fallback: string, maxLen: number): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim().replace(/\s+/g, ' ');
  if (!trimmed) return fallback;
  return trimmed.slice(0, maxLen);
}

function sanitizeColor(raw: unknown): string {
  if (typeof raw === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw)) {
    return raw;
  }
  return '#38bdf8';
}

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(val)));
}

function clampFloat(val: unknown, min: number, max: number, fallback: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.max(min, Math.min(max, val));
}

function sendJson(ws: WebSocket, msg: ServerWsMessage): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(msg));
  }
}

function toPublicPlayer(p: InternalPlayer): MultiplayerPlayerState {
  return {
    id: p.id,
    name: p.name,
    color: p.color,
    score: p.score,
    level: p.level,
    ringIndex: p.ringIndex,
    combo: p.combo,
    isFireball: p.isFireball,
    y: p.y,
    towerAngle: p.towerAngle,
    stunned: p.stunned,
    ready: p.ready,
    connected: p.connected,
  };
}

function toSnapshot(room: InternalRoom): RoomSnapshot {
  return {
    roomId: room.roomId,
    name: room.name,
    hostId: room.hostId,
    seed: room.seed,
    status: room.status,
    matchType: room.matchType,
    countdown: room.countdown,
    timeRemainingSec: room.timeRemainingSec,
    players: Array.from(room.players.values()).map(toPublicPlayer),
  };
}

function broadcastRoomState(room: InternalRoom): void {
  const payload: ServerWsMessage = {
    type: 'room:state',
    room: toSnapshot(room),
  };
  const encoded = JSON.stringify(payload);
  for (const player of room.players.values()) {
    if (player.ws.readyState === WebSocket.OPEN) {
      player.ws.send(encoded);
    }
  }
}

function broadcastRoomTick(room: InternalRoom): void {
  const payload: ServerWsMessage = {
    type: 'room:tick',
    timeRemainingSec: room.timeRemainingSec,
    players: Array.from(room.players.values()).map(toPublicPlayer),
  };
  const encoded = JSON.stringify(payload);
  for (const player of room.players.values()) {
    if (player.ws.readyState === WebSocket.OPEN) {
      player.ws.send(encoded);
    }
  }
}

function stopRoomTimers(room: InternalRoom): void {
  if (room.countdownTimer) {
    clearInterval(room.countdownTimer);
    room.countdownTimer = null;
  }
  if (room.tickTimer) {
    clearInterval(room.tickTimer);
    room.tickTimer = null;
  }
}

function scheduleRoomCleanup(room: InternalRoom): void {
  if (room.cleanupTimer) {
    clearTimeout(room.cleanupTimer);
  }
  room.cleanupTimer = setTimeout(() => {
    if (room.players.size === 0) {
      stopRoomTimers(room);
      rooms.delete(room.roomId);
    }
  }, 15000);
}

function startMatch(room: InternalRoom): void {
  stopRoomTimers(room);
  room.seed = generateSeed();
  room.status = 'countdown';
  room.countdown = 3;
  room.timeRemainingSec = room.matchType === 'sprint90' ? SPRINT_DURATION_SEC : 0;

  for (const player of room.players.values()) {
    player.score = 0;
    player.level = 1;
    player.ringIndex = 0;
    player.combo = 0;
    player.isFireball = false;
    player.y = 3;
    player.towerAngle = 0;
    player.stunned = false;
  }

  broadcastRoomState(room);

  room.countdownTimer = setInterval(() => {
    room.countdown -= 1;
    if (room.countdown <= 0) {
      if (room.countdownTimer) {
        clearInterval(room.countdownTimer);
        room.countdownTimer = null;
      }
      room.status = 'playing';
      room.startedAt = Date.now();
      broadcastRoomState(room);

      room.tickTimer = setInterval(() => {
        if (room.status !== 'playing') return;
        if (room.matchType === 'sprint90') {
          const elapsed = Math.floor((Date.now() - room.startedAt) / 1000);
          room.timeRemainingSec = Math.max(0, SPRINT_DURATION_SEC - elapsed);
          if (room.timeRemainingSec <= 0) {
            room.status = 'finished';
            stopRoomTimers(room);
            broadcastRoomState(room);
            return;
          }
        }
        broadcastRoomTick(room);
      }, 50);
    } else {
      broadcastRoomState(room);
    }
  }, 1000);
}

function removePlayerFromRoom(ws: WebSocket, notifySelf: boolean): void {
  const link = socketToRoom.get(ws);
  if (!link) return;
  socketToRoom.delete(ws);

  const room = rooms.get(link.roomId);
  if (!room) return;

  room.players.delete(link.playerId);
  if (notifySelf) {
    sendJson(ws, { type: 'room:left' });
  }

  if (room.players.size === 0) {
    stopRoomTimers(room);
    scheduleRoomCleanup(room);
    return;
  }

  if (room.hostId === link.playerId) {
    const nextHost = room.players.values().next().value;
    if (nextHost) {
      room.hostId = nextHost.id;
    }
  }

  broadcastRoomState(room);
}

async function main(): Promise<void> {
  const app = express();
  app.use(express.json());

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, rooms: rooms.size });
  });

  app.get('/api/rooms', (_req, res) => {
    const list: PublicRoomSummary[] = [];
    for (const room of rooms.values()) {
      if (room.players.size > 0 && room.status !== 'finished') {
        list.push({
          roomId: room.roomId,
          name: room.name,
          status: room.status,
          matchType: room.matchType,
          playerCount: room.players.size,
          maxPlayers: MAX_PLAYERS_PER_ROOM,
        });
      }
    }
    res.json({ rooms: list });
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws: WebSocket) => {
    const playerId = crypto.randomUUID().slice(0, 12);
    let isAlive = true;

    ws.on('pong', () => {
      isAlive = true;
    });

    const pingInterval = setInterval(() => {
      if (!isAlive) {
        clearInterval(pingInterval);
        ws.terminate();
        return;
      }
      isAlive = false;
      if (ws.readyState === WebSocket.OPEN) {
        ws.ping();
      }
    }, 20000);

    sendJson(ws, { type: 'session:welcome', playerId });

    ws.on('message', (rawData) => {
      let msg: ClientWsMessage;
      try {
        msg = JSON.parse(rawData.toString()) as ClientWsMessage;
      } catch {
        sendJson(ws, { type: 'error', message: 'Некорректный формат сообщения' });
        return;
      }

      if (!msg || typeof msg.type !== 'string') return;

      if (msg.type === 'room:create') {
        removePlayerFromRoom(ws, false);
        const roomId = generateRoomCode();
        const matchType: MultiplayerMatchType =
          msg.matchType === 'endless' ? 'endless' : 'sprint90';
        const room: InternalRoom = {
          roomId,
          name: sanitizeName(msg.roomName, `Комната ${roomId}`, 28),
          hostId: playerId,
          seed: generateSeed(),
          status: 'waiting',
          matchType,
          countdown: 3,
          startedAt: 0,
          timeRemainingSec: matchType === 'sprint90' ? SPRINT_DURATION_SEC : 0,
          players: new Map(),
          countdownTimer: null,
          tickTimer: null,
          cleanupTimer: null,
        };

        const player: InternalPlayer = {
          id: playerId,
          name: sanitizeName(msg.playerName, 'Игрок', 20),
          color: sanitizeColor(msg.playerColor),
          score: 0,
          level: 1,
          ringIndex: 0,
          combo: 0,
          isFireball: false,
          y: 3,
          towerAngle: 0,
          stunned: false,
          ready: true,
          connected: true,
          ws,
        };

        room.players.set(playerId, player);
        rooms.set(roomId, room);
        socketToRoom.set(ws, { roomId, playerId });
        broadcastRoomState(room);
        return;
      }

      if (msg.type === 'room:join') {
        const code = sanitizeName(msg.roomId, '', 10).toUpperCase();
        const room = rooms.get(code);
        if (!room) {
          sendJson(ws, { type: 'error', message: 'Комната с таким кодом не найдена' });
          return;
        }
        if (room.players.size >= MAX_PLAYERS_PER_ROOM) {
          sendJson(ws, { type: 'error', message: 'Комната уже заполнена' });
          return;
        }

        removePlayerFromRoom(ws, false);
        if (room.cleanupTimer) {
          clearTimeout(room.cleanupTimer);
          room.cleanupTimer = null;
        }

        const player: InternalPlayer = {
          id: playerId,
          name: sanitizeName(msg.playerName, 'Игрок', 20),
          color: sanitizeColor(msg.playerColor),
          score: 0,
          level: 1,
          ringIndex: 0,
          combo: 0,
          isFireball: false,
          y: 3,
          towerAngle: 0,
          stunned: false,
          ready: room.status === 'playing',
          connected: true,
          ws,
        };

        room.players.set(playerId, player);
        socketToRoom.set(ws, { roomId: room.roomId, playerId });
        broadcastRoomState(room);
        return;
      }

      const link = socketToRoom.get(ws);
      if (!link) return;
      const room = rooms.get(link.roomId);
      if (!room) return;
      const player = room.players.get(link.playerId);
      if (!player) return;

      if (msg.type === 'room:leave') {
        removePlayerFromRoom(ws, true);
        return;
      }

      if (msg.type === 'room:ready') {
        player.ready = Boolean(msg.ready);
        broadcastRoomState(room);
        return;
      }

      if (msg.type === 'room:start') {
        if (room.hostId !== playerId) return;
        if (room.status === 'waiting' || room.status === 'finished') {
          startMatch(room);
        }
        return;
      }

      if (msg.type === 'room:restart') {
        if (room.hostId !== playerId) return;
        startMatch(room);
        return;
      }

      if (msg.type === 'player:update') {
        if (room.status !== 'playing') return;
        player.score = clampInt(msg.score, 0, 100000000, player.score);
        player.level = clampInt(msg.level, 1, 100000, player.level);
        player.ringIndex = clampInt(msg.ringIndex, 0, 1000, player.ringIndex);
        player.combo = clampInt(msg.combo, 0, 10000, player.combo);
        player.isFireball = Boolean(msg.isFireball);
        player.y = clampFloat(msg.y, -10000, 100, player.y);
        player.towerAngle = clampFloat(msg.towerAngle, -100000, 100000, player.towerAngle);
        player.stunned = Boolean(msg.stunned);
        return;
      }

      if (msg.type === 'player:emote') {
        const emote = sanitizeName(msg.emote, '🔥', 8);
        const payload: ServerWsMessage = {
          type: 'room:emote',
          playerId,
          playerName: player.name,
          emote,
        };
        const encoded = JSON.stringify(payload);
        for (const p of room.players.values()) {
          if (p.ws.readyState === WebSocket.OPEN) {
            p.ws.send(encoded);
          }
        }
      }
    });

    ws.on('close', () => {
      clearInterval(pingInterval);
      removePlayerFromRoom(ws, false);
    });
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT) || 3000;
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Helix Prism server listening on http://0.0.0.0:${PORT}`);
  });
}

main().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
