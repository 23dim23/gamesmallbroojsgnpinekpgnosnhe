import { useCallback, useEffect, useState } from 'react';
import { Check, Copy, Play, RefreshCw, Users, X } from 'lucide-react';
import type {
  MultiplayerMatchType,
  PublicRoomSummary,
  RoomSnapshot,
} from '../shared/protocol.ts';

interface MultiplayerModalProps {
  open: boolean;
  onClose: () => void;
  connected: boolean;
  playerId: string | null;
  room: RoomSnapshot | null;
  wsError: string | null;
  clearError: () => void;
  playerName: string;
  onChangePlayerName: (name: string) => void;
  ballColor: string;
  onChangeBallColor: (color: string) => void;
  ballColors: string[];
  onCreateRoom: (
    roomName: string,
    matchType: MultiplayerMatchType,
    playerName: string,
    playerColor: string
  ) => void;
  onJoinRoom: (roomId: string, playerName: string, playerColor: string) => void;
  onLeaveRoom: () => void;
  onSetReady: (ready: boolean) => void;
  onStartMatch: () => void;
}

export function MultiplayerModal({
  open,
  onClose,
  connected,
  playerId,
  room,
  wsError,
  clearError,
  playerName,
  onChangePlayerName,
  ballColor,
  onChangeBallColor,
  ballColors,
  onCreateRoom,
  onJoinRoom,
  onLeaveRoom,
  onSetReady,
  onStartMatch,
}: MultiplayerModalProps) {
  const [tab, setTab] = useState<'join' | 'create'>('join');
  const [roomCode, setRoomCode] = useState('');
  const [roomName, setRoomName] = useState('Арена Прыжков');
  const [matchType, setMatchType] = useState<MultiplayerMatchType>('sprint90');
  const [publicRooms, setPublicRooms] = useState<PublicRoomSummary[]>([]);
  const [loadingRooms, setLoadingRooms] = useState(false);
  const [copied, setCopied] = useState(false);

  const fetchRooms = useCallback(async () => {
    setLoadingRooms(true);
    try {
      const res = await fetch('/api/rooms');
      if (res.ok) {
        const data = (await res.json()) as { rooms?: PublicRoomSummary[] };
        setPublicRooms(data.rooms ?? []);
      }
    } catch {
      // Ignore transient poll errors
    } finally {
      setLoadingRooms(false);
    }
  }, []);

  useEffect(() => {
    if (open && !room) {
      void fetchRooms();
    }
  }, [open, room, fetchRooms]);

  if (!open) return null;

  const selfPlayer = room?.players.find((p) => p.id === playerId) ?? null;
  const isHost = Boolean(room && playerId && room.hostId === playerId);

  const handleCopyCode = async () => {
    if (!room) return;
    try {
      await navigator.clipboard.writeText(room.roomId);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard fallback ignored
    }
  };

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/70 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="mp-title"
    >
      <div className="w-full max-w-xl bg-[#0e1528] border border-white/12 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/10">
          <div className="flex items-center gap-3">
            <Users className="w-5 h-5 text-sky-400 shrink-0" />
            <div>
              <h2
                id="mp-title"
                className="text-lg font-bold text-white font-[var(--font-display)]"
              >
                Мультиплеер в реальном времени
              </h2>
              <p className="text-xs text-slate-400">
                {connected ? 'Подключено к игровому серверу' : 'Переподключение к серверу...'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть"
            className="p-2 rounded-lg text-slate-300 hover:text-white hover:bg-white/8 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-5">
          {wsError && (
            <div className="px-4 py-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-200 text-xs flex items-center justify-between gap-3">
              <span>{wsError}</span>
              <button
                type="button"
                onClick={clearError}
                className="text-rose-200 hover:text-white font-semibold cursor-pointer"
              >
                Скрыть
              </button>
            </div>
          )}

          {!room ? (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-slate-300">Ваш никнейм</span>
                  <input
                    type="text"
                    maxLength={20}
                    value={playerName}
                    onChange={(e) => onChangePlayerName(e.target.value)}
                    placeholder="Введите имя"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#080d1b] border border-white/12 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
                  />
                </label>

                <div className="space-y-1.5">
                  <span className="text-xs font-medium text-slate-300 block">
                    Цвет вашего шара
                  </span>
                  <div className="flex items-center gap-2 pt-1.5">
                    {ballColors.map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        onClick={() => onChangeBallColor(hex)}
                        aria-label={`Выбрать цвет ${hex}`}
                        className={`w-7 h-7 rounded-full transition-transform cursor-pointer ${
                          ballColor === hex
                            ? 'ring-2 ring-white scale-110'
                            : 'opacity-75 hover:opacity-100'
                        }`}
                        style={{ backgroundColor: hex }}
                      />
                    ))}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1 p-1 bg-[#080d1b] rounded-xl border border-white/10">
                <button
                  type="button"
                  onClick={() => setTab('join')}
                  className={`flex-1 py-2 px-3 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    tab === 'join'
                      ? 'bg-sky-500 text-slate-950'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  Войти в комнату
                </button>
                <button
                  type="button"
                  onClick={() => setTab('create')}
                  className={`flex-1 py-2 px-3 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    tab === 'create'
                      ? 'bg-sky-500 text-slate-950'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  Создать комнату
                </button>
              </div>

              {tab === 'join' ? (
                <div className="space-y-4">
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (roomCode.trim()) {
                        onJoinRoom(roomCode.trim().toUpperCase(), playerName, ballColor);
                      }
                    }}
                    className="flex items-center gap-2"
                  >
                    <input
                      type="text"
                      maxLength={8}
                      value={roomCode}
                      onChange={(e) => setRoomCode(e.target.value.toUpperCase())}
                      placeholder="Код комнаты (например HLX49A)"
                      className="flex-1 px-3.5 py-2.5 rounded-xl bg-[#080d1b] border border-white/12 text-sm font-mono uppercase text-white placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
                    />
                    <button
                      type="submit"
                      disabled={!connected || !roomCode.trim()}
                      className="px-4 py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-sm whitespace-nowrap shrink-0 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      Войти
                    </button>
                  </form>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-slate-400">
                        Открытые комнаты
                      </span>
                      <button
                        type="button"
                        onClick={() => void fetchRooms()}
                        className="text-xs text-sky-400 hover:text-sky-300 flex items-center gap-1 cursor-pointer"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${loadingRooms ? 'animate-spin' : ''}`}
                        />
                        Обновить
                      </button>
                    </div>

                    {publicRooms.length === 0 ? (
                      <div className="py-6 text-center text-xs text-slate-400 border border-white/8 rounded-xl">
                        Нет активных комнат — создайте свою и пригласите друзей по коду!
                      </div>
                    ) : (
                      <div className="divide-y divide-white/8 border border-white/10 rounded-xl overflow-hidden">
                        {publicRooms.map((r) => (
                          <div
                            key={r.roomId}
                            className="flex items-center justify-between px-4 py-3 bg-[#0a1020]"
                          >
                            <div className="min-w-0">
                              <div className="text-sm font-semibold text-white truncate">
                                {r.name}
                              </div>
                              <div className="text-xs text-slate-400">
                                {r.matchType === 'sprint90'
                                  ? 'Спринт 90с'
                                  : 'Бесконечная гонка'}{' '}
                                · {r.playerCount}/{r.maxPlayers} игроков ·{' '}
                                <span className="font-mono">{r.roomId}</span>
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => onJoinRoom(r.roomId, playerName, ballColor)}
                              className="px-3.5 py-1.5 rounded-lg bg-white/10 hover:bg-sky-500 hover:text-slate-950 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              Подключиться
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    onCreateRoom(roomName, matchType, playerName, ballColor);
                  }}
                  className="space-y-4"
                >
                  <label className="block space-y-1.5">
                    <span className="text-xs font-medium text-slate-300">
                      Название комнаты
                    </span>
                    <input
                      type="text"
                      maxLength={28}
                      value={roomName}
                      onChange={(e) => setRoomName(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-[#080d1b] border border-white/12 text-sm text-white focus:outline-none focus:border-sky-400"
                    />
                  </label>

                  <div className="space-y-1.5">
                    <span className="text-xs font-medium text-slate-300 block">
                      Формат заезда
                    </span>
                    <div className="grid grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        onClick={() => setMatchType('sprint90')}
                        className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                          matchType === 'sprint90'
                            ? 'bg-sky-500/15 border-sky-400 text-white'
                            : 'bg-[#080d1b] border-white/10 text-slate-300 hover:border-white/25'
                        }`}
                      >
                        <div className="text-sm font-semibold">Спринт 90 сек</div>
                        <div className="text-xs text-slate-400 mt-0.5">
                          Кто наберёт больше очков за 90 секунд
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => setMatchType('endless')}
                        className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                          matchType === 'endless'
                            ? 'bg-sky-500/15 border-sky-400 text-white'
                            : 'bg-[#080d1b] border-white/10 text-slate-300 hover:border-white/25'
                        }`}
                      >
                        <div className="text-sm font-semibold">Бесконечная гонка</div>
                        <div className="text-xs text-slate-400 mt-0.5">
                          Общая бесконечная башня без таймера
                        </div>
                      </button>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={!connected}
                    className="w-full py-3 px-4 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold text-sm transition-colors cursor-pointer disabled:opacity-50"
                  >
                    Создать комнату и получить код
                  </button>
                </form>
              )}
            </>
          ) : (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-xl bg-[#080d1b] border border-white/10">
                <div>
                  <div className="text-sm font-bold text-white">{room.name}</div>
                  <div className="text-xs text-slate-400 mt-0.5">
                    {room.matchType === 'sprint90' ? 'Спринт 90с' : 'Бесконечная гонка'} ·{' '}
                    {room.players.length}/8 игроков
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleCopyCode()}
                  className="flex items-center gap-2 px-3.5 py-2 rounded-lg bg-white/8 hover:bg-white/15 border border-white/12 text-xs font-mono font-bold text-amber-300 cursor-pointer"
                >
                  <span>Код: {room.roomId}</span>
                  {copied ? (
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5 text-slate-300" />
                  )}
                </button>
              </div>

              <div className="space-y-2">
                <div className="text-xs font-medium text-slate-400">
                  Участники комнаты
                </div>
                <div className="divide-y divide-white/8 border border-white/10 rounded-xl overflow-hidden">
                  {room.players.map((p) => (
                    <div
                      key={p.id}
                      className="flex items-center justify-between px-4 py-2.5 bg-[#0a1020] text-sm"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className="w-3.5 h-3.5 rounded-full shrink-0 border border-white/30"
                          style={{ backgroundColor: p.color }}
                        />
                        <span className="font-medium text-white truncate">
                          {p.name}
                          {p.id === playerId ? ' (Вы)' : ''}
                        </span>
                        {p.id === room.hostId && (
                          <span className="text-xs text-amber-400">· Хост</span>
                        )}
                      </div>
                      <span
                        className={`text-xs font-medium ${
                          p.ready ? 'text-emerald-400' : 'text-slate-400'
                        }`}
                      >
                        {p.ready ? 'Готов' : 'Ожидание'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <button
                  type="button"
                  onClick={onLeaveRoom}
                  className="px-4 py-2.5 rounded-xl bg-white/8 hover:bg-white/14 text-slate-200 text-xs font-semibold transition-colors cursor-pointer"
                >
                  Выйти из комнаты
                </button>

                <div className="flex items-center gap-2.5">
                  {!isHost && selfPlayer && (
                    <button
                      type="button"
                      onClick={() => onSetReady(!selfPlayer.ready)}
                      className={`px-4 py-2.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                        selfPlayer.ready
                          ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                          : 'bg-white/12 text-white hover:bg-white/20'
                      }`}
                    >
                      {selfPlayer.ready ? 'Отменить готовность' : 'Я готов!'}
                    </button>
                  )}

                  {isHost && (
                    <button
                      type="button"
                      onClick={() => {
                        onStartMatch();
                        onClose();
                      }}
                      className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs transition-colors cursor-pointer"
                    >
                      <Play className="w-4 h-4 fill-current" />
                      Запустить заезд
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
