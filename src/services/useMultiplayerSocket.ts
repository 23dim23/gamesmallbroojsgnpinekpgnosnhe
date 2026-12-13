import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ClientWsMessage,
  MultiplayerMatchType,
  RoomSnapshot,
  ServerWsMessage,
} from '../shared/protocol.ts';

export interface EmoteBanner {
  id: string;
  playerName: string;
  emote: string;
}

export function useMultiplayerSocket() {
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastUpdateSentRef = useRef<number>(0);

  const [connected, setConnected] = useState(false);
  const [playerId, setPlayerId] = useState<string | null>(null);
  const [room, setRoom] = useState<RoomSnapshot | null>(null);
  const [wsError, setWsError] = useState<string | null>(null);
  const [emotes, setEmotes] = useState<EmoteBanner[]>([]);

  const connect = useCallback(() => {
    if (wsRef.current && wsRef.current.readyState <= WebSocket.OPEN) return;

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${protocol}//${window.location.host}/ws`;
    const ws = new WebSocket(url);
    wsRef.current = ws;

    ws.onopen = () => {
      setConnected(true);
      setWsError(null);
    };

    ws.onmessage = (event) => {
      let msg: ServerWsMessage;
      try {
        msg = JSON.parse(String(event.data)) as ServerWsMessage;
      } catch {
        return;
      }

      if (msg.type === 'session:welcome') {
        setPlayerId(msg.playerId);
      } else if (msg.type === 'room:state') {
        setRoom(msg.room);
      } else if (msg.type === 'room:tick') {
        setRoom((prev) =>
          prev
            ? {
                ...prev,
                timeRemainingSec: msg.timeRemainingSec,
                players: msg.players,
              }
            : prev
        );
      } else if (msg.type === 'room:emote') {
        const banner: EmoteBanner = {
          id: `${Date.now()}-${Math.random()}`,
          playerName: msg.playerName,
          emote: msg.emote,
        };
        setEmotes((prev) => [...prev.slice(-3), banner]);
        setTimeout(() => {
          setEmotes((prev) => prev.filter((e) => e.id !== banner.id));
        }, 2400);
      } else if (msg.type === 'room:left') {
        setRoom(null);
      } else if (msg.type === 'error') {
        setWsError(msg.message);
      }
    };

    ws.onclose = () => {
      setConnected(false);
      wsRef.current = null;
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = setTimeout(() => {
        connect();
      }, 2000);
    };

    ws.onerror = () => {
      setConnected(false);
    };
  }, []);

  useEffect(() => {
    connect();
    return () => {
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      if (wsRef.current) {
        wsRef.current.onclose = null;
        wsRef.current.close();
      }
    };
  }, [connect]);

  const send = useCallback((msg: ClientWsMessage) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }, []);

  const createRoom = useCallback(
    (
      roomName: string,
      matchType: MultiplayerMatchType,
      playerName: string,
      playerColor: string
    ) => {
      setWsError(null);
      send({
        type: 'room:create',
        roomName,
        matchType,
        playerName,
        playerColor,
      });
    },
    [send]
  );

  const joinRoom = useCallback(
    (roomId: string, playerName: string, playerColor: string) => {
      setWsError(null);
      send({
        type: 'room:join',
        roomId,
        playerName,
        playerColor,
      });
    },
    [send]
  );

  const leaveRoom = useCallback(() => {
    send({ type: 'room:leave' });
    setRoom(null);
  }, [send]);

  const setReady = useCallback(
    (ready: boolean) => {
      send({ type: 'room:ready', ready });
    },
    [send]
  );

  const startMatch = useCallback(() => {
    send({ type: 'room:start' });
  }, [send]);

  const restartMatch = useCallback(() => {
    send({ type: 'room:restart' });
  }, [send]);

  const sendTelemetry = useCallback(
    (data: {
      score: number;
      level: number;
      ringIndex: number;
      combo: number;
      isFireball: boolean;
      y: number;
      towerAngle: number;
      stunned: boolean;
    }) => {
      const now = performance.now();
      if (now - lastUpdateSentRef.current < 45) return;
      lastUpdateSentRef.current = now;
      send({ type: 'player:update', ...data });
    },
    [send]
  );

  const sendEmote = useCallback(
    (emote: string) => {
      send({ type: 'player:emote', emote });
    },
    [send]
  );

  return {
    connected,
    playerId,
    room,
    wsError,
    emotes,
    clearError: () => setWsError(null),
    createRoom,
    joinRoom,
    leaveRoom,
    setReady,
    startMatch,
    restartMatch,
    sendTelemetry,
    sendEmote,
  };
}
