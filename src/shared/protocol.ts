export type GameMode = 'solo' | 'multiplayer';
export type MultiplayerMatchType = 'sprint90' | 'endless';
export type RoomStatus = 'waiting' | 'countdown' | 'playing' | 'finished';

export interface MultiplayerPlayerState {
  id: string;
  name: string;
  color: string;
  score: number;
  level: number;
  ringIndex: number;
  combo: number;
  isFireball: boolean;
  y: number;
  towerAngle: number;
  stunned: boolean;
  ready: boolean;
  connected: boolean;
}

export interface RoomSnapshot {
  roomId: string;
  name: string;
  hostId: string;
  seed: number;
  status: RoomStatus;
  matchType: MultiplayerMatchType;
  countdown: number;
  timeRemainingSec: number;
  players: MultiplayerPlayerState[];
}

export interface PublicRoomSummary {
  roomId: string;
  name: string;
  status: RoomStatus;
  matchType: MultiplayerMatchType;
  playerCount: number;
  maxPlayers: number;
}

export type ClientWsMessage =
  | {
      type: 'room:create';
      roomName: string;
      matchType: MultiplayerMatchType;
      playerName: string;
      playerColor: string;
    }
  | {
      type: 'room:join';
      roomId: string;
      playerName: string;
      playerColor: string;
    }
  | {
      type: 'room:leave';
    }
  | {
      type: 'room:ready';
      ready: boolean;
    }
  | {
      type: 'room:start';
    }
  | {
      type: 'room:restart';
    }
  | {
      type: 'player:update';
      score: number;
      level: number;
      ringIndex: number;
      combo: number;
      isFireball: boolean;
      y: number;
      towerAngle: number;
      stunned: boolean;
    }
  | {
      type: 'player:emote';
      emote: string;
    };

export type ServerWsMessage =
  | {
      type: 'session:welcome';
      playerId: string;
    }
  | {
      type: 'room:state';
      room: RoomSnapshot;
    }
  | {
      type: 'room:tick';
      timeRemainingSec: number;
      players: MultiplayerPlayerState[];
    }
  | {
      type: 'room:emote';
      playerId: string;
      playerName: string;
      emote: string;
    }
  | {
      type: 'room:left';
    }
  | {
      type: 'error';
      message: string;
    };
